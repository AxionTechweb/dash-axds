"use client";

import { ArrowLeft, ArrowRight, Check, Lock, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition, type CSSProperties, type ReactNode } from "react";

import {
  FUNNELS,
  LEVELS,
  MISSIONS,
  XP_PER_MISSION,
  needsScript,
  progressOf,
  type Answers,
  type Facts,
  type Manual,
  type MissionId,
  type MissionState,
} from "@/lib/onboarding/model";
import { cn } from "@/lib/utils";

import { CapiConnect } from "../integracoes/capi-connect";
import { CheckoutConnect } from "../integracoes/checkout-connect";
import { CopyBox } from "../integracoes/integration-forms";
import { MetaConnect, type AccountRow } from "../integracoes/meta-connect";
import { completeOnboarding, dismissOnboarding, restartOnboarding, saveQuiz, setManual } from "./actions";

/* Cores dos personagens (as artes são douradas e azuis, nos dois temas). */
const PALETTE = { "--og": "hsl(var(--accent-amber))", "--ob": "#3b8cff" } as CSSProperties;
const tone = (t: "gold" | "blue") => (t === "gold" ? "text-[color:var(--og)]" : "text-[color:var(--ob)]");
const img = (id: MissionId) => `/onboarding/${id}.jpg`;
const FADE = { WebkitMaskImage: "radial-gradient(ellipse 75% 78% at 55% 45%, #000 55%, transparent 100%)", maskImage: "radial-gradient(ellipse 75% 78% at 55% 45%, #000 55%, transparent 100%)" } as CSSProperties;

const FADE_STRONG = { WebkitMaskImage: "radial-gradient(ellipse 60% 64% at 50% 42%, #000 50%, transparent 100%)", maskImage: "radial-gradient(ellipse 60% 64% at 50% 42%, #000 50%, transparent 100%)" } as CSSProperties;

const UTM_STRING =
  "utm_source=FB&utm_medium={{adset.name}}&utm_campaign={{campaign.name}}&utm_content={{ad.id}}&utm_term={{placement}}";

const SPEECH: Record<MissionId, ReactNode> = {
  oraculo: (
    <>
      “Eu enxergo tudo — mas primeiro preciso ver as suas <b>campanhas</b>. Conecte a Meta e escolha as contas de anúncio
      que este painel vai ler.”
    </>
  ),
  athena: (
    <>
      “Com as campanhas à vista, eu organizo as suas <b>vendas</b>. Conecte o checkout e cada venda aprovada cai aqui na
      hora, já separada por produto.”
    </>
  ),
  hermes: (
    <>
      “Sou o mensageiro. Coloque meu script na sua página e eu levo o <b>id do anúncio</b> até o checkout — assim cada
      venda chega com o nome de quem a trouxe.”
    </>
  ),
  atlas: (
    <>
      “Eu carrego o mundo por você. Ligue o <b>pixel</b> pela API de Conversões e a Meta aprende com as suas vendas reais
      — depois é só abrir o painel.”
    </>
  ),
};

const TITLES: Record<MissionId, string> = {
  oraculo: "Conecte a sua conta da Meta",
  athena: "Conecte a sua plataforma de vendas",
  hermes: "Leve o anúncio até o checkout",
  atlas: "Ligue o pixel e abra o painel",
};

const BADGE_TEXT: Record<MissionId, string> = {
  oraculo: "Meta conectada",
  athena: "Vendas chegando",
  hermes: "Script + UTMs",
  atlas: "Pixel ligado",
};

type Props = {
  areaName: string;
  facts: Facts;
  states: Record<MissionId, MissionState>;
  answers: Answers | null;
  manual: Manual;
  completed: boolean;
  accounts: AccountRow[];
  baseUrl: string;
  publicToken: string;
  platforms: { id: string; label: string }[];
  capi: { enabled: boolean; pixelId: string | null; hasToken: boolean; testEventCode: string | null; mirrorBrowser: boolean };
};

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";

/* ------------------------------------------------------------------ peças */

