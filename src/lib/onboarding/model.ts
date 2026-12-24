/**
 * Primeiros passos — parte pura (sem banco). Missões, níveis e o que conta como
 * feito. Fatos vêm do banco (getOnboardingFacts); "manual" é o que a pessoa marcou.
 */

export type Answers = { ads: string[]; funnel: string | null; checkout: string | null };
export type Manual = { utms?: boolean; scriptSkip?: boolean; pixelLater?: boolean };

export type Facts = {
  metaAccounts: number;
  checkouts: string[];
  firstSaleAt: string | null;
  firstVisitAt: string | null;
  adTracked: boolean;
  capiOn: boolean;
  pixelId: string | null;
};

export type MissionId = "oraculo" | "athena" | "hermes" | "atlas";

export const MISSIONS: {
  id: MissionId;
  n: number;
  name: string;
  verb: string;
  tone: "gold" | "blue";
  short: string;
}[] = [
  { id: "oraculo", n: 1, name: "Oráculo", verb: "Trackear", tone: "gold", short: "Conectar a Meta" },
  { id: "athena", n: 2, name: "Athena", verb: "Organizar", tone: "blue", short: "Suas vendas" },
  { id: "hermes", n: 3, name: "Hermes", verb: "Automatizar", tone: "gold", short: "Script e UTMs" },
  { id: "atlas", n: 4, name: "Atlas", verb: "Visualizar", tone: "blue", short: "Pixel e painel" },
];

export const XP_PER_MISSION = 100;
export const LEVELS = ["Iniciante", "Explorador", "Aprendiz", "Estrategista", "Guardião"];

/** Funis que têm página própria (onde o script entra). */
export const FUNNELS = [
  { id: "pagina", label: "Página de vendas", page: true },
  { id: "webinario", label: "Webinário", page: true },
  { id: "formulario", label: "Formulário da Meta", page: false },
  { id: "whatsapp", label: "WhatsApp", page: false },
] as const;

export function needsScript(answers: Answers | null): boolean {
  const f = FUNNELS.find((x) => x.id === answers?.funnel);
  return f ? f.page : true;
}

export type MissionState = { done: boolean; tasks: { id: string; done: boolean }[] };

export function missionStates(facts: Facts, manual: Manual, answers: Answers | null): Record<MissionId, MissionState> {
  const meta = facts.metaAccounts > 0;
  const checkout = facts.checkouts.length > 0;
  const script = Boolean(facts.firstVisitAt) || Boolean(manual.scriptSkip) || !needsScript(answers);
  const utms = Boolean(manual.utms) || facts.adTracked;
  const pixel = facts.capiOn || Boolean(manual.pixelLater);
  return {
    oraculo: { done: meta, tasks: [{ id: "meta", done: meta }] },
    athena: {
      done: checkout,
      tasks: [
        { id: "checkout", done: checkout },
        { id: "sale", done: Boolean(facts.firstSaleAt) },
      ],
    },
    hermes: {
      done: script && utms,
      tasks: [
        { id: "script", done: script },
        { id: "utms", done: utms },
      ],
    },
    atlas: { done: pixel, tasks: [{ id: "pixel", done: pixel }] },
  };
}

export function progressOf(states: Record<MissionId, MissionState>) {
  const done = MISSIONS.filter((m) => states[m.id].done).length;
  const current = MISSIONS.find((m) => !states[m.id].done)?.id ?? null;
  return { done, current, xp: done * XP_PER_MISSION, level: LEVELS[done] ?? LEVELS[LEVELS.length - 1] };
}

export function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}
