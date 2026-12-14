"use client";

import {
  Camera,
  Check,
  ClipboardList,
  Loader2,
  Lock,
  Mail,
  Maximize,
  MessageCircle,
  MousePointer2,
  PartyPopper,
  Play,
  Plus,
  RefreshCw,
  Save,
  Square,
  Trash2,
  Users,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";

import {
  EDGE_ACTIONS,
  funnelTotal,
  newId,
  NODE_LABEL,
  NODE_TYPES,
  nodeMetrics,
  type FunnelData,
  type FunnelEdge,
  type FunnelNode,
  type FunnelStats,
  type NodeMetric,
  type PageStat,
  type NodeType,
} from "@/lib/funnels/model";
import { cn } from "@/lib/utils";

import { saveFunnelAction } from "./actions";

/* Geometria fixa do bloco: as setas são calculadas sem medir o DOM. */
const NODE_W = 220;
const TITLE_H = 22;
const MOCK_H = 96;
const PORT_Y = TITLE_H + MOCK_H / 2;
const MIN_K = 0.25;
const MAX_K = 2;

type View = { x: number; y: number; k: number };
type Selection = { kind: "node" | "edge"; id: string } | null;
type Drag =
  | { mode: "pan"; sx: number; sy: number; vx: number; vy: number }
  | { mode: "node"; id: string; sx: number; sy: number; nx: number; ny: number; moved: boolean }
  | { mode: "link"; from: string; x: number; y: number }
  | null;

const money = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/* ---------- mini desenho de cada tipo de bloco ---------- */

function PriceTag({ price }: { price: number | null }) {
  if (price === null) return null;
  return (
    <span className="absolute bottom-1.5 left-1/2 -translate-x-1/2 rounded bg-foreground px-1.5 text-[9px] font-semibold text-background">
      {money(price)}
    </span>
  );
}

function Mock({ node }: { node: FunnelNode }) {
  const box = "relative flex h-full w-full items-center justify-center";
  const line = "h-1.5 rounded-full bg-foreground/15";
  switch (node.type) {
    case "anuncio":
    case "upsell":
    case "downsell":
      return (
        <div className={box}>
          <div className="relative flex h-[78px] w-[52px] flex-col items-center justify-center rounded-lg border border-foreground/15 bg-foreground/5">
            <Play className="size-4 fill-foreground/70 text-foreground/70" />
          </div>
          <PriceTag price={node.price} />
        </div>
      );
    case "pagina":
      return (
        <div className={cn(box, "flex-col gap-1.5 px-6")}>
          <div className="flex h-9 w-full items-center justify-center rounded-md bg-foreground/5">
            <Play className="size-3.5 fill-foreground/60 text-foreground/60" />
          </div>
          <div className="flex w-full gap-1.5">
            <div className="h-6 flex-1 rounded border border-foreground/15" />
            <div className="h-6 flex-1 rounded border border-primary/50" />
          </div>
        </div>
      );
    case "popup":
      return (
        <div className={box}>
          <div className="w-28 space-y-1.5 rounded-md border border-foreground/20 bg-foreground/5 p-2">
            <div className={cn(line, "w-3/4")} />
            <div className="mx-auto h-4 w-16 rounded bg-primary/40" />
          </div>
        </div>
      );
    case "checkout":
      return (
        <div className={cn(box, "flex-col gap-1 px-7")}>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex w-full items-center gap-1.5">
              <span className="size-2 rounded-sm border border-foreground/30" />
              <div className={cn(line, "flex-1")} />
            </div>
          ))}
          <div className="mt-1 h-2 w-full rounded-full bg-foreground/60" />
        </div>
      );
    case "bumps":
      return (
        <div className={box}>
          <div className="flex size-9 rotate-45 items-center justify-center rounded-md bg-foreground/85">
            <Plus className="size-4 -rotate-45 text-background" />
          </div>
        </div>
      );
    case "membros":
    case "vitrine":
      return (
        <div className={cn(box, "px-6")}>
          <div className="grid w-full grid-cols-4 gap-1">
            {Array.from({ length: 8 }, (_, i) => (
              <div
                key={i}
                className={cn(
                  "flex h-7 items-center justify-center rounded border border-foreground/15",
                  (i === 0 || i === 6) && "bg-foreground/15",
                )}
              >
                {i !== 0 && i !== 6 ? <Lock className="size-2.5 text-foreground/40" /> : null}
              </div>
            ))}
          </div>
        </div>
      );
    default: {
      const Icon =
        {
          obrigado: PartyPopper,
          grupo: Users,
          instagram: Camera,
          whatsapp: MessageCircle,
          formulario: ClipboardList,
          email: Mail,
          lancamento: RefreshCw,
        }[node.type as string] ?? Square;
      return (
        <div className={box}>
          <Icon className="size-7 text-foreground/60" />
          <PriceTag price={node.price} />
        </div>
      );
    }
  }
}

