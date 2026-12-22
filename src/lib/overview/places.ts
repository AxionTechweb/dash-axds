/**
 * Onde desenhar cada venda no globo da Visão Geral (puro, sem server-only).
 *
 * Venda no Brasil cai no centro aproximado do ESTADO (o webhook traz a UF;
 * cidade não tem coordenada sem um geocodificador). Fora do Brasil, no centro
 * do país (`globe-data.json`, gerado por scripts/gen-globe-data.mjs).
 */
import globe from "./globe-data.json";

/** UF → nome e centro aproximado [lat, lon]. */
export const BR_STATES: Record<string, { name: string; at: [number, number] }> = {
  AC: { name: "Acre", at: [-9.0, -70.5] },
  AL: { name: "Alagoas", at: [-9.6, -36.6] },
  AP: { name: "Amapá", at: [1.4, -51.8] },
  AM: { name: "Amazonas", at: [-4.2, -63.0] },
  BA: { name: "Bahia", at: [-12.5, -41.7] },
  CE: { name: "Ceará", at: [-5.2, -39.5] },
  DF: { name: "Distrito Federal", at: [-15.8, -47.9] },
  ES: { name: "Espírito Santo", at: [-19.6, -40.6] },
  GO: { name: "Goiás", at: [-16.0, -49.6] },
  MA: { name: "Maranhão", at: [-5.0, -45.3] },
  MT: { name: "Mato Grosso", at: [-12.9, -55.9] },
  MS: { name: "Mato Grosso do Sul", at: [-20.5, -54.8] },
  MG: { name: "Minas Gerais", at: [-18.6, -44.6] },
  PA: { name: "Pará", at: [-3.8, -52.5] },
  PB: { name: "Paraíba", at: [-7.2, -36.6] },
  PR: { name: "Paraná", at: [-24.6, -51.6] },
  PE: { name: "Pernambuco", at: [-8.4, -37.9] },
  PI: { name: "Piauí", at: [-7.4, -42.7] },
  RJ: { name: "Rio de Janeiro", at: [-22.4, -42.8] },
  RN: { name: "Rio Grande do Norte", at: [-5.8, -36.6] },
  RS: { name: "Rio Grande do Sul", at: [-29.8, -53.3] },
  RO: { name: "Rondônia", at: [-10.9, -62.8] },
  RR: { name: "Roraima", at: [2.1, -61.4] },
  SC: { name: "Santa Catarina", at: [-27.3, -50.4] },
  SP: { name: "São Paulo", at: [-22.3, -48.6] },
  SE: { name: "Sergipe", at: [-10.6, -37.4] },
  TO: { name: "Tocantins", at: [-10.2, -48.3] },
};

const CENTERS = globe.centers as unknown as Record<string, [number, number]>;

/** Pontos de terra do globo: [lat, lon] em graus. */
export function landDots(): Float32Array {
  const raw = globe.dots as number[];
  const out = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw[i] / 10;
  return out;
}

/** Normaliza a UF ("sp", "SP", "BR-SP"). Null se não for uma UF conhecida. */
export function stateCode(region: string | null | undefined): string | null {
  const uf = (region ?? "").trim().toUpperCase().replace(/^BR-/, "");
  return uf in BR_STATES ? uf : null;
}

/**
 * Coordenada de uma venda: estado (Brasil) ou país. Null = sem local no mapa.
 * País ausente com UF válida conta como Brasil.
 */
export function placeOf(
  country: string | null | undefined,
  region: string | null | undefined,
): { key: string; at: [number, number] } | null {
  const cc = (country ?? "").trim().toUpperCase();
  const uf = stateCode(region);
  if ((cc === "BR" || cc === "") && uf) return { key: `BR-${uf}`, at: BR_STATES[uf].at };
  if (/^[A-Z]{2}$/.test(cc) && CENTERS[cc]) return { key: cc, at: CENTERS[cc] };
  return null;
}
