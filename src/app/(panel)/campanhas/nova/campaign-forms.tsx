"use client";

import { Check, ChevronDown, ImagePlus, Loader2, Plus, Rocket, Trash2 } from "lucide-react";
import Link from "next/link";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import {
  CAROUSEL_MAX_CARDS,
  CAROUSEL_MIN_CARDS,
  CTA_OPTIONS,
  DEFAULT_URL_TAGS,
  GOAL_OPTIONS,
  MESSAGE_DESTINATIONS,
  type MessageDestination,
  type CampaignGoal,
} from "@/lib/meta/create-config";

import {
  createCampaignAction,
  loadPostsAction,
  uploadAdImageAction,
  duplicateCampaignAction,
  type CreateState,
} from "./actions";
import type { ExistingPost, PostSource } from "@/lib/meta/create";

type Option = { id: string; name: string };
type PageOption = Option & {
  picture: string | null;
  instagram: { id: string; username: string | null } | null;
};
type CampaignOption = { id: string; name: string; status: string; dailyBudget: number | null };

const SELECT_CLASS =
  "h-10 w-full rounded-xl border border-border bg-[hsl(var(--foreground)/0.02)] px-3 text-sm focus-visible:border-[hsl(var(--primary)/0.4)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30";

/** Foto da página (ou a inicial, se a Meta não mandou foto). */
function PageAvatar({ page }: { page: PageOption }) {
  if (page.picture) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- URL do CDN da Meta, assinada e temporária
      <img
        src={page.picture}
        alt=""
        width={24}
        height={24}
        referrerPolicy="no-referrer"
        className="size-6 shrink-0 rounded-full border border-border object-cover"
      />
    );
  }
  return (
    <span
      aria-hidden
      className="flex size-6 shrink-0 items-center justify-center rounded-full border border-border bg-[hsl(var(--foreground)/0.06)] text-[11px] font-medium uppercase"
    >
      {page.name.trim().charAt(0) || "?"}
    </span>
  );
}

/**
 * Escolha da Página do Facebook com a foto de cada uma (exigência da Meta: a
 * página que vai assinar o anúncio aparece com nome e foto). Um <select> nativo
 * não mostra imagem, então é um listbox próprio com teclado (setas, Enter, Esc).
 */