/* ---------- bloco ---------- */

const pct = (part: number, whole: number) =>
  whole > 0 ? `${(Math.round((part / whole) * 1000) / 10).toLocaleString("pt-BR")}%` : "—";

/** Tipos de bloco onde o clique para o checkout (IC) e o do WhatsApp sempre aparecem, mesmo zerados. */
const SHOWS_IC: FunnelNode["type"][] = ["pagina", "popup", "checkout", "upsell", "downsell", "formulario", "lancamento"];
const SHOWS_WA: FunnelNode["type"][] = ["obrigado", "whatsapp", "grupo", "membros"];

/** Page View, IC e WhatsApp da página ligada ao bloco (track.js). */
function PageStats({ node, page, compact }: { node: FunnelNode; page: PageStat; compact?: boolean }) {
  const rows: { label: string; value: number; hint?: string }[] = [
    { label: "Page View", value: page.pageviews, hint: `${page.visitors.toLocaleString("pt-BR")} únicos` },
  ];
  if (page.ic > 0 || SHOWS_IC.includes(node.type)) {
    rows.push({ label: "IC", value: page.ic, hint: `${pct(page.ic, page.visitors)} dos visitantes` });
  }
  if (page.wa > 0 || SHOWS_WA.includes(node.type)) {
    rows.push({ label: "WhatsApp", value: page.wa, hint: `${pct(page.wa, page.visitors)} dos visitantes` });
  }
  return (
    <dl className={cn("grid gap-x-2 gap-y-0.5", compact ? "grid-cols-[auto_1fr]" : "grid-cols-[auto_auto_1fr] text-xs")}>
      {rows.map((r) => (
        <Fragment key={r.label}>
          <dt className="text-muted-foreground">{r.label}</dt>
          <dd className="text-right font-medium tabular-nums text-foreground">
            {r.value.toLocaleString("pt-BR")}
            {compact && r.hint ? <span className="ml-1 font-normal text-muted-foreground">· {r.hint}</span> : null}
          </dd>
          {!compact ? <dd className="text-muted-foreground">{r.hint}</dd> : null}
        </Fragment>
      ))}
    </dl>
  );
}