function XpBar({ done }: { done: number }) {
  const pct = Math.max(4, (done / MISSIONS.length) * 100);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <span className={cn("micro-label", done > 0 && "text-[color:var(--og)]")}>{`Nível ${done} · ${LEVELS[done]}`}</span>
      <div className="h-2 w-40 overflow-hidden rounded-full bg-[hsl(var(--foreground)/0.08)] sm:w-60">
        <i
          className="block h-full rounded-full transition-[width] duration-700"
          style={{ width: `${pct}%`, background: "linear-gradient(90deg, var(--og), #ffd77a)" }}
        />
      </div>
      <span className="micro-label">{`${done * XP_PER_MISSION} / ${MISSIONS.length * XP_PER_MISSION} XP`}</span>
    </div>
  );
}

function Medal({ id, state, size = 52, ring }: { id: MissionId; state: "done" | "current" | "locked"; size?: number; ring?: string }) {
  return (
    <span
      className={cn(
        "relative block shrink-0 overflow-hidden rounded-full border-2 bg-black",
        state === "done" && "border-emerald-400",
        state === "current" && "border-[color:var(--og)] shadow-[0_0_18px_hsl(var(--accent-amber)/0.6)]",
        state === "locked" && "border-border",
        ring,
      )}
      style={{ width: size, height: size }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={img(id)}
        alt=""
        className={cn("size-full object-cover", state === "locked" && "brightness-[.4] grayscale")}
        style={{ objectPosition: id === "atlas" ? "50% 18%" : "50% 28%" }}
      />
    </span>
  );
}

function Chip({ on, soon, children, onClick }: { on?: boolean; soon?: boolean; children: ReactNode; onClick?: () => void }) {
  return (
    <button
      type="button"
      disabled={soon}
      onClick={onClick}
      aria-pressed={on}
      className={cn(
        "flex items-center gap-2 rounded-full border px-4 py-2 text-sm transition",
        on
          ? "border-[color:var(--og)] bg-[hsl(var(--accent-amber)/0.12)] text-foreground"
          : "border-border text-muted-foreground hover:border-[hsl(var(--accent-amber)/0.5)] hover:text-foreground",
        soon && "cursor-not-allowed opacity-45 hover:border-border hover:text-muted-foreground",
      )}
    >
      {on ? <Check className="size-3.5" /> : null}
      {children}
      {soon ? <small className="font-mono text-[0.6rem] tracking-widest">EM BREVE</small> : null}
    </button>
  );
}

function Task({ done, title, hint, children }: { done: boolean; title: string; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div
      className={cn(
        "flex min-w-0 gap-4 rounded-2xl border p-4 transition bg-[hsl(var(--background)/0.88)] backdrop-blur-sm",
        done ? "border-emerald-400/30 bg-emerald-400/[0.04]" : "border-[hsl(var(--accent-amber)/0.4)]",
      )}
    >
      <span
        className={cn(
          "mt-0.5 grid size-6 shrink-0 place-items-center rounded-lg border",
          done ? "border-emerald-400 bg-emerald-400 text-black" : "border-border",
        )}
      >
        {done ? <Check className="size-4" strokeWidth={3} /> : null}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <p className="font-semibold tracking-tight">{title}</p>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
        {children}
      </div>
    </div>
  );
}

function Live({ ok, waiting, done }: { ok: boolean; waiting: string; done: string }) {
  return (
    <div
      className={cn(
        "flex items-center gap-3 rounded-xl border px-4 py-3 text-sm bg-[hsl(var(--background)/0.88)] backdrop-blur-sm",
        ok ? "border-emerald-400/35 bg-emerald-400/[0.07] text-emerald-200" : "border-border text-muted-foreground",
      )}
    >
      <span className={cn("relative flex size-2.5", !ok && "animate-pulse")}>
        <span className={cn("size-2.5 rounded-full", ok ? "bg-emerald-400 shadow-[0_0_0_5px_rgba(52,211,153,.2)]" : "bg-[color:var(--og)]")} />
      </span>
      {ok ? done : waiting}
    </div>
  );
}

function Toggle({ k, value, label }: { k: keyof Manual; value: boolean; label: string }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
      <input
        type="checkbox"
        defaultChecked={value}
        disabled={pending}
        onChange={(e) =>
          start(async () => {
            await setManual(k, e.target.checked);
            router.refresh();
          })
        }
        className="size-4 accent-[hsl(var(--accent-amber))]"
      />
      {label}
    </label>
  );
}

/* ------------------------------------------------------------------ telas */