function PagePicker({
  id,
  name,
  pages,
  value,
  onChange,
}: {
  id: string;
  name: string;
  pages: PageOption[];
  value: string;
  onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const selected = pages.find((p) => p.id === value) ?? null;
  const listId = `${id}-list`;

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>(`[data-index="${highlight}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, highlight]);

  const openList = () => {
    const index = pages.findIndex((p) => p.id === value);
    setHighlight(index >= 0 ? index : 0);
    setOpen(true);
  };
  const choose = (page: PageOption) => {
    onChange(page.id);
    setOpen(false);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
        event.preventDefault();
        openList();
      }
      return;
    }
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") event.preventDefault();
      setOpen(false);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlight((h) => Math.min(pages.length - 1, h + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlight((h) => Math.max(0, h - 1));
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const page = pages[highlight];
      if (page) choose(page);
    }
  };

  return (
    <div ref={rootRef} className="relative">
      <input type="hidden" name={name} value={value} />
      <button
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && pages[highlight] ? `${id}-opt-${pages[highlight].id}` : undefined}
        disabled={pages.length === 0}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={onKeyDown}
        className={`${SELECT_CLASS} flex items-center gap-2 text-left disabled:opacity-50`}
      >
        {selected ? (
          <>
            <PageAvatar page={selected} />
            <span className="min-w-0 flex-1 truncate">{selected.name}</span>
          </>
        ) : (
          <span className="flex-1 text-muted-foreground">
            {pages.length === 0 ? "Nenhuma página nesta conta" : "Escolha…"}
          </span>
        )}
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      {open ? (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          aria-labelledby={id}
          className="absolute z-30 mt-1 max-h-72 w-full overflow-auto rounded-xl border border-border bg-background p-1 shadow-lg"
        >
          {pages.map((page, index) => {
            const isSelected = page.id === value;
            return (
              <li
                key={page.id}
                id={`${id}-opt-${page.id}`}
                data-index={index}
                role="option"
                aria-selected={isSelected}
                onPointerEnter={() => setHighlight(index)}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => choose(page)}
                className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm ${
                  index === highlight ? "bg-[hsl(var(--primary)/0.12)]" : ""
                }`}
              >
                <PageAvatar page={page} />
                <span className="min-w-0 flex-1 truncate">{page.name}</span>
                {isSelected ? <Check className="size-4 shrink-0 text-primary" aria-hidden /> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

function Result({ state }: { state: CreateState }) {
  if (state.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {state.error}
      </p>
    );
  }
  if (state.ok) {
    return (
      <p className="text-sm text-primary">
        {state.ok}{" "}
        <Link href="/campanhas" className="underline underline-offset-2">
          Ver em Campanhas
        </Link>
      </p>
    );
  }
  return null;
}

function ActivateToggle({
  active,
  onChange,
}: {
  active: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="space-y-1">
      <label className="flex cursor-pointer items-center gap-2 text-sm">
        <input
          type="checkbox"
          name="active"
          checked={active}
          onChange={(event) => onChange(event.target.checked)}
          className="size-4 accent-[hsl(var(--primary))]"
        />
        Ativar assim que criar
      </label>
      <p className="text-xs text-muted-foreground">
        {active
          ? "Vai começar a gastar o orçamento assim que a Meta aprovar o anúncio."
          : "Fica pausada. Nenhum gasto até você ativar em Campanhas."}
      </p>
      <input type="hidden" name="confirmActive" value={active ? "yes" : ""} />
    </div>
  );
}

/* ------------------------------------------------------- post já publicado */

type PickedPost = {
  source: PostSource;
  id: string;
  /** Página de onde o post veio — trocar a página invalida a escolha. */
  pageId: string;
  picture: string | null;
  caption: string;
};

/**
 * "Usar post existente": lista os posts da Página escolhida ou do Instagram
 * ligado a ela, com miniatura, e devolve o escolhido.
 */
function PostPicker({
  accountId,
  page,
  value,
  onChange,
}: {
  accountId: string;
  page: PageOption | null;
  value: PickedPost | null;
  onChange: (post: PickedPost | null) => void;
}) {
  const [source, setSource] = useState<PostSource>(value?.source ?? "facebook");
  const pageId = page?.id ?? "";
  const key = `${pageId}:${source}`;
  // Resultado carregado para uma página+origem; trocar uma delas recarrega.
  const [data, setData] = useState<{
    key: string;
    posts: ExistingPost[];
    after: string | null;
    error: string | null;
  } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    if (!pageId) return;
    let alive = true;
    void loadPostsAction(accountId, pageId, source, null).then((r) => {
      if (!alive) return;
      setData(
        r.error !== undefined
          ? { key, posts: [], after: null, error: r.error }
          : { key, posts: r.posts, after: r.after, error: null },
      );
    });
    return () => {
      alive = false;
    };
  }, [accountId, pageId, source, key]);

  const current = data?.key === key ? data : null;
  const loading = Boolean(pageId) && (!current || loadingMore);
  const posts = current?.posts ?? [];
  const after = current?.after ?? null;
  const error = current?.error ?? null;

  const loadMore = async () => {
    if (!current || !after) return;
    setLoadingMore(true);
    const r = await loadPostsAction(accountId, pageId, source, after);
    setLoadingMore(false);
    setData(
      r.error !== undefined
        ? { ...current, error: r.error }
        : { key, posts: [...current.posts, ...r.posts], after: r.after, error: null },
    );
  };

  if (!page) return <p className="text-xs text-muted-foreground">Escolha a página do Facebook lá em cima para ver os posts.</p>;

  const valid = value && value.pageId === pageId ? value : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-4 text-sm">
        {(
          [
            { id: "facebook", label: `Página do Facebook (${page.name})` },
            { id: "instagram", label: page.instagram ? `Instagram (@${page.instagram.username ?? page.instagram.id})` : "Instagram" },
          ] as const
        ).map((s) => (
          <label key={s.id} className="flex cursor-pointer items-center gap-2">
            <input
              type="radio"
              checked={source === s.id}
              disabled={s.id === "instagram" && !page.instagram}
              onChange={() => setSource(s.id)}
              className="size-4 accent-[hsl(var(--primary))]"
            />
            {s.label}
          </label>
        ))}
      </div>
      {!page.instagram ? (
        <p className="text-xs text-muted-foreground">Esta página não tem Instagram conectado na Meta.</p>
      ) : null}

      {valid ? (
        <div className="flex items-start gap-3 rounded-lg border border-[hsl(var(--primary)/0.5)] bg-[hsl(var(--primary)/0.06)] p-2">
          {valid.picture ? (
            // eslint-disable-next-line @next/next/no-img-element -- CDN da Meta, URL temporária
            <img src={valid.picture} alt="" referrerPolicy="no-referrer" className="size-16 shrink-0 rounded object-cover" />
          ) : null}
          <div className="min-w-0 flex-1 text-xs">
            <p className="font-medium">Post escolhido ({valid.source === "facebook" ? "Facebook" : "Instagram"})</p>
            <p className="line-clamp-3 text-muted-foreground">{valid.caption || "(sem legenda)"}</p>
          </div>
          <button type="button" onClick={() => onChange(null)} className="text-xs text-muted-foreground hover:text-destructive">
            Trocar
          </button>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}

      {!valid ? (
        <>
          <div className="grid max-h-96 grid-cols-3 gap-2 overflow-auto sm:grid-cols-4 md:grid-cols-6">
            {posts.map((p) => (
              <button
                key={p.id}
                type="button"
                title={p.caption}
                onClick={() => onChange({ source, id: p.id, pageId, picture: p.picture, caption: p.caption })}
                className="group relative aspect-square overflow-hidden rounded-lg border border-border bg-[hsl(var(--foreground)/0.04)] text-left hover:border-[hsl(var(--primary)/0.6)]"
              >
                {p.picture ? (
                  // eslint-disable-next-line @next/next/no-img-element -- CDN da Meta, URL temporária
                  <img src={p.picture} alt="" referrerPolicy="no-referrer" loading="lazy" className="size-full object-cover" />
                ) : (
                  <span className="line-clamp-5 p-2 text-[11px] text-muted-foreground">{p.caption || "(sem imagem)"}</span>
                )}
                {p.mediaType === "VIDEO" || p.mediaType === "CAROUSEL_ALBUM" ? (
                  <span className="absolute right-1 top-1 rounded bg-black/70 px-1 text-[10px] text-white">
                    {p.mediaType === "VIDEO" ? "vídeo" : "carrossel"}
                  </span>
                ) : null}
                {p.createdAt ? (
                  <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1 text-[10px] text-white">
                    {new Date(p.createdAt).toLocaleDateString("pt-BR")}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
          {loading ? (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" /> Carregando posts…
            </p>
          ) : posts.length === 0 && !error ? (
            <p className="text-xs text-muted-foreground">Nenhum post encontrado.</p>
          ) : after ? (
            <Button type="button" variant="ghost" onClick={() => void loadMore()}>
              Carregar mais
            </Button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------- criar do zero */

type CardDraft = {
  key: number;
  file: File | null;
  headline: string;
  description: string;
  link: string;
};

type CreativeDraft = {
  key: number;
  /** Imagem única, carrossel (cards) ou post já publicado. */
  format: "single" | "carousel" | "post";
  file: File | null;
  post: PickedPost | null;
  primaryText: string;
  headline: string;
  cta: string;
  adName: string;
  cards: CardDraft[];
};

let cardKey = 0;

function newCard(file: File | null = null): CardDraft {
  cardKey += 1;
  return { key: cardKey, file, headline: "", description: "", link: "" };
}

const TEXTAREA_CLASS =
  "w-full rounded-xl border border-border bg-[hsl(var(--foreground)/0.02)] p-3 text-sm focus-visible:border-[hsl(var(--primary)/0.4)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30";

let creativeKey = 0;

function newCreative(base?: CreativeDraft, file: File | null = null): CreativeDraft {
  creativeKey += 1;
  return {
    key: creativeKey,
    format: "single",
    file,
    post: null,
    // Novo criativo herda os textos do anterior (caso comum: mesma copy, imagem diferente).
    primaryText: base?.primaryText ?? "",
    headline: base?.headline ?? "",
    cta: base?.cta ?? "LEARN_MORE",
    adName: "",
    cards: [newCard(), newCard()],
  };
}

/** Formulário + botão "Criar outra campanha" que zera tudo para a próxima. */
export function CreateCampaignForm(props: {
  accountId: string;
  currency: string | null;
  pages: PageOption[];
  pixels: Option[];
}) {
  const [round, setRound] = useState(0);
  return <CreateCampaignFormInner key={round} {...props} onAnother={() => setRound((r) => r + 1)} />;
}

function CreateCampaignFormInner({
  accountId,
  currency,
  pages,
  pixels,
  onAnother,
}: {
  accountId: string;
  currency: string | null;
  pages: PageOption[];
  pixels: Option[];
  onAnother: () => void;
}) {
  const [state, action, pending] = useActionState<CreateState, FormData>(createCampaignAction, {});
  const [goal, setGoal] = useState<CampaignGoal>("sales");
  const [active, setActive] = useState(false);
  const [creatives, setCreatives] = useState<CreativeDraft[]>(() => [newCreative()]);
  const [progress, setProgress] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  // Vendas pode converter no site (pixel + link) ou em app de mensagens.
  const [conversionLocation, setConversionLocation] = useState<"website" | "messages">("website");
  const [autoDest, setAutoDest] = useState(true);
  const [manualDests, setManualDests] = useState<MessageDestination[]>(["whatsapp"]);
  const [pageId, setPageId] = useState("");
  const selectedPage = pages.find((p) => p.id === pageId) ?? null;
  const usesMessages = goal === "whatsapp" || (goal === "sales" && conversionLocation === "messages");
  // Destino automático = todos os apps disponíveis (Instagram só se a página tiver IG).
  const dests: MessageDestination[] = autoDest
    ? (["whatsapp", "messenger", "instagram"] as MessageDestination[]).filter(
        (d) => d !== "instagram" || Boolean(selectedPage?.instagram),
      )
    : manualDests;
  const setDests = setManualDests;
  const needsPixel = (goal === "sales" && conversionLocation === "website") || goal === "leads";
  const busy = pending || progress !== null;

  const update = (key: number, patch: Partial<CreativeDraft>) =>
    setCreatives((list) => list.map((c) => (c.key === key ? { ...c, ...patch } : c)));

  const addFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const picked = Array.from(files);
    setCreatives((list) => {
      const last = list[list.length - 1];
      // Se o último criativo ainda está sem imagem, a primeira imagem entra nele.
      const startsOnLast = Boolean(last && !last.file);
      const next = startsOnLast ? [...list.slice(0, -1), { ...last, file: picked[0] }] : [...list];
      picked
        .slice(startsOnLast ? 1 : 0)
        .forEach((file) => next.push(newCreative(next[next.length - 1], file)));
      return next;
    });
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setUploadError(null);
    const form = new FormData(event.currentTarget);
    if (!pageId) {
      setUploadError("Escolha a página do Facebook.");
      document.getElementById("c-page")?.focus();
      return;
    }

    for (const [index, c] of creatives.entries()) {
      if (c.format === "post" && (!c.post || c.post.pageId !== pageId)) {
        setUploadError(`Criativo ${index + 1}: escolha o post${c.post ? " de novo (a página mudou)" : ""}.`);
        return;
      }
      if (c.format === "single" && !c.file) {
        setUploadError(`Criativo ${index + 1}: escolha a imagem.`);
        return;
      }
      if (c.format === "carousel") {
        if (c.cards.length < CAROUSEL_MIN_CARDS || c.cards.length > CAROUSEL_MAX_CARDS) {
          setUploadError(`Criativo ${index + 1}: o carrossel precisa de ${CAROUSEL_MIN_CARDS} a ${CAROUSEL_MAX_CARDS} cartões.`);
          return;
        }
        const bad = c.cards.findIndex((card) => !card.file || !card.headline.trim());
        if (bad >= 0) {
          setUploadError(`Criativo ${index + 1}, cartão ${bad + 1}: escolha a imagem e escreva o título.`);
          return;
        }
      }
    }

    if (active) {
      const budget = String(form.get("dailyBudget") ?? "?");
      const ok = window.confirm(
        `Criar e ATIVAR já, com ${creatives.length} anúncio(s)? Orçamento diário: ${currency ?? ""} ${budget}. A campanha começa a gastar assim que a Meta aprovar.`,
      );
      if (!ok) return;
    }

    // Uma imagem por requisição: fica abaixo do limite de corpo da Vercel.
    const totalImages = creatives.reduce(
      (n, c) => n + (c.format === "carousel" ? c.cards.length : c.format === "post" ? 0 : 1),
      0,
    );
    let sent = 0;
    const uploadOne = async (file: File): Promise<string | { error: string }> => {
      sent += 1;
      setProgress(`Enviando imagem ${sent} de ${totalImages}…`);
      const upload = new FormData();
      upload.set("accountId", accountId);
      upload.set("image", file);
      const result = await uploadAdImageAction(upload);
      return result.hash ?? { error: result.error ?? "falha ao enviar a imagem." };
    };

    const payload: Record<string, unknown>[] = [];
    for (const [index, item] of creatives.entries()) {
      const base = {
        format: item.format,
        primaryText: item.primaryText,
        headline: item.headline,
        cta: item.cta,
        adName: item.adName,
      };

      if (item.format === "post") {
        payload.push({ ...base, imageHash: "", cards: [], post: { source: item.post?.source, id: item.post?.id } });
      } else if (item.format === "carousel") {
        const cards: Record<string, string>[] = [];
        for (const [cardIndex, card] of item.cards.entries()) {
          const hash = await uploadOne(card.file as File);
          if (typeof hash !== "string") {
            setProgress(null);
            setUploadError(`Criativo ${index + 1}, cartão ${cardIndex + 1}: ${hash.error}`);
            return;
          }
          cards.push({ imageHash: hash, headline: card.headline, description: card.description, link: card.link });
        }
        payload.push({ ...base, imageHash: "", cards });
      } else {
        const hash = await uploadOne(item.file as File);
        if (typeof hash !== "string") {
          setProgress(null);
          setUploadError(`Criativo ${index + 1}: ${hash.error}`);
          return;
        }
        payload.push({ ...base, imageHash: hash, cards: [] });
      }
    }

    setProgress(null);
    form.set("creatives", JSON.stringify(payload));
    startTransition(() => action(form));
  };

  return (
    <form onSubmit={submit} className="space-y-5 p-5">
      <input type="hidden" name="accountId" value={accountId} />

      <fieldset className="space-y-2">
        <Label>Objetivo</Label>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {GOAL_OPTIONS.map((option) => (
            <label
              key={option.id}
              className={`flex cursor-pointer gap-3 rounded-xl border p-3 text-sm ${
                goal === option.id
                  ? "border-[hsl(var(--primary)/0.5)] bg-[hsl(var(--primary)/0.06)]"
                  : "border-border"
              }`}
            >
              <input
                type="radio"
                name="goal"
                value={option.id}
                checked={goal === option.id}
                onChange={() => setGoal(option.id)}
                className="mt-1 size-4 accent-[hsl(var(--primary))]"
              />
              <span>
                <span className="block font-medium">{option.label}</span>
                <span className="block text-xs text-muted-foreground">{option.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="c-name">Nome da campanha</Label>
          <Input id="c-name" name="name" maxLength={150} required />
        </div>
        <div className="space-y-2">
          <Label htmlFor="c-budget">Orçamento diário da campanha (CBO){currency ? ` (${currency})` : ""}</Label>
          <Input id="c-budget" name="dailyBudget" inputMode="decimal" placeholder="50,00" required />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="c-page">Página do Facebook</Label>
          <PagePicker id="c-page" name="pageId" pages={pages} value={pageId} onChange={setPageId} />
        </div>

        {needsPixel ? (
          <div className="space-y-2">
            <Label htmlFor="c-pixel">Pixel</Label>
            <select id="c-pixel" name="pixelId" className={SELECT_CLASS} required>
              <option value="">Escolha…</option>
              {pixels.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        {goal === "sales" ? (
          <div className="space-y-2">
            <Label htmlFor="c-location">Local da conversão</Label>
            <select
              id="c-location"
              name="conversionLocation"
              className={SELECT_CLASS}
              value={conversionLocation}
              onChange={(event) => setConversionLocation(event.target.value as "website" | "messages")}
            >
              <option value="website">Site</option>
              <option value="messages">Destinos das mensagens</option>
            </select>
          </div>
        ) : null}

        {usesMessages ? (
          <>
            <fieldset className="space-y-2 sm:col-span-2">
              <Label>Destinos das mensagens</Label>
              <label className="flex cursor-pointer items-start gap-2 text-sm">
                <input
                  type="radio"
                  checked={autoDest}
                  onChange={() => setAutoDest(true)}
                  className="mt-1 size-4 accent-[hsl(var(--primary))]"
                />
                <span>
                  <span className="block">Destino automático (recomendado)</span>
                  <span className="block text-xs text-muted-foreground">
                    A Meta leva cada pessoa para o app de mensagens onde ela mais interage
                    {selectedPage && !selectedPage.instagram ? " (Instagram fica de fora: a página não tem IG conectado)" : ""}.
                  </span>
                </span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="radio"
                  checked={!autoDest}
                  onChange={() => setAutoDest(false)}
                  className="size-4 accent-[hsl(var(--primary))]"
                />
                Escolher manualmente
              </label>

              {autoDest ? (
                dests.map((d) => <input key={d} type="hidden" name="messageDest" value={d} />)
              ) : (
                <div className="flex flex-wrap gap-4 pl-6">
                  {MESSAGE_DESTINATIONS.map((d) => (
                    <label key={d.id} className="flex cursor-pointer items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        name="messageDest"
                        value={d.id}
                        checked={dests.includes(d.id)}
                        onChange={(event) =>
                          setDests((list) =>
                            event.target.checked ? [...list, d.id] : list.filter((x) => x !== d.id),
                          )
                        }
                        className="size-4 accent-[hsl(var(--primary))]"
                      />
                      {d.label}
                    </label>
                  ))}
                </div>
              )}
              {dests.length === 0 ? (
                <p className="text-xs text-destructive">Escolha pelo menos um destino.</p>
              ) : null}
            </fieldset>

            {dests.includes("whatsapp") ? (
              <div className="space-y-2">
                <Label htmlFor="c-wa">WhatsApp (com DDI e DDD)</Label>
                <Input id="c-wa" name="whatsapp" inputMode="tel" placeholder="5511999998888" required />
              </div>
            ) : null}

            {dests.includes("instagram") ? (
              <div className="space-y-2">
                <Label>Instagram</Label>
                {selectedPage?.instagram ? (
                  <p className="flex h-10 items-center text-sm">
                    @{selectedPage.instagram.username ?? selectedPage.instagram.id}
                  </p>
                ) : (
                  <p className="text-xs text-destructive">
                    {pageId
                      ? "Esta página não tem Instagram conectado na Meta."
                      : "Escolha a página para usar o Instagram dela."}
                  </p>
                )}
                <input type="hidden" name="instagramUserId" value={selectedPage?.instagram?.id ?? ""} />
              </div>
            ) : null}
          </>
        ) : (
          <div className="space-y-2">
            <Label htmlFor="c-link">Link de destino</Label>
            <Input id="c-link" name="link" type="url" placeholder="https://..." required />
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="space-y-2">
          <Label htmlFor="c-age-min">Idade mín.</Label>
          <Input id="c-age-min" name="ageMin" type="number" min={18} max={65} defaultValue={18} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="c-age-max">Idade máx.</Label>
          <Input id="c-age-max" name="ageMax" type="number" min={18} max={65} defaultValue={65} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="c-gender">Gênero</Label>
          <select id="c-gender" name="gender" className={SELECT_CLASS} defaultValue="all">
            <option value="all">Todos</option>
            <option value="female">Mulheres</option>
            <option value="male">Homens</option>
          </select>
        </div>
      </div>
      <p className="-mt-3 text-xs text-muted-foreground">
        Público: Brasil. Segmentação por interesse e públicos salvos você ajusta depois, na Meta.
      </p>

      <div className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="micro-label">Criativos ({creatives.length})</p>
          <p className="text-xs text-muted-foreground">
            Cada criativo vira um anúncio. Acima de 50, a campanha ganha conjuntos extras (limite da Meta por conjunto).
          </p>
        </div>
        <p className="text-xs text-muted-foreground">
          Todos os anúncios saem com “vários anunciantes” desmarcado e os parâmetros de URL:{" "}
          <code className="break-all font-mono text-[0.68rem]">{DEFAULT_URL_TAGS}</code>
        </p>

        {creatives.map((item, index) => (
          <div key={item.key} className="space-y-3 rounded-xl border border-border p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium">Criativo {index + 1}</p>
              {creatives.length > 1 ? (
                <button
                  type="button"
                  onClick={() => setCreatives((list) => list.filter((c) => c.key !== item.key))}
                  className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="size-3.5" /> Remover
                </button>
              ) : null}
            </div>
            <div className="flex gap-4 text-sm">
              {(
                [
                  { id: "single", label: "Imagem única" },
                  { id: "carousel", label: "Carrossel" },
                  { id: "post", label: "Usar post existente" },
                ] as const
              ).map((f) => (
                <label key={f.id} className="flex cursor-pointer items-center gap-2">
                  <input
                    type="radio"
                    checked={item.format === f.id}
                    onChange={() => update(item.key, { format: f.id })}
                    className="size-4 accent-[hsl(var(--primary))]"
                  />
                  {f.label}
                </label>
              ))}
            </div>

            {item.format === "post" ? (
              <PostPicker
                accountId={accountId}
                page={selectedPage}
                value={item.post}
                onChange={(post) => update(item.key, { post })}
              />
            ) : item.format === "single" ? (
              <div className="space-y-2">
                <Label htmlFor={`c-image-${item.key}`}>Imagem (JPG ou PNG, até 4 MB)</Label>
                <Input
                  id={`c-image-${item.key}`}
                  type="file"
                  accept="image/jpeg,image/png"
                  onChange={(event) => update(item.key, { file: event.target.files?.[0] ?? null })}
                />
                {item.file ? <p className="text-xs text-muted-foreground">{item.file.name}</p> : null}
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">
                  Cartões ({item.cards.length} de {CAROUSEL_MAX_CARDS}) — cada um com imagem, título e, se quiser,
                  descrição e link próprio (vazio usa o link da campanha).
                </p>
                {item.cards.map((card, cardIndex) => {
                  const setCard = (patch: Partial<CardDraft>) =>
                    update(item.key, {
                      cards: item.cards.map((c) => (c.key === card.key ? { ...c, ...patch } : c)),
                    });
                  return (
                    <div key={card.key} className="space-y-2 rounded-lg border border-border p-3">
                      <div className="flex items-center justify-between">
                        <p className="text-xs font-medium">Cartão {cardIndex + 1}</p>
                        {item.cards.length > CAROUSEL_MIN_CARDS ? (
                          <button
                            type="button"
                            onClick={() => update(item.key, { cards: item.cards.filter((c) => c.key !== card.key) })}
                            className="text-xs text-muted-foreground hover:text-destructive"
                          >
                            Remover
                          </button>
                        ) : null}
                      </div>
                      <Input
                        type="file"
                        accept="image/jpeg,image/png"
                        aria-label={`Imagem do cartão ${cardIndex + 1}`}
                        onChange={(event) => setCard({ file: event.target.files?.[0] ?? null })}
                      />
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <Input
                          placeholder="Título"
                          maxLength={255}
                          value={card.headline}
                          onChange={(event) => setCard({ headline: event.target.value })}
                        />
                        <Input
                          placeholder="Descrição (opcional)"
                          maxLength={255}
                          value={card.description}
                          onChange={(event) => setCard({ description: event.target.value })}
                        />
                        {!usesMessages ? (
                          <Input
                            type="url"
                            placeholder="Link (opcional)"
                            value={card.link}
                            onChange={(event) => setCard({ link: event.target.value })}
                          />
                        ) : null}
                      </div>
                    </div>
                  );
                })}
                {item.cards.length < CAROUSEL_MAX_CARDS ? (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => update(item.key, { cards: [...item.cards, newCard()] })}
                  >
                    <Plus className="size-4" /> Adicionar cartão
                  </Button>
                ) : null}
              </div>
            )}
            {item.format !== "post" ? (
            <div className="space-y-2">
              <Label htmlFor={`c-text-${item.key}`}>Texto principal</Label>
              <textarea
                id={`c-text-${item.key}`}
                rows={3}
                maxLength={2000}
                required
                value={item.primaryText}
                onChange={(event) => update(item.key, { primaryText: event.target.value })}
                className={TEXTAREA_CLASS}
              />
            </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                O anúncio usa o texto, a mídia, as curtidas e os comentários do próprio post.
                {item.post?.source === "facebook" ? " Post do Facebook mantém o botão e o link que já tem." : ""}
              </p>
            )}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {item.format === "single" ? (
                <div className="space-y-2">
                  <Label htmlFor={`c-headline-${item.key}`}>Título</Label>
                  <Input
                    id={`c-headline-${item.key}`}
                    maxLength={255}
                    required
                    value={item.headline}
                    onChange={(event) => update(item.key, { headline: event.target.value })}
                  />
                </div>
              ) : null}
              {!usesMessages && !(item.format === "post" && item.post?.source === "facebook") ? (
                <div className="space-y-2">
                  <Label htmlFor={`c-cta-${item.key}`}>Botão</Label>
                  <select
                    id={`c-cta-${item.key}`}
                    className={SELECT_CLASS}
                    value={item.cta}
                    onChange={(event) => update(item.key, { cta: event.target.value })}
                  >
                    {CTA_OPTIONS.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
              <div className="space-y-2">
                <Label htmlFor={`c-adname-${item.key}`}>Nome do anúncio (opcional)</Label>
                <Input
                  id={`c-adname-${item.key}`}
                  maxLength={150}
                  value={item.adName}
                  onChange={(event) => update(item.key, { adName: event.target.value })}
                />
              </div>
            </div>
          </div>
        ))}

        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="ghost"
            onClick={() => setCreatives((list) => [...list, newCreative(list[list.length - 1])])}
          >
            <Plus className="size-4" /> Adicionar criativo
          </Button>
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
            <ImagePlus className="size-4" />
            Adicionar várias imagens de uma vez
            <input
              type="file"
              accept="image/jpeg,image/png"
              multiple
              className="sr-only"
              onChange={(event) => {
                addFiles(event.target.files);
                event.target.value = "";
              }}
            />
          </label>
        </div>
      </div>

      <ActivateToggle active={active} onChange={setActive} />

      <div className="flex flex-wrap items-center gap-3">
        {state.ok ? (
          <Button type="button" variant="primary" onClick={onAnother}>
            <Plus className="size-4" /> Criar outra campanha
          </Button>
        ) : (
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Rocket className="size-4" />}
            {active ? "Criar e ativar" : "Criar pausada"}
          </Button>
        )}
        {progress ? (
          <p className="text-sm text-muted-foreground">{progress}</p>
        ) : pending ? (
          <p className="text-sm text-muted-foreground">Criando campanha com {creatives.length} anúncio(s) na Meta…</p>
        ) : null}
        {uploadError ? (
          <p role="alert" className="text-sm text-destructive">
            {uploadError}
          </p>
        ) : (
          <Result state={state} />
        )}
      </div>
    </form>
  );
}

/* ----------------------------------------------------------------- duplicar */

export function DuplicateCampaignForm({
  accountId,
  currency,
  campaigns,
}: {
  accountId: string;
  currency: string | null;
  campaigns: CampaignOption[];
}) {
  const [state, action, pending] = useActionState<CreateState, FormData>(
    duplicateCampaignAction,
    {},
  );
  const [active, setActive] = useState(false);
  const [sourceId, setSourceId] = useState("");
  const source = campaigns.find((c) => c.id === sourceId);

  return (
    <form
      action={action}
      onSubmit={(event) => {
        if (!active) return;
        const ok = window.confirm("Duplicar e ATIVAR já? A cópia começa a gastar assim que a Meta aprovar.");
        if (!ok) event.preventDefault();
      }}
      className="space-y-5 p-5"
    >
      <input type="hidden" name="accountId" value={accountId} />

      <div className="space-y-2">
        <Label htmlFor="d-source">Campanha de origem</Label>
        <select
          id="d-source"
          name="sourceId"
          value={sourceId}
          onChange={(event) => setSourceId(event.target.value)}
          className={SELECT_CLASS}
          required
        >
          <option value="">Escolha…</option>
          {campaigns.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} · {c.status === "ACTIVE" ? "ativa" : "pausada"}
            </option>
          ))}
        </select>
        <p className="text-xs text-muted-foreground">
          Copia a campanha inteira: conjuntos, públicos, criativos e anúncios.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="d-name">Nome da cópia</Label>
          <Input
            id="d-name"
            name="name"
            maxLength={150}
            required
            key={sourceId}
            defaultValue={source ? `${source.name} - cópia` : ""}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="d-budget">
            Novo orçamento diário{currency ? ` (${currency})` : ""}
          </Label>
          <Input
            id="d-budget"
            name="dailyBudget"
            inputMode="decimal"
            placeholder={
              source?.dailyBudget ? `deixe vazio para manter ${source.dailyBudget}` : "deixe vazio para manter"
            }
          />
        </div>
      </div>

      <ActivateToggle active={active} onChange={setActive} />

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" disabled={pending || campaigns.length === 0}>
          {pending ? <Loader2 className="size-4 animate-spin" /> : <Rocket className="size-4" />}
          {active ? "Duplicar e ativar" : "Duplicar pausada"}
        </Button>
        <Result state={state} />
      </div>
    </form>
  );
}