function NodeCard({
  node,
  metric,
  selected,
  linking,
  onPointerDown,
  onPortDown,
}: {
  node: FunnelNode;
  metric: NodeMetric | undefined;
  selected: boolean;
  linking: boolean;
  onPointerDown: (e: React.PointerEvent) => void;
  onPortDown: (e: React.PointerEvent) => void;
}) {
  const hasInfo = node.price !== null || node.subtitle || node.bullets.length > 0 || metric;
  return (
    <div
      data-node-id={node.id}
      className="absolute select-none"
      style={{ left: node.x, top: node.y, width: NODE_W }}
      onPointerDown={onPointerDown}
    >
      <p className="truncate text-center text-xs font-semibold text-foreground" style={{ height: TITLE_H }}>
        {node.title || NODE_LABEL[node.type]}
      </p>
      <div
        className={cn(
          "relative cursor-grab rounded-xl border bg-[hsl(var(--card))] active:cursor-grabbing",
          selected ? "border-primary shadow-[0_0_0_3px_hsl(var(--primary)/0.2)]" : "border-foreground/10",
          linking && "border-primary/60",
        )}
        style={{ height: MOCK_H }}
      >
        <Mock node={node} />
        <span className="absolute -left-[7px] top-1/2 size-3 -translate-y-1/2 rounded-full border-2 border-foreground/40 bg-[hsl(var(--background))]" />
        <span
          title="Arraste para ligar a outro bloco"
          onPointerDown={onPortDown}
          className="absolute -right-[7px] top-1/2 size-3 -translate-y-1/2 cursor-crosshair rounded-full border-2 border-foreground/40 bg-[hsl(var(--background))] hover:scale-150 hover:border-primary"
        />
      </div>
      {hasInfo ? (
        <div
          className={cn(
            "mt-2 overflow-hidden rounded-xl border bg-[hsl(var(--card))] text-[11px]",
            selected ? "border-primary/40" : "border-foreground/10",
          )}
        >
          {node.price !== null || node.subtitle ? (
            <div className="flex items-baseline gap-1.5 border-b border-foreground/5 px-3 py-2">
              {node.price !== null ? (
                <span className="text-sm font-semibold text-foreground">{money(node.price)}</span>
              ) : null}
              {node.subtitle ? <span className="truncate text-muted-foreground">{node.subtitle}</span> : null}
            </div>
          ) : null}
          {node.bullets.length ? (
            <ul className="list-disc space-y-0.5 py-2 pl-6 pr-3 text-foreground/80">
              {node.bullets.map((b, i) => (
                <li key={i}>{b}</li>
              ))}
            </ul>
          ) : null}
          {metric ? (
            <div className="border-t border-foreground/5 bg-primary/5 px-3 py-2">
              <p className="font-medium text-foreground">
                {metric.value.toLocaleString("pt-BR")} {metric.kind === "sales" ? (metric.value === 1 ? "venda" : "vendas") : "visitantes"}
                {metric.kind === "sales" && metric.revenue > 0 ? (
                  <span className="font-normal text-muted-foreground"> · {money(metric.revenue)}</span>
                ) : null}
              </p>
              {metric.rate !== null ? (
                <p className="truncate text-muted-foreground" title={`sobre ${metric.rateFrom}`}>
                  {metric.rate.toLocaleString("pt-BR")}% de {metric.rateFrom}
                </p>
              ) : null}
              {metric.page && metric.kind === "sales" ? (
                <div className="mt-1.5 border-t border-foreground/5 pt-1.5">
                  <PageStats node={node} page={metric.page} compact />
                </div>
              ) : metric.page ? (
                <div className="mt-1.5">
                  <PageStats node={node} page={metric.page} compact />
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/* ---------- setas ---------- */

/** Espaço vertical entre pílulas de ação que saem do mesmo bloco. */
const PILL_GAP = 30;

/**
 * Posição de cada pílula de ação: logo após a saída do bloco e, quando várias
 * setas com ação saem do mesmo bloco, empilhadas na ordem da altura do destino
 * (a de cima fica em cima), para nunca se taparem.
 */
function pillSlots(nodes: FunnelNode[], edges: FunnelEdge[]) {
  const y = new Map(nodes.map((n) => [n.id, n.y]));
  const groups = new Map<string, FunnelEdge[]>();
  for (const e of edges) {
    if (!e.action) continue;
    const list = groups.get(e.from) ?? [];
    list.push(e);
    groups.set(e.from, list);
  }
  const offset = new Map<string, number>();
  for (const list of groups.values()) {
    list.sort((a, b) => (y.get(a.to) ?? 0) - (y.get(b.to) ?? 0));
    list.forEach((e, i) => offset.set(e.id, (i - (list.length - 1) / 2) * PILL_GAP));
  }
  return offset;
}

function edgeGeometry(a: FunnelNode, b: FunnelNode) {
  const x1 = a.x + NODE_W;
  const y1 = a.y + PORT_Y;
  const x2 = b.x;
  const y2 = b.y + PORT_Y;
  const dx = Math.max(60, Math.abs(x2 - x1) / 2);
  const path = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
  // Ponto do meio da curva (t = 0,5) para o rótulo.
  const mx = 0.125 * x1 + 0.375 * (x1 + dx) + 0.375 * (x2 - dx) + 0.125 * x2;
  const my = 0.5 * y1 + 0.5 * y2;
  return { x1, y1, x2, y2, path, mx, my };
}

/* ---------- painel lateral ---------- */

const inputCls =
  "h-9 w-full rounded-lg border border-border bg-transparent px-3 text-sm text-foreground placeholder:text-muted-foreground/50 focus:border-primary/50 focus:outline-none";

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="micro-label">{label}</span>
      {children}
      {hint ? <span className="block text-[11px] text-muted-foreground/70">{hint}</span> : null}
    </label>
  );
}

function NodePanel({
  node,
  metric,
  productNames,
  pageUrls,
  onChange,
  onDelete,
}: {
  node: FunnelNode;
  metric: NodeMetric | undefined;
  productNames: string[];
  pageUrls: string[];
  onChange: (patch: Partial<FunnelNode>) => void;
  onDelete: () => void;
}) {
  const [query, setQuery] = useState("");
  const options = useMemo(() => {
    const all = [...new Set([...node.products, ...productNames])];
    const q = query.trim().toLowerCase();
    return q ? all.filter((p) => p.toLowerCase().includes(q)) : all;
  }, [node.products, productNames, query]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold">Bloco</p>
        <button
          type="button"
          onClick={onDelete}
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-destructive"
        >
          <Trash2 className="size-3.5" /> Excluir
        </button>
      </div>
      <Field label="Tipo">
        <select
          value={node.type}
          onChange={(e) => onChange({ type: e.target.value as NodeType })}
          className={inputCls}
        >
          {NODE_TYPES.map((t) => (
            <option key={t} value={t} className="bg-[hsl(var(--background))]">
              {NODE_LABEL[t]}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Título">
        <input value={node.title} maxLength={60} onChange={(e) => onChange({ title: e.target.value })} className={inputCls} />
      </Field>
      <div className="grid grid-cols-[1fr_1.4fr] gap-2">
        <Field label="Preço (R$)">
          <input
            inputMode="decimal"
            value={node.price === null ? "" : String(node.price).replace(".", ",")}
            placeholder="—"
            onChange={(e) => {
              const raw = e.target.value.replace(/[^\d,.]/g, "").replace(/\./g, "").replace(",", ".");
              const v = raw === "" ? null : Number(raw);
              onChange({ price: v === null || Number.isNaN(v) ? null : Math.min(v, 1_000_000) });
            }}
            className={inputCls}
          />
        </Field>
        <Field label="Frase">
          <input
            value={node.subtitle}
            maxLength={80}
            placeholder="preço já no anúncio"
            onChange={(e) => onChange({ subtitle: e.target.value })}
            className={inputCls}
          />
        </Field>
      </div>
      <Field label="Tópicos" hint="Um por linha, até 6.">
        <textarea
          rows={3}
          value={node.bullets.join("\n")}
          onChange={(e) => onChange({ bullets: e.target.value.split("\n").slice(0, 6).map((l) => l.slice(0, 120)) })}
          onBlur={() => onChange({ bullets: node.bullets.map((b) => b.trim()).filter(Boolean) })}
          className={cn(inputCls, "h-auto py-2")}
        />
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={node.inTotal}
          onChange={(e) => onChange({ inTotal: e.target.checked })}
          className="size-4 accent-[hsl(var(--primary))]"
        />
        Somar no &quot;quanto o lead já gastou&quot;
      </label>

      <div className="space-y-2 border-t border-border pt-4">
        <p className="micro-label">Números reais</p>
        <p className="text-[11px] text-muted-foreground/70">
          Ligue o bloco aos produtos do checkout (vendas aprovadas no período) e/ou a uma página com o track.js.
          A página mostra Page View, IC (clique para o checkout nela) e cliques no WhatsApp. Com produtos marcados,
          o número principal do bloco é o de vendas.
        </p>
        {metric ? (
          <p className="rounded-lg bg-primary/10 px-3 py-2 text-xs text-foreground">
            {metric.value.toLocaleString("pt-BR")} {metric.kind === "sales" ? "vendas" : "visitantes"}
            {metric.kind === "sales" ? ` · ${money(metric.revenue)}` : ""}
            {metric.rate !== null ? ` · ${metric.rate.toLocaleString("pt-BR")}% de ${metric.rateFrom}` : ""}
          </p>
        ) : null}
        {metric?.page ? (
          <div className="rounded-lg border border-border px-3 py-2">
            <PageStats node={node} page={metric.page} />
          </div>
        ) : null}
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={productNames.length ? "Buscar produto…" : "Nenhum produto vendido ainda"}
          className={inputCls}
        />
        <div className="max-h-44 space-y-1 overflow-y-auto rounded-lg border border-border p-2">
          {options.length === 0 ? (
            <p className="px-1 text-xs text-muted-foreground">Nada encontrado.</p>
          ) : (
            options.map((p) => {
              const on = node.products.includes(p);
              return (
                <label key={p} className="flex cursor-pointer items-start gap-2 rounded px-1 py-1 text-xs hover:bg-muted/30">
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={!on && node.products.length >= 10}
                    onChange={() =>
                      onChange({ products: on ? node.products.filter((x) => x !== p) : [...node.products, p] })
                    }
                    className="mt-0.5 size-3.5 accent-[hsl(var(--primary))]"
                  />
                  <span className="break-words">{p}</span>
                </label>
              );
            })
          )}
        </div>
        <Field label="Página (track.js)" hint="Visitantes únicos desta página no período.">
          <input
            list="funnel-pages"
            value={node.url}
            maxLength={500}
            placeholder="https://site.com/pagina"
            onChange={(e) => onChange({ url: e.target.value })}
            className={inputCls}
          />
          <datalist id="funnel-pages">
            {pageUrls.map((u) => (
              <option key={u} value={u} />
            ))}
          </datalist>
        </Field>
      </div>
    </div>
  );
}

function EdgePanel({
  edge,
  onChange,
  onDelete,
}: {
  edge: FunnelEdge;
  onChange: (patch: Partial<FunnelEdge>) => void;
  onDelete: () => void;
}) {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold">Seta</p>
        <button
          type="button"
          onClick={onDelete}
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-destructive"
        >
          <Trash2 className="size-3.5" /> Excluir
        </button>
      </div>
      <Field label="Ação (pílula na saída)" hint="Escolha uma pronta ou escreva a sua.">
        <input
          list="funnel-actions"
          value={edge.action}
          maxLength={30}
          onChange={(e) => onChange({ action: e.target.value })}
          className={inputCls}
        />
        <datalist id="funnel-actions">
          {EDGE_ACTIONS.filter(Boolean).map((a) => (
            <option key={a} value={a} />
          ))}
        </datalist>
      </Field>
      <Field label="Rótulo no meio da seta">
        <input
          value={edge.label}
          maxLength={60}
          placeholder="clicou no Básico"
          onChange={(e) => onChange({ label: e.target.value })}
          className={inputCls}
        />
      </Field>
    </div>
  );
}

/* ---------- editor ---------- */

export function FunnelEditor({
  funnelId,
  initialName,
  initialData,
  stats,
  productNames,
  pageUrls,
  periodLabel,
}: {
  funnelId: string;
  initialName: string;
  initialData: FunnelData;
  stats: FunnelStats;
  productNames: string[];
  pageUrls: string[];
  periodLabel: string;
}) {
  const [name, setName] = useState(initialName);
  const [data, setData] = useState<FunnelData>(initialData);
  const [sel, setSel] = useState<Selection>(null);
  const [view, setView] = useState<View>({ x: 40, y: 60, k: 0.85 });
  const [drag, setDrag] = useState<Drag>(null);
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, startSave] = useTransition();
  const [addOpen, setAddOpen] = useState(false);
  const canvasRef = useRef<HTMLDivElement>(null);

  const metrics = useMemo(() => nodeMetrics(data, stats), [data, stats]);
  const total = useMemo(() => funnelTotal(data), [data]);
  const byId = useMemo(() => new Map(data.nodes.map((n) => [n.id, n])), [data.nodes]);
  const pills = useMemo(() => pillSlots(data.nodes, data.edges), [data.nodes, data.edges]);

  const change = useCallback((fn: (d: FunnelData) => FunnelData) => {
    setData((d) => fn(d));
    setDirty(true);
    setStatus(null);
  }, []);

  const save = useCallback(() => {
    startSave(async () => {
      const r = await saveFunnelAction(funnelId, name, data);
      if (r.ok) {
        setDirty(false);
        setStatus({ ok: true, text: "Salvo" });
      } else setStatus({ ok: false, text: r.error });
    });
  }, [funnelId, name, data]);

  /* ajusta a vista para caber o funil inteiro */
  const fit = useCallback(() => {
    const el = canvasRef.current;
    if (!el || data.nodes.length === 0) return;
    const minX = Math.min(...data.nodes.map((n) => n.x));
    const minY = Math.min(...data.nodes.map((n) => n.y));
    const maxX = Math.max(...data.nodes.map((n) => n.x + NODE_W));
    const maxY = Math.max(...data.nodes.map((n) => n.y + 260));
    const { width, height } = el.getBoundingClientRect();
    const k = Math.max(MIN_K, Math.min(1, (width - 80) / (maxX - minX), (height - 80) / (maxY - minY)));
    setView({ k, x: (width - (maxX - minX) * k) / 2 - minX * k, y: (height - (maxY - minY) * k) / 2 - minY * k });
  }, [data.nodes]);

  // Enquadra na primeira montagem.
  const fitted = useRef(false);
  useEffect(() => {
    if (!fitted.current) {
      fitted.current = true;
      fit();
    }
  }, [fit]);

  // Zoom pela roda, em volta do cursor (listener não-passivo para segurar o scroll da página).
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      setView((v) => {
        const k = Math.max(MIN_K, Math.min(MAX_K, v.k * Math.exp(-e.deltaY * 0.0015)));
        return { k, x: px - ((px - v.x) / v.k) * k, y: py - ((py - v.y) / v.k) * k };
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // Ctrl+S salva; Delete apaga a seleção (fora de campos de texto); aviso ao sair com alterações.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        save();
      } else if (!typing && sel && (e.key === "Delete" || e.key === "Backspace")) {
        e.preventDefault();
        removeSelected();
      } else if (e.key === "Escape") setSel(null);
    };
    const onLeave = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("beforeunload", onLeave);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("beforeunload", onLeave);
    };
  });

  const toWorld = (clientX: number, clientY: number) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: (clientX - rect.left - view.x) / view.k, y: (clientY - rect.top - view.y) / view.k };
  };

  function removeSelected() {
    if (!sel) return;
    if (sel.kind === "node") {
      change((d) => ({
        nodes: d.nodes.filter((n) => n.id !== sel.id),
        edges: d.edges.filter((e) => e.from !== sel.id && e.to !== sel.id),
      }));
    } else change((d) => ({ ...d, edges: d.edges.filter((e) => e.id !== sel.id) }));
    setSel(null);
  }

  function addNode(type: NodeType) {
    const el = canvasRef.current;
    const rect = el?.getBoundingClientRect();
    const c = rect ? toWorld(rect.left + rect.width / 2, rect.top + rect.height / 2) : { x: 0, y: 0 };
    const node: FunnelNode = {
      id: newId(),
      type,
      x: Math.round(c.x - NODE_W / 2 + (Math.random() - 0.5) * 40),
      y: Math.round(c.y - 80 + (Math.random() - 0.5) * 40),
      title: NODE_LABEL[type],
      price: null,
      subtitle: "",
      bullets: [],
      inTotal: false,
      products: [],
      url: "",
    };
    change((d) => ({ ...d, nodes: [...d.nodes, node] }));
    setSel({ kind: "node", id: node.id });
    setAddOpen(false);
  }

  /* ----- ponteiro ----- */

  const onCanvasDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ mode: "pan", sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y });
    setSel(null);
    setAddOpen(false);
  };

  const onNodeDown = (node: FunnelNode) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    canvasRef.current?.setPointerCapture(e.pointerId);
    setDrag({ mode: "node", id: node.id, sx: e.clientX, sy: e.clientY, nx: node.x, ny: node.y, moved: false });
    setSel({ kind: "node", id: node.id });
  };

  const onPortDown = (node: FunnelNode) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    canvasRef.current?.setPointerCapture(e.pointerId);
    const p = toWorld(e.clientX, e.clientY);
    setDrag({ mode: "link", from: node.id, x: p.x, y: p.y });
  };

  const onMove = (e: React.PointerEvent) => {
    if (!drag) return;
    if (drag.mode === "pan") {
      setView((v) => ({ ...v, x: drag.vx + e.clientX - drag.sx, y: drag.vy + e.clientY - drag.sy }));
    } else if (drag.mode === "node") {
      const dx = (e.clientX - drag.sx) / view.k;
      const dy = (e.clientY - drag.sy) / view.k;
      if (!drag.moved && Math.hypot(dx, dy) < 3) return;
      if (!drag.moved) setDrag({ ...drag, moved: true });
      const x = Math.round(drag.nx + dx);
      const y = Math.round(drag.ny + dy);
      setData((d) => ({ ...d, nodes: d.nodes.map((n) => (n.id === drag.id ? { ...n, x, y } : n)) }));
      setDirty(true);
    } else {
      const p = toWorld(e.clientX, e.clientY);
      setDrag({ ...drag, x: p.x, y: p.y });
    }
  };

  const onUp = (e: React.PointerEvent) => {
    if (drag?.mode === "link") {
      const target = document
        .elementsFromPoint(e.clientX, e.clientY)
        .map((el) => (el as HTMLElement).closest?.("[data-node-id]") as HTMLElement | null)
        .find(Boolean)?.dataset.nodeId;
      if (target && target !== drag.from && !data.edges.some((x) => x.from === drag.from && x.to === target)) {
        const edge: FunnelEdge = { id: newId(), from: drag.from, to: target, label: "", action: "" };
        change((d) => ({ ...d, edges: [...d.edges, edge] }));
        setSel({ kind: "edge", id: edge.id });
      }
    }
    setDrag(null);
  };

  const selNode = sel?.kind === "node" ? byId.get(sel.id) : undefined;
  const selEdge = sel?.kind === "edge" ? data.edges.find((x) => x.id === sel.id) : undefined;
  const dot = 22 * view.k;

  return (
    <div className="flex h-[calc(100vh-13rem)] min-h-[560px] overflow-hidden rounded-2xl border border-border">
      <div className="relative flex-1">
        {/* barra de ferramentas */}
        <div className="absolute left-3 right-3 top-3 z-20 flex flex-wrap items-center gap-2">
          <input
            value={name}
            maxLength={80}
            onChange={(e) => {
              setName(e.target.value);
              setDirty(true);
              setStatus(null);
            }}
            className="h-9 w-56 rounded-full border border-border bg-[hsl(var(--background)/0.85)] px-4 text-sm font-medium backdrop-blur focus:border-primary/50 focus:outline-none"
            aria-label="Nome do funil"
          />
          <div className="relative">
            <button
              type="button"
              onClick={() => setAddOpen((o) => !o)}
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-[hsl(var(--background)/0.85)] px-4 text-sm backdrop-blur hover:border-primary/50"
            >
              <Plus className="size-4" /> Bloco
            </button>
            {addOpen ? (
              <div className="absolute left-0 top-11 grid w-64 grid-cols-2 gap-1 rounded-xl border border-border bg-[hsl(var(--background)/0.97)] p-2 shadow-xl">
                {NODE_TYPES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => addNode(t)}
                    className="rounded-lg px-2 py-1.5 text-left text-xs hover:bg-muted/40"
                  >
                    {NODE_LABEL[t]}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <div className="inline-flex items-center rounded-full border border-border bg-[hsl(var(--background)/0.85)] backdrop-blur">
            <button
              type="button"
              title="Afastar"
              onClick={() => setView((v) => ({ ...v, k: Math.max(MIN_K, v.k / 1.2) }))}
              className="px-2.5 py-2 hover:text-primary"
            >
              <ZoomOut className="size-4" />
            </button>
            <span className="w-10 text-center text-xs tabular-nums text-muted-foreground">{Math.round(view.k * 100)}%</span>
            <button
              type="button"
              title="Aproximar"
              onClick={() => setView((v) => ({ ...v, k: Math.min(MAX_K, v.k * 1.2) }))}
              className="px-2.5 py-2 hover:text-primary"
            >
              <ZoomIn className="size-4" />
            </button>
            <button type="button" title="Enquadrar tudo" onClick={fit} className="border-l border-border px-2.5 py-2 hover:text-primary">
              <Maximize className="size-4" />
            </button>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {status ? (
              <span className={cn("text-xs", status.ok ? "text-emerald" : "text-destructive")}>
                {status.ok ? <Check className="mr-1 inline size-3.5" /> : null}
                {status.text}
              </span>
            ) : dirty ? (
              <span className="text-xs text-amber">Alterações não salvas</span>
            ) : null}
            <button
              type="button"
              onClick={save}
              disabled={saving || !dirty}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-40"
            >
              {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Salvar
            </button>
          </div>
        </div>

        {/* tela */}
        <div
          ref={canvasRef}
          className={cn("absolute inset-0 touch-none bg-[hsl(var(--background))]", drag?.mode === "pan" && "cursor-grabbing")}
          style={{
            backgroundImage: "radial-gradient(circle, hsl(var(--foreground) / 0.12) 1px, transparent 1.2px)",
            backgroundSize: `${dot}px ${dot}px`,
            backgroundPosition: `${view.x}px ${view.y}px`,
          }}
          onPointerDown={onCanvasDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={() => setDrag(null)}
        >
          <div
            className="absolute left-0 top-0"
            style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, transformOrigin: "0 0" }}
          >
            <svg className="absolute left-0 top-0 overflow-visible" width="1" height="1">
              {data.edges.map((edge) => {
                const a = byId.get(edge.from);
                const b = byId.get(edge.to);
                if (!a || !b) return null;
                const g = edgeGeometry(a, b);
                const on = sel?.kind === "edge" && sel.id === edge.id;
                return (
                  <g key={edge.id}>
                    <path
                      d={g.path}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={14}
                      className="cursor-pointer"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setSel({ kind: "edge", id: edge.id });
                      }}
                    />
                    <path
                      d={g.path}
                      fill="none"
                      stroke={on ? "hsl(var(--primary))" : "hsl(var(--foreground) / 0.35)"}
                      strokeWidth={on ? 2 : 1.5}
                      strokeDasharray="5 5"
                      className="pointer-events-none"
                    />
                  </g>
                );
              })}
              {drag?.mode === "link" && byId.get(drag.from) ? (
                <path
                  d={(() => {
                    const a = byId.get(drag.from)!;
                    const x1 = a.x + NODE_W;
                    const y1 = a.y + PORT_Y;
                    const dx = Math.max(40, Math.abs(drag.x - x1) / 2);
                    return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${drag.x - dx} ${drag.y}, ${drag.x} ${drag.y}`;
                  })()}
                  fill="none"
                  stroke="hsl(var(--primary))"
                  strokeWidth={2}
                  strokeDasharray="5 5"
                />
              ) : null}
            </svg>

            {/* rótulos e pílulas das setas */}
            {data.edges.map((edge) => {
              const pillOffset = pills.get(edge.id) ?? 0;
              const a = byId.get(edge.from);
              const b = byId.get(edge.to);
              if (!a || !b) return null;
              const g = edgeGeometry(a, b);
              const select = (e: React.PointerEvent) => {
                e.stopPropagation();
                setSel({ kind: "edge", id: edge.id });
              };
              return (
                <div key={edge.id}>
                  {edge.label ? (
                    <span
                      onPointerDown={select}
                      className="absolute -translate-x-1/2 -translate-y-1/2 cursor-pointer whitespace-nowrap rounded-full bg-[hsl(var(--background))] px-2 py-0.5 text-[10px] text-muted-foreground"
                      style={{ left: g.mx, top: g.my }}
                    >
                      {edge.label}
                    </span>
                  ) : null}
                  {edge.action ? (
                    <span
                      onPointerDown={select}
                      className={cn(
                        "absolute -translate-x-1/2 -translate-y-1/2 cursor-pointer whitespace-nowrap rounded-full border-2 bg-[hsl(var(--background))] px-2.5 py-1 text-[11px] font-semibold text-foreground shadow-[0_0_0_4px_hsl(var(--background))]",
                        sel?.kind === "edge" && sel.id === edge.id ? "border-primary" : "border-foreground/50",
                      )}
                      style={{ left: g.x1 + 44, top: g.y1 + pillOffset }}
                    >
                      <MousePointer2 className="mr-1 inline size-3 fill-foreground" />
                      {edge.action}
                    </span>
                  ) : null}
                </div>
              );
            })}

            {data.nodes.map((node) => (
              <NodeCard
                key={node.id}
                node={node}
                metric={metrics[node.id]}
                selected={sel?.kind === "node" && sel.id === node.id}
                linking={drag?.mode === "link" && drag.from !== node.id}
                onPointerDown={onNodeDown(node)}
                onPortDown={onPortDown(node)}
              />
            ))}
          </div>

          {data.nodes.length === 0 ? (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <p className="text-sm text-muted-foreground">Funil vazio. Use &quot;+ Bloco&quot; para começar.</p>
            </div>
          ) : null}
        </div>

        {/* placar */}
        {total.items.length ? (
          <div className="absolute bottom-3 right-3 z-20 w-72 rounded-xl border border-border bg-[hsl(var(--background)/0.92)] p-4 text-xs backdrop-blur">
            <p className="text-muted-foreground">Quanto esse lead já gastou</p>
            <p className="mb-2 text-xl font-semibold text-foreground">{money(total.total)}</p>
            <ul className="space-y-1">
              {total.items.map((i, n) => (
                <li key={n} className="flex justify-between gap-3">
                  <span className="truncate text-foreground/85">{i.title}</span>
                  <span className="tabular-nums text-foreground">{money(i.price)}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <p className="pointer-events-none absolute bottom-3 left-3 z-20 text-[11px] text-muted-foreground/70">
          Arraste o fundo para mover · roda do mouse para zoom · arraste a bolinha da direita para ligar blocos · Ctrl+S
          salva · Números: {periodLabel}
        </p>
      </div>

      {/* painel lateral */}
      <aside className="w-80 shrink-0 overflow-y-auto border-l border-border bg-[hsl(var(--card))] p-4">
        {selNode ? (
          <NodePanel
            key={selNode.id}
            node={selNode}
            metric={metrics[selNode.id]}
            productNames={productNames}
            pageUrls={pageUrls}
            onChange={(patch) =>
              change((d) => ({ ...d, nodes: d.nodes.map((n) => (n.id === selNode.id ? { ...n, ...patch } : n)) }))
            }
            onDelete={removeSelected}
          />
        ) : selEdge ? (
          <EdgePanel
            key={selEdge.id}
            edge={selEdge}
            onChange={(patch) =>
              change((d) => ({ ...d, edges: d.edges.map((x) => (x.id === selEdge.id ? { ...x, ...patch } : x)) }))
            }
            onDelete={removeSelected}
          />
        ) : (
          <div className="space-y-3 text-sm text-muted-foreground">
            <p className="text-sm font-semibold text-foreground">Como montar</p>
            <ul className="list-disc space-y-1.5 pl-4 text-xs">
              <li>&quot;+ Bloco&quot; adiciona uma etapa no centro da tela.</li>
              <li>Clique num bloco para editar título, preço, frase e tópicos.</li>
              <li>Arraste a bolinha da direita de um bloco até outro para criar a seta; clique na seta para dar a ação (comprou, recusou…) e o rótulo.</li>
              <li>Marque &quot;Somar no quanto o lead já gastou&quot; nos blocos do caminho de quem compra tudo: o placar soma no canto.</li>
              <li>Ligue o bloco a produtos do checkout ou a uma página para ver vendas, visitantes e a taxa sobre a etapa anterior.</li>
              <li>Delete apaga o que estiver selecionado.</li>
            </ul>
            <p className="text-xs">
              {data.nodes.length} blocos · {data.edges.length} setas
            </p>
          </div>
        )}
      </aside>
    </div>
  );
}