function Quiz({ platforms, initial }: { platforms: { id: string; label: string }[]; initial: Answers | null }) {
  const router = useRouter();
  const [funnel, setFunnel] = useState<string | null>(initial?.funnel ?? "pagina");
  const [checkout, setCheckout] = useState<string | null>(initial?.checkout ?? null);
  const [showAll, setShowAll] = useState(false);
  const [pending, start] = useTransition();
  const visible = showAll ? platforms : platforms.slice(0, 6);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="micro-label text-[color:var(--og)]">Bem-vindo, aventureiro</p>
          <h2 className="display-title mt-1 text-4xl md:text-5xl">Sua jornada começa aqui</h2>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            4 guardiões vão te guiar. Em uns 10 minutos o painel já mostra de qual anúncio veio cada venda.
          </p>
        </div>
        <span className="rounded-full border border-[hsl(var(--accent-amber)/0.5)] px-3 py-1 font-mono text-[0.65rem] tracking-widest text-[color:var(--og)]">
          {`+${XP_PER_MISSION} XP POR MISSÃO`}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {MISSIONS.map((m, i) => (
          <div
            key={m.id}
            className={cn(
              "group relative h-56 overflow-hidden rounded-2xl border bg-black transition duration-300 hover:-translate-y-1",
              i === 0 ? "border-[hsl(var(--accent-amber)/0.55)] shadow-[0_0_30px_hsl(var(--accent-amber)/0.18)]" : "border-white/10",
            )}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={img(m.id)}
              alt=""
              className={cn(
                "size-full object-cover transition duration-500 group-hover:scale-105",
                i > 0 && "brightness-[.45] grayscale group-hover:brightness-75 group-hover:grayscale-0",
              )}
              style={{ ...FADE, objectPosition: m.id === "atlas" ? "50% 20%" : "50% 35%" }}
            />
            <span className={cn("absolute left-3 top-3 grid size-8 place-items-center rounded-full border font-mono text-sm", tone(m.tone))}>
              {m.n}
            </span>
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black via-black/80 to-transparent p-4">
              <p className={cn("display-title text-2xl", tone(m.tone))}>{m.name}</p>
              <p className="micro-label text-white/60">{`${m.verb} · ${m.short}`}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="grid gap-6 rounded-2xl border border-border p-5 md:grid-cols-3 bg-[hsl(var(--background)/0.88)] backdrop-blur-sm">
        <div>
          <p className="micro-label">1 · Onde você anuncia?</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Chip on>Meta Ads</Chip>
            <Chip soon>Google Ads</Chip>
            <Chip soon>TikTok</Chip>
          </div>
        </div>
        <div>
          <p className="micro-label">2 · Como é o seu funil?</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {FUNNELS.map((f) => (
              <Chip key={f.id} on={funnel === f.id} onClick={() => setFunnel(f.id)}>
                {f.label}
              </Chip>
            ))}
          </div>
        </div>
        <div>
          <p className="micro-label">3 · Onde você vende?</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {visible.map((p) => (
              <Chip key={p.id} on={checkout === p.id} onClick={() => setCheckout(checkout === p.id ? null : p.id)}>
                {p.label}
              </Chip>
            ))}
            {!showAll && platforms.length > 6 ? (
              <Chip onClick={() => setShowAll(true)}>{`+ ${platforms.length - 6}`}</Chip>
            ) : null}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">As missões se ajustam às suas respostas. Dá para refazer o quiz depois.</p>
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              await saveQuiz({ ads: ["meta"], funnel, checkout });
              router.refresh();
            })
          }
          className="inline-flex items-center gap-2 rounded-full bg-[color:var(--og)] px-6 py-3 text-sm font-semibold text-black shadow-[0_0_24px_hsl(var(--accent-amber)/0.35)] transition hover:brightness-110 disabled:opacity-60"
        >
          {pending ? "Abrindo..." : "Começar a jornada"} <ArrowRight className="size-4" />
        </button>
      </div>
    </div>
  );
}

