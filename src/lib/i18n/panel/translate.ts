/**
 * Tradução do painel logado (PT → ES/EN) a partir do texto em português.
 *
 * As telas continuam escritas em português. O dicionário (`es.json`/`en.json`)
 * tem o texto original como chave; `{0}`, `{1}`… marcam trechos variáveis.
 * Texto sem tradução aparece em português: ao criar tela nova, basta incluir
 * a frase nos dois arquivos.
 */
export type PanelDict = Record<string, string>;

type Pattern = { anchor: string; re: RegExp; order: number[]; out: string };

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const collapse = (s: string) => s.replace(/\s+/g, " ").trim();
const HAS_LETTER = /\p{L}{2}/u;

export function createTranslator(dict: PanelDict): (text: string) => string {
  const patterns: Pattern[] = [];
  for (const [src, out] of Object.entries(dict)) {
    if (!/\{\d\}/.test(src)) continue;
    const literals = src.split(/\{\d\}/);
    patterns.push({
      anchor: literals.reduce((a, b) => (b.length > a.length ? b : a), ""),
      re: new RegExp(`^${literals.map(escapeRe).join("(.*?)")}$`, "su"),
      order: [...src.matchAll(/\{(\d)\}/g)].map((m) => Number(m[1])),
      out,
    });
  }
  // `(.*?)`: o trecho pode vir vazio (plural montado: "venda" + ""/"s").
  // O mais específico (maior trecho fixo) vence.
  patterns.sort((a, b) => b.anchor.length - a.anchor.length);

  const cache = new Map<string, string | null>();

  function lookup(key: string, depth: number): string | null {
    const exact = Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : undefined;
    if (exact !== undefined) return exact;
    if (depth > 2 || !HAS_LETTER.test(key)) return null;
    for (const p of patterns) {
      if (!key.includes(p.anchor)) continue;
      const m = p.re.exec(key);
      if (!m) continue;
      const values: string[] = [];
      p.order.forEach((n, i) => {
        values[n] = lookup(m[i + 1], depth + 1) ?? m[i + 1];
      });
      return p.out.replace(/\{(\d)\}/g, (_, n: string) => values[Number(n)] ?? "");
    }
    // "A · B": traduz cada parte.
    if (key.includes(" · ")) {
      const parts = key.split(" · ");
      const done = parts.map((part) => lookup(part, depth + 1));
      if (done.some((d) => d !== null)) return done.map((d, i) => d ?? parts[i]).join(" · ");
    }
    return null;
  }

  return (text) => {
    const key = collapse(text);
    if (!key || key.length > 1200) return text;
    let hit = cache.get(key);
    if (hit === undefined) {
      hit = lookup(key, 0);
      if (cache.size > 5000) cache.clear();
      cache.set(key, hit);
    }
    if (hit === null) return text;
    // Preserva os espaços das pontas (o React separa "Área " de "{nome}").
    return (/^\s*/.exec(text)?.[0] ?? "") + hit + (/\s*$/.exec(text)?.[0] ?? "");
  };
}