function Final({ facts, areaName }: { facts: Facts; areaName: string }) {
  // Pseudoaleatório fixo por índice: o servidor e o navegador desenham igual (sem erro de hidratação).
  const rnd = (i: number, k: number) => {
    const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
    return Math.round((x - Math.floor(x)) * 1000) / 1000;
  };
  const pieces = Array.from({ length: 60 }, (_, i) => ({
    left: Math.round(rnd(i, 1) * 100),
    delay: Math.round(rnd(i, 2) * 15) / 10,
    dur: Math.round((2.5 + rnd(i, 3) * 2) * 10) / 10,
    rot: Math.round(rnd(i, 4) * 360),
    color: ["var(--og)", "var(--ob)", "#ffd77a", "#34d399"][i % 4],
  }));
  return (
    <div className="relative overflow-hidden">
      <style>{`@keyframes pp-fall{0%{transform:translateY(-40px) rotate(0)}100%{transform:translateY(720px) rotate(540deg);opacity:0}}`}</style>
      <div className="pointer-events-none absolute inset-0 z-10" aria-hidden>
        {pieces.map((p, i) => (
          <i
            key={i}
            className="absolute top-0 block h-3.5 w-2 rounded-sm"
            style={{ left: `${p.left}%`, background: p.color, transform: `rotate(${p.rot}deg)`, animation: `pp-fall ${p.dur}s ${p.delay}s ease-in forwards` }}
          />
        ))}
      </div>
      <div className="grid items-center gap-8 lg:grid-cols-[minmax(0,420px)_1fr]">
        <div className="relative h-[460px] overflow-hidden rounded-3xl lg:h-[600px]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={img("atlas")} alt="" className="size-full object-cover" style={{ ...FADE_STRONG, objectPosition: "50% 20%" }} />
        </div>
        <div>
          <p className="micro-label text-[color:var(--og)]">Jornada completa</p>
          <h2 className="display-title mt-2 text-5xl leading-none md:text-6xl">
            Seu painel está
            <br />
            <span className="text-[color:var(--ob)]">no ar</span>
          </h2>
          <p className="mt-4 max-w-xl text-base text-muted-foreground">
            “Agora eu carrego o mundo para você: gasto da Meta, vendas e de qual anúncio cada uma veio, num só lugar.” —{" "}
            <b className="text-[color:var(--ob)]">Atlas</b>
          </p>
          <div className="mt-8 flex flex-wrap gap-6">
            {MISSIONS.map((m) => (
              <div key={m.id} className="w-28 text-center">
                <Medal
                  id={m.id}
                  state="done"
                  size={96}
                  ring={cn(
                    "mx-auto border-[3px]",
                    m.tone === "gold"
                      ? "border-[color:var(--og)] shadow-[0_0_30px_hsl(var(--accent-amber)/0.35)]"
                      : "border-[color:var(--ob)] shadow-[0_0_30px_rgba(59,140,255,.35)]",
                  )}
                />
                <p className={cn("display-title mt-2", tone(m.tone))}>{m.name}</p>
                <p className="text-xs text-muted-foreground">{BADGE_TEXT[m.id]}</p>
              </div>
            ))}
          </div>
          <div className="mt-8 flex flex-wrap gap-8 rounded-2xl border border-border p-4 bg-[hsl(var(--background)/0.88)] backdrop-blur-sm">
            <div>
              <p className="micro-label">Área</p>
              <p className="stat-value text-2xl">{areaName}</p>
            </div>
            <div>
              <p className="micro-label">Contas de anúncio</p>
              <p className="stat-value text-2xl">{facts.metaAccounts}</p>
            </div>
            <div>
              <p className="micro-label">Checkout</p>
              <p className="stat-value text-2xl">{facts.checkouts.length}</p>
            </div>
            <div>
              <p className="micro-label">XP total</p>
              <p className="stat-value text-2xl text-[color:var(--og)]">{MISSIONS.length * XP_PER_MISSION}</p>
            </div>
          </div>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-2 rounded-full bg-[color:var(--ob)] px-6 py-3 text-sm font-semibold text-white shadow-[0_0_24px_rgba(59,140,255,.35)] hover:brightness-110"
            >
              Abrir meu Dashboard <ArrowRight className="size-4" />
            </Link>
            <Link href="/integracoes" className="inline-flex items-center rounded-full border border-border px-6 py-3 text-sm hover:bg-[hsl(var(--foreground)/0.04)]">
              Ver o que mais dá para conectar
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- principal */

export function Journey(props: Props) {
  const { facts, states, answers, manual, completed } = props;
  const router = useRouter();
  const prog = useMemo(() => progressOf(states), [states]);
  const allDone = prog.done === MISSIONS.length;
  const [selected, setSelected] = useState<MissionId>(prog.current ?? "atlas");
  const [toast, setToast] = useState<string | null>(null);
  const [finished, setFinished] = useState(completed);
  const [pending, start] = useTransition();
  const [seenDone, setSeenDone] = useState(prog.done);

  // Confere sozinho (Meta, checkout, 1ª visita, 1ª venda) a cada 6 s enquanto a aba está aberta.
  useEffect(() => {
    if (!answers || finished) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 6000);
    return () => clearInterval(t);
  }, [answers, finished, router]);

  // Missão que acabou de ficar pronta: aviso de XP e segue para a próxima
  // (estado derivado no render, sem setState dentro de efeito).
  if (prog.done !== seenDone) {
    if (prog.done > seenDone) {
      const m = MISSIONS[prog.done - 1];
      setToast(`+${XP_PER_MISSION} XP · ${m ? m.name : "Missão"} concluída`);
      if (prog.current) setSelected(prog.current);
    }
    setSeenDone(prog.done);
  }
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const skip = () =>
    start(async () => {
      await dismissOnboarding();
      router.push("/dashboard");
    });

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border px-4 py-3 bg-[hsl(var(--background)/0.88)] backdrop-blur-sm">
      <div className="flex items-center gap-2">
        <Sparkles className="size-4 text-[color:var(--og)]" />
        <span className="micro-label">{`Primeiros passos · ${props.areaName}`}</span>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <XpBar done={prog.done} />
        {!finished ? (
          <button type="button" onClick={skip} disabled={pending} className="micro-label underline hover:text-foreground">
            Pular configuração
          </button>
        ) : (
          <button
            type="button"
            onClick={() =>
              start(async () => {
                await restartOnboarding();
                setFinished(false);
                router.refresh();
              })
            }
            className="micro-label underline hover:text-foreground"
          >
            Refazer o quiz
          </button>
        )}
      </div>
    </div>
  );

  if (!answers) {
    return (
      <div style={PALETTE} className="space-y-6">
        {header}
        <Quiz platforms={props.platforms} initial={answers} />
      </div>
    );
  }

  if (finished) {
    return (
      <div style={PALETTE} className="space-y-6">
        {header}
        <Final facts={facts} areaName={props.areaName} />
      </div>
    );
  }

  const mission = MISSIONS.find((m) => m.id === selected)!;
  const ms = states[selected];
  const idx = MISSIONS.findIndex((m) => m.id === selected);
  const next = MISSIONS[idx + 1];
  const scriptNeeded = needsScript(answers);
  const stateOf = (id: MissionId): "done" | "current" | "locked" =>
    states[id].done ? "done" : id === prog.current ? "current" : "locked";

  return (
    <div style={PALETTE} className="space-y-6">
      {header}

      {toast ? (
        <div className="fixed right-6 top-20 z-50 flex items-center gap-3 rounded-2xl border border-[hsl(var(--accent-amber)/0.5)] bg-black/90 px-5 py-3 text-sm text-white shadow-[0_0_30px_hsl(var(--accent-amber)/0.35)] backdrop-blur">
          <Sparkles className="size-4 text-[color:var(--og)]" /> {toast}
        </div>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[220px_300px_minmax(0,1fr)] 2xl:grid-cols-[240px_360px_minmax(0,1fr)]">
        {/* Trilha */}
        <div className="space-y-1.5 self-start rounded-3xl p-2 bg-[hsl(var(--background)/0.88)] backdrop-blur-sm">
          <p className="micro-label mb-2 px-2 pt-2">Sua jornada</p>
          {MISSIONS.map((m) => {
            const st = stateOf(m.id);
            const open = st !== "locked" || states[m.id].done;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setSelected(m.id)}
                className={cn(
                  "flex w-full items-center gap-3 rounded-2xl border p-3 text-left transition",
                  selected === m.id ? "border-[hsl(var(--accent-amber)/0.45)] bg-[hsl(var(--accent-amber)/0.07)]" : "border-transparent hover:bg-[hsl(var(--foreground)/0.03)]",
                )}
              >
                <span className="relative">
                  <Medal id={m.id} state={st} size={48} />
                  {st === "done" ? (
                    <span className="absolute -bottom-0.5 -right-0.5 grid size-5 place-items-center rounded-full bg-emerald-400 text-black">
                      <Check className="size-3" strokeWidth={3} />
                    </span>
                  ) : null}
                </span>
                <span className="min-w-0">
                  <span className={cn("block font-semibold", selected === m.id ? tone(m.tone) : !open && "text-muted-foreground")}>
                    {m.name}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {st === "done" ? BADGE_TEXT[m.id] : st === "current" ? "em andamento" : "a seguir"}
                  </span>
                </span>
                {st === "locked" ? <Lock className="ml-auto size-3.5 text-muted-foreground" /> : null}
              </button>
            );
          })}
          <div className="mt-4 rounded-2xl border border-border p-3 bg-[hsl(var(--background)/0.88)] backdrop-blur-sm">
            <p className="micro-label">Conquistas</p>
            <div className="mt-2 flex gap-2">
              {MISSIONS.map((m) => (
                <Medal key={m.id} id={m.id} state={states[m.id].done ? "done" : "locked"} size={30} />
              ))}
            </div>
          </div>
        </div>

        {/* Personagem */}
        <div
          className={cn(
            "relative h-[340px] overflow-hidden rounded-3xl border bg-black sm:h-[420px] xl:h-[640px]",
            mission.tone === "gold" ? "border-[hsl(var(--accent-amber)/0.35)]" : "border-[#3b8cff]/35",
          )}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            key={selected}
            src={img(selected)}
            alt={mission.name}
            className="size-full animate-[pp-in_.5s_ease-out] object-cover"
            style={{ ...FADE, objectPosition: selected === "atlas" ? "50% 15%" : "60% 40%" }}
          />
          <style>{`@keyframes pp-in{from{opacity:0;transform:scale(1.04)}to{opacity:1;transform:none}}`}</style>
          <div className="absolute left-5 top-5">
            <p className={cn("micro-label", tone(mission.tone))}>{`Missão ${mission.n} de ${MISSIONS.length}`}</p>
            <p className={cn("display-title text-5xl leading-none", tone(mission.tone))}>{mission.name}</p>
            <p className="display-title text-lg text-white/80">{mission.verb}</p>
          </div>
          <div
            className={cn(
              "absolute inset-x-4 bottom-4 rounded-2xl border bg-black/85 p-4 text-sm leading-relaxed text-white/90 backdrop-blur [&_b]:font-semibold",
              mission.tone === "gold" ? "border-[hsl(var(--accent-amber)/0.4)] [&_b]:text-[color:var(--og)]" : "border-[#3b8cff]/40 [&_b]:text-[color:var(--ob)]",
            )}
          >
            {SPEECH[selected]}
          </div>
        </div>

        {/* Tarefas */}
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="display-title text-3xl">{TITLES[selected]}</h3>
            {ms.done ? (
              <span className="rounded-full border border-emerald-400/50 px-3 py-1 font-mono text-[0.65rem] tracking-widest text-emerald-300">
                {`CONCLUÍDA · +${XP_PER_MISSION} XP`}
              </span>
            ) : (
              <span className="rounded-full border border-[hsl(var(--accent-amber)/0.5)] px-3 py-1 font-mono text-[0.65rem] tracking-widest text-[color:var(--og)]">
                {`+${XP_PER_MISSION} XP AO CONCLUIR`}
              </span>
            )}
          </div>

          {selected === "oraculo" ? (
            <>
              <Task
                done={ms.done}
                title="Conecte a Meta e escolha as contas de anúncio"
                hint="Cole um token com acesso às contas (Gerenciador de Negócios › Usuários do sistema). O painel só lê os números; nada é alterado sem você pedir."
              />
              <div className="rounded-2xl border border-border bg-[hsl(var(--background)/0.88)] backdrop-blur-sm">
                <MetaConnect accounts={props.accounts} />
              </div>
            </>
          ) : null}

          {selected === "athena" ? (
            <>
              <Task
                done={ms.tasks[0].done}
                title="Conecte o checkout pelo webhook"
                hint="Escolha a plataforma, copie o link e cole na plataforma; depois cole aqui o segredo que ela mostrar."
              />
              <div className="rounded-2xl border border-border bg-[hsl(var(--background)/0.88)] backdrop-blur-sm">
                <CheckoutConnect
                  baseUrl={props.baseUrl}
                  publicToken={props.publicToken}
                  configured={facts.checkouts}
                  initialPlatform={answers.checkout}
                />
              </div>
              <Live
                ok={Boolean(facts.firstSaleAt)}
                waiting="Athena está esperando a 1ª venda chegar pelo webhook… (não precisa esperar para seguir)"
                done={`1ª venda recebida em ${when(facts.firstSaleAt)} — as vendas estão chegando.`}
              />
            </>
          ) : null}

          {selected === "hermes" ? (
            <>
              {scriptNeeded ? (
                <Task
                  done={ms.tasks[0].done}
                  title="Instale o script na página de vendas"
                  hint="Cole no começo do <head> da página (ou numa tag HTML personalizado do GTM, em todas as páginas). Ele marca os links do checkout e do WhatsApp com o anúncio."
                >
                  <CopyBox label="Script" value={`<script src="${props.baseUrl}/track.js" data-area="${props.publicToken}" defer></script>`} />
                  <Live
                    ok={Boolean(facts.firstVisitAt)}
                    waiting="Hermes está esperando a 1ª visita na sua página… abra a página depois de instalar."
                    done={`Hermes viu a 1ª visita em ${when(facts.firstVisitAt)} — o script está funcionando.`}
                  />
                  {!facts.firstVisitAt ? <Toggle k="scriptSkip" value={Boolean(manual.scriptSkip)} label="Vou instalar o script depois" /> : null}
                </Task>
              ) : null}
              <Task
                done={ms.tasks[1].done}
                title="Coloque as UTMs nos anúncios da Meta"
                hint="Gerenciador de Anúncios › anúncio › Rastreamento › Parâmetros de URL. Vale para todos os anúncios — é o utm_content={{ad.id}} que liga a venda ao anúncio."
              >
                <CopyBox label="Parâmetros de URL" value={UTM_STRING} />
                {facts.adTracked ? (
                  <Live ok waiting="" done="Já chegou visita ou venda com o id do anúncio — as UTMs estão funcionando." />
                ) : (
                  <Toggle k="utms" value={Boolean(manual.utms)} label="Já coloquei as UTMs nos anúncios" />
                )}
              </Task>
            </>
          ) : null}

          {selected === "atlas" ? (
            <>
              <Task
                done={ms.done}
                title="Ligue o pixel pela API de Conversões (opcional)"
                hint="Com o pixel e o token da API de Conversões, o painel manda as compras para a Meta otimizar as campanhas."
              >
                {!facts.capiOn ? <Toggle k="pixelLater" value={Boolean(manual.pixelLater)} label="Vou configurar o pixel depois" /> : null}
              </Task>
              <div className="rounded-2xl border border-border bg-[hsl(var(--background)/0.88)] backdrop-blur-sm">
                <CapiConnect {...props.capi} />
              </div>
            </>
          ) : null}

          <p className="rounded-xl px-3 py-2 text-xs text-muted-foreground bg-[hsl(var(--background)/0.88)] backdrop-blur-sm">
            Travou? Veja o{" "}
            <Link href="/docs" className="text-foreground underline">
              guia completo
            </Link>{" "}
            ou fale com a equipe que te passou o acesso — a configuração também pode ser feita por ela.
          </p>

          <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-2">
            <button
              type="button"
              disabled={idx === 0}
              onClick={() => setSelected(MISSIONS[idx - 1].id)}
              className="inline-flex items-center gap-2 rounded-full border border-border px-5 py-2.5 text-sm disabled:opacity-40"
            >
              <ArrowLeft className="size-4" /> Voltar
            </button>
            {next ? (
              <button
                type="button"
                disabled={!ms.done}
                onClick={() => setSelected(next.id)}
                className="inline-flex items-center gap-2 rounded-full bg-[color:var(--og)] px-6 py-2.5 text-sm font-semibold text-black shadow-[0_0_24px_hsl(var(--accent-amber)/0.35)] disabled:opacity-40 disabled:shadow-none"
              >
                {`Próxima missão: ${next.name}`} <ArrowRight className="size-4" />
              </button>
            ) : (
              <button
                type="button"
                disabled={!allDone || pending}
                onClick={() =>
                  start(async () => {
                    await completeOnboarding();
                    setFinished(true);
                  })
                }
                className="inline-flex items-center gap-2 rounded-full bg-[color:var(--ob)] px-6 py-2.5 text-sm font-semibold text-white shadow-[0_0_24px_rgba(59,140,255,.35)] disabled:opacity-40 disabled:shadow-none"
              >
                Concluir a jornada <Sparkles className="size-4" />
              </button>
            )}
          </div>
          {!allDone && !next ? (
            <p className="text-right text-xs text-muted-foreground">
              {`Faltam: ${MISSIONS.filter((m) => !states[m.id].done).map((m) => m.name).join(", ")}`}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
