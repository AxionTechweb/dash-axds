"use client";

import {
  Check,
  ChevronDown,
  ImagePlus,
  Loader2,
  MessageCircle,
  Newspaper,
  Plus,
  Rocket,
  Search,
  Share2,
  ThumbsUp,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import {
  CAROUSEL_MAX_CARDS,
  CAROUSEL_MIN_CARDS,
  CTA_OPTIONS,
  LEAD_FORM_CTA_IDS,
  LEAD_FORM_CTA_OPTIONS,
  type LeadLocation,
  DEFAULT_URL_TAGS,
  GOAL_OPTIONS,
  MESSAGE_DESTINATIONS,
  MULTI_MEDIA_MAX,
  MULTI_TEXT_MAX,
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
import { LeadFormSection } from "./lead-form-section";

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

/** Ícones de marca simples (o lucide não traz mais logos de marca). */
function FacebookIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={className} fill="currentColor">
      <path d="M13.5 21v-7.5h2.5l.4-3h-2.9V8.6c0-.9.3-1.5 1.5-1.5h1.5V4.4c-.3 0-1.2-.1-2.2-.1-2.2 0-3.7 1.3-3.7 3.8v2.4H8v3h2.6V21h2.9Z" />
    </svg>
  );
}

function InstagramIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={className} fill="none" stroke="currentColor" strokeWidth={2}>
      <rect x="3" y="3" width="18" height="18" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.5" cy="6.5" r="0.8" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Enter num campo da janela não pode enviar o formulário da campanha. */
const noSubmitOnEnter = (event: React.KeyboardEvent) => {
  if (event.key === "Enter") event.preventDefault();
};

/** Id curto como o Gerenciador mostra (sem o "<página>_" do Facebook). */
function shortPostId(id: string): string {
  const i = id.indexOf("_");
  return i >= 0 ? id.slice(i + 1) : id;
}

function Thumb({ src, size = 56 }: { src: string | null; size?: number }) {
  if (!src) {
    return <span className="block shrink-0 rounded bg-[hsl(var(--foreground)/0.06)]" style={{ width: size, height: size }} />;
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- CDN da Meta, URL temporária
    <img
      src={src}
      alt=""
      referrerPolicy="no-referrer"
      loading="lazy"
      className="shrink-0 rounded object-cover"
      style={{ width: size, height: size }}
    />
  );
}

/**
 * Janela "Selecionar post", no modelo do Gerenciador de Anúncios: abas
 * Facebook / Instagram, busca e tabela com post, ID, fonte, mídia e data.
 */
function SelectPostDialog({
  accountId,
  pages,
  pageId,
  onPageChange,
  initialSource,
  onPick,
  onClose,
}: {
  accountId: string;
  pages: PageOption[];
  pageId: string;
  onPageChange: (id: string) => void;
  initialSource: PostSource;
  onPick: (post: PickedPost) => void;
  onClose: () => void;
}) {
  const page = pages.find((p) => p.id === pageId) ?? null;
  const [source, setSource] = useState<PostSource>(initialSource);
  const [query, setQuery] = useState("");
  const key = `${pageId}:${source}`;
  const [data, setData] = useState<{
    key: string;
    posts: ExistingPost[];
    after: string | null;
    error: string | null;
  } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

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
  const after = current?.after ?? null;
  const q = query.trim().toLowerCase();
  const posts = (current?.posts ?? []).filter(
    (p) => !q || p.caption.toLowerCase().includes(q) || p.id.includes(q),
  );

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

  const fmt = (n: number | null) => (n === null ? "—" : n.toLocaleString("pt-BR"));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Selecionar post"
      className="fixed inset-0 z-50 flex items-start justify-center overflow-auto bg-black/70 p-4 sm:p-8"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-5xl space-y-4 rounded-2xl border border-border bg-background p-5 shadow-2xl">
        <div className="flex items-center justify-between gap-3">
          <p className="text-base font-medium">Selecionar post</p>
          <button type="button" onClick={onClose} aria-label="Fechar" className="text-muted-foreground hover:text-foreground">
            <X className="size-5" />
          </button>
        </div>

        <div className="max-w-md space-y-2">
          <Label htmlFor="sp-page">Página do Facebook</Label>
          <PagePicker id="sp-page" name="" pages={pages} value={pageId} onChange={onPageChange} />
        </div>

        <div role="tablist" className="flex gap-1 border-b border-border">
          {(
            [
              { id: "facebook", label: "Facebook", icon: <FacebookIcon className="size-4" /> },
              { id: "instagram", label: "Instagram", icon: <InstagramIcon className="size-4" /> },
            ] as const
          ).map((tab) => {
            const disabled = tab.id === "instagram" && Boolean(page) && !page?.instagram;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={source === tab.id}
                disabled={disabled}
                title={disabled ? "Esta página não tem Instagram conectado na Meta" : undefined}
                onClick={() => setSource(tab.id)}
                className={`-mb-px inline-flex items-center gap-2 border-b-2 px-3 py-2 text-sm disabled:opacity-40 ${
                  source === tab.id ? "border-[hsl(var(--primary))] text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                {tab.icon}
                {tab.label}
                {tab.id === "instagram" && page?.instagram?.username ? (
                  <span className="text-xs text-muted-foreground">@{page.instagram.username}</span>
                ) : null}
              </button>
            );
          })}
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="ID do post ou palavras do texto"
            onKeyDown={noSubmitOnEnter}
            className="pl-9"
            aria-label="Buscar post"
          />
        </div>

        {!pageId ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Escolha a página para ver os posts.</p>
        ) : (
          <div className="max-h-[55vh] overflow-auto rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-background text-left text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="px-3 py-2 font-medium">Post do {source === "facebook" ? "Facebook" : "Instagram"}</th>
                  <th className="px-3 py-2 font-medium">ID do post</th>
                  <th className="px-3 py-2 font-medium">Fonte</th>
                  <th className="px-3 py-2 font-medium">Mídia</th>
                  <th className="px-3 py-2 font-medium">Data de criação</th>
                </tr>
              </thead>
              <tbody>
                {posts.map((p) => (
                  <tr
                    key={p.id}
                    tabIndex={0}
                    onClick={() => onPick({ source, id: p.id, pageId, picture: p.picture, caption: p.caption })}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onPick({ source, id: p.id, pageId, picture: p.picture, caption: p.caption });
                      }
                    }}
                    className="cursor-pointer border-b border-border last:border-0 hover:bg-[hsl(var(--primary)/0.08)] focus-visible:bg-[hsl(var(--primary)/0.08)] focus-visible:outline-none"
                  >
                    <td className="px-3 py-2">
                      <div className="flex items-start gap-3">
                        <Thumb src={p.picture} size={64} />
                        <div className="min-w-0 space-y-2">
                          <p className="line-clamp-2 max-w-sm">{p.caption || "(sem texto)"}</p>
                          <p className="flex gap-4 text-xs text-muted-foreground">
                            <span className="inline-flex items-center gap-1"><ThumbsUp className="size-3.5" /> {fmt(p.likes)}</span>
                            <span className="inline-flex items-center gap-1"><MessageCircle className="size-3.5" /> {fmt(p.comments)}</span>
                            {source === "facebook" ? (
                              <span className="inline-flex items-center gap-1"><Share2 className="size-3.5" /> {fmt(p.shares)}</span>
                            ) : null}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2 font-mono text-xs">{shortPostId(p.id)}</td>
                    <td className="px-3 py-2 text-xs">
                      <span className="inline-flex items-center gap-1">
                        {source === "facebook" ? <FacebookIcon className="size-3.5" /> : <InstagramIcon className="size-3.5" />}
                        {p.origin ?? "Feed"}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-xs">{p.mediaType ?? "—"}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-xs">
                      {p.createdAt
                        ? new Date(p.createdAt).toLocaleDateString("pt-BR", { day: "numeric", month: "short", year: "numeric" })
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {current?.error ? (
              <p role="alert" className="p-4 text-sm text-destructive">
                {current.error}
              </p>
            ) : null}
            {loading ? (
              <p className="flex items-center justify-center gap-2 p-6 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" /> Carregando posts…
              </p>
            ) : posts.length === 0 && !current?.error ? (
              <p className="p-6 text-center text-sm text-muted-foreground">
                {q ? "Nenhum post com essa busca." : "Nenhum post publicado encontrado."}
              </p>
            ) : null}
          </div>
        )}

        {after && !loading ? (
          <Button type="button" variant="ghost" onClick={() => void loadMore()}>
            Carregar mais
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/**
 * "Usar post existente": botões "Selecionar post" (abre a janela) e
 * "Inserir a identificação do post" (cola o ID), como no Gerenciador.
 */
function PostPicker({
  accountId,
  pages,
  pageId,
  onPageChange,
  value,
  onChange,
}: {
  accountId: string;
  pages: PageOption[];
  pageId: string;
  onPageChange: (id: string) => void;
  value: PickedPost | null;
  onChange: (post: PickedPost | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [manual, setManual] = useState(false);
  const [manualSource, setManualSource] = useState<PostSource>("facebook");
  const [manualId, setManualId] = useState("");
  const [manualError, setManualError] = useState<string | null>(null);
  const page = pages.find((p) => p.id === pageId) ?? null;
  const valid = value && value.pageId === pageId ? value : null;

  const applyManualId = () => {
    setManualError(null);
    const raw = manualId.trim();
    if (!pageId) return setManualError("Escolha a página do Facebook primeiro.");
    if (manualSource === "facebook") {
      const m = raw.match(/^(?:(\d+)_)?(\d{5,})$/);
      if (!m) return setManualError("ID inválido. Use só os números do post.");
      if (m[1] && m[1] !== pageId) return setManualError("Esse post é de outra página.");
      onChange({ source: "facebook", id: `${pageId}_${m[2]}`, pageId, picture: null, caption: "" });
    } else {
      if (!/^\d{5,}$/.test(raw)) return setManualError("ID inválido. Use só os números da mídia do Instagram.");
      if (!page?.instagram) return setManualError("Esta página não tem Instagram conectado.");
      onChange({ source: "instagram", id: raw, pageId, picture: null, caption: "" });
    }
    setManual(false);
    setManualId("");
  };

  return (
    <div className="space-y-3">
      {valid ? (
        <div className="flex items-start gap-3 rounded-xl border border-[hsl(var(--primary)/0.5)] bg-[hsl(var(--primary)/0.06)] p-3">
          <Thumb src={valid.picture} size={64} />
          <div className="min-w-0 flex-1 space-y-1 text-sm">
            <p className="font-medium">
              Post do {valid.source === "facebook" ? "Facebook" : "Instagram"} ·{" "}
              <span className="font-mono text-xs">{shortPostId(valid.id)}</span>
            </p>
            <p className="line-clamp-2 text-xs text-muted-foreground">{valid.caption || "(texto do próprio post)"}</p>
          </div>
          <button type="button" onClick={() => setOpen(true)} className="text-xs text-muted-foreground hover:text-foreground">
            Trocar
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          <Button type="button" variant="primary" onClick={() => setOpen(true)}>
            <Newspaper className="size-4" /> Selecionar post
          </Button>
          <div>
            <button
              type="button"
              onClick={() => setManual((m) => !m)}
              className="text-sm text-primary underline-offset-2 hover:underline"
            >
              Inserir a identificação do post
            </button>
          </div>
        </div>
      )}

      {manual && !valid ? (
        <div className="space-y-2 rounded-xl border border-border p-3">
          <div className="flex gap-4 text-sm">
            {(["facebook", "instagram"] as const).map((s) => (
              <label key={s} className="flex cursor-pointer items-center gap-2">
                <input
                  type="radio"
                  checked={manualSource === s}
                  onChange={() => setManualSource(s)}
                  className="size-4 accent-[hsl(var(--primary))]"
                />
                {s === "facebook" ? "Facebook" : "Instagram"}
              </label>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Input
              value={manualId}
              onChange={(event) => setManualId(event.target.value)}
              placeholder={manualSource === "facebook" ? "ID do post, ex.: 122099636451582829" : "ID da mídia do Instagram"}
              inputMode="numeric"
              onKeyDown={(event) => {
                noSubmitOnEnter(event);
                if (event.key === "Enter") applyManualId();
              }}
              className="max-w-sm"
              aria-label="ID do post"
            />
            <Button type="button" variant="ghost" onClick={applyManualId}>
              Usar este post
            </Button>
          </div>
          {manualError ? <p className="text-xs text-destructive">{manualError}</p> : null}
        </div>
      ) : null}

      {open ? (
        <SelectPostDialog
          accountId={accountId}
          pages={pages}
          pageId={pageId}
          onPageChange={onPageChange}
          initialSource={valid?.source ?? "facebook"}
          onPick={(post) => {
            onChange(post);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------- criar do zero */

const MEDIA_ACCEPT = "image/jpeg,image/png,video/mp4,video/quicktime";
const MAX_IMAGE_SIZE = 4 * 1024 * 1024;
const MAX_VIDEO_SIZE = 1024 * 1024 * 1024;

function isVideoFile(file: File): boolean {
  return file.type.startsWith("video/") || /\.(mp4|mov|m4v)$/i.test(file.name);
}

function formatSize(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
}

/** null = arquivo aceito; senão, o motivo. */
function mediaProblem(file: File): string | null {
  if (isVideoFile(file)) {
    return file.size > MAX_VIDEO_SIZE ? "o vídeo passa de 1 GB. Comprima e tente de novo." : null;
  }
  if (!["image/jpeg", "image/png"].includes(file.type)) return "envie JPG, PNG, MP4 ou MOV.";
  return file.size > MAX_IMAGE_SIZE ? "a imagem passa de 4 MB. Comprima e tente de novo." : null;
}

/** Capa do anúncio de vídeo: um quadro de ~1 s do próprio vídeo, em JPG (lado maior até 1280 px). */
async function videoThumbnail(file: File): Promise<File | null> {
  // Navegador que não decodifica o vídeo nunca dispara os eventos: desiste em 20 s.
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), 20_000));
  return Promise.race([grabFrame(file), timeout]);
}

async function grabFrame(file: File): Promise<File | null> {
  const url = URL.createObjectURL(file);
  try {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.src = url;
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error("video"));
    });
    video.currentTime = Math.min(1, (video.duration || 0) / 2);
    await new Promise<void>((resolve, reject) => {
      video.onseeked = () => resolve();
      video.onerror = () => reject(new Error("video"));
    });
    const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
    return blob ? new File([blob], "capa.jpg", { type: "image/jpeg" }) : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

type VideoStep = { ok?: boolean; error?: string; videoId?: string | null; sessionId?: string | null; start?: number; end?: number };

async function videoPhase(fields: Record<string, string | Blob>): Promise<VideoStep> {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  try {
    const response = await fetch("/api/meta/video", { method: "POST", body: form });
    const body = (await response.json().catch(() => null)) as VideoStep | null;
    if (!body) return { error: `falha no envio do vídeo (HTTP ${response.status}).` };
    return body;
  } catch {
    return { error: "a conexão caiu no envio do vídeo. Tente de novo." };
  }
}

/** Sobe o vídeo para a conta em partes (a Meta decide o tamanho de cada uma). */
async function uploadVideo(
  accountId: string,
  file: File,
  title: string,
  onProgress: (pct: number) => void,
): Promise<{ videoId: string } | { error: string }> {
  const started = await videoPhase({ phase: "start", accountId, fileSize: String(file.size) });
  if (!started.ok || !started.videoId || !started.sessionId) return { error: started.error ?? "a Meta não abriu o envio." };
  const { videoId, sessionId } = started;
  let start = started.start ?? 0;
  let end = started.end ?? 0;
  onProgress(0);
  while (start < end) {
    let step: VideoStep = {};
    // Até 3 tentativas por parte: uma queda de rede não perde o vídeo inteiro.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      step = await videoPhase({
        phase: "transfer",
        accountId,
        sessionId,
        start: String(start),
        chunk: file.slice(start, end),
      });
      if (step.ok) break;
    }
    if (!step.ok) return { error: step.error ?? "falha no envio do vídeo." };
    start = step.start ?? end;
    end = step.end ?? end;
    onProgress(Math.min(99, Math.round((start / file.size) * 100)));
  }
  const finished = await videoPhase({ phase: "finish", accountId, sessionId, title });
  if (!finished.ok) return { error: finished.error ?? "a Meta não concluiu o envio." };
  onProgress(100);
  return { videoId };
}

type CardDraft = {
  key: number;
  file: File | null;
  headline: string;
  description: string;
  link: string;
};

type CreativeDraft = {
  key: number;
  /** Imagem única, carrossel (cards), post já publicado, criativo dinâmico ou mídia flexível. */
  format: "single" | "carousel" | "post" | "dynamic" | "flexible";
  file: File | null;
  /** Só dinâmico/flexível: várias mídias, textos e títulos. */
  files: File[];
  texts: string[];
  headlines: string[];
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
    files: [],
    texts: [base?.primaryText ?? ""],
    headlines: [base?.headline ?? ""],
  };
}

const isMulti = (format: CreativeDraft["format"]) => format === "dynamic" || format === "flexible";

/** Lista de até MULTI_TEXT_MAX textos (texto principal ou título) com "+ adicionar". */
function TextList({
  label,
  values,
  multiline,
  maxLength,
  onChange,
}: {
  label: string;
  values: string[];
  multiline: boolean;
  maxLength: number;
  onChange: (values: string[]) => void;
}) {
  const set = (index: number, value: string) => onChange(values.map((v, i) => (i === index ? value : v)));
  return (
    <div className="space-y-2">
      <Label>
        {label} ({values.length} de {MULTI_TEXT_MAX})
      </Label>
      {values.map((value, index) => (
        <div key={index} className="flex items-start gap-2">
          {multiline ? (
            <textarea
              rows={2}
              maxLength={maxLength}
              value={value}
              aria-label={`${label} ${index + 1}`}
              onChange={(event) => set(index, event.target.value)}
              className={TEXTAREA_CLASS}
            />
          ) : (
            <Input
              maxLength={maxLength}
              value={value}
              aria-label={`${label} ${index + 1}`}
              onChange={(event) => set(index, event.target.value)}
            />
          )}
          {values.length > 1 ? (
            <button
              type="button"
              onClick={() => onChange(values.filter((_, i) => i !== index))}
              className="mt-2 text-muted-foreground hover:text-destructive"
              aria-label={`Remover ${label.toLowerCase()} ${index + 1}`}
            >
              <Trash2 className="size-3.5" />
            </button>
          ) : null}
        </div>
      ))}
      {values.length < MULTI_TEXT_MAX ? (
        <Button type="button" variant="ghost" onClick={() => onChange([...values, ""])}>
          <Plus className="size-4" /> Adicionar opção
        </Button>
      ) : null}
    </div>
  );
}

/** Mídias, textos e títulos do criativo dinâmico / mídia flexível. */
function MultiFields({ item, update }: { item: CreativeDraft; update: (patch: Partial<CreativeDraft>) => void }) {
  const images = item.files.filter((f) => !isVideoFile(f)).length;
  const videos = item.files.length - images;
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        {item.format === "dynamic"
          ? "A Meta combina as mídias, textos e títulos e mostra a melhor combinação para cada pessoa. Vira um conjunto próprio com 1 anúncio (regra da Meta)."
          : "Várias mídias num anúncio só: a Meta escolhe qual mostrar para cada pessoa e posicionamento. Só no objetivo Vendas."}
      </p>
      <div className="space-y-2">
        <Label htmlFor={`c-media-${item.key}`}>
          Imagens e vídeos ({images} de {MULTI_MEDIA_MAX} imagens · {videos} de {MULTI_MEDIA_MAX} vídeos)
        </Label>
        <Input
          id={`c-media-${item.key}`}
          type="file"
          multiple
          accept={MEDIA_ACCEPT}
          onChange={(event) => {
            const picked = Array.from(event.target.files ?? []);
            update({ files: [...item.files, ...picked] });
            event.target.value = "";
          }}
        />
        {item.files.length ? (
          <ul className="space-y-1">
            {item.files.map((file, index) => (
              <li key={`${file.name}-${index}`} className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="truncate">
                  {isVideoFile(file) ? "Vídeo: " : "Imagem: "}
                  {file.name} · {formatSize(file.size)}
                </span>
                <button
                  type="button"
                  onClick={() => update({ files: item.files.filter((_, i) => i !== index) })}
                  className="hover:text-destructive"
                >
                  Remover
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <TextList
        label="Texto principal"
        values={item.texts}
        multiline
        maxLength={1024}
        onChange={(texts) => update({ texts })}
      />
      <TextList
        label="Título"
        values={item.headlines}
        multiline={false}
        maxLength={255}
        onChange={(headlines) => update({ headlines })}
      />
    </div>
  );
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
  // Lead: no site (pixel + link) ou em formulário instantâneo da Meta.
  const [leadLocation, setLeadLocation] = useState<LeadLocation>("website");
  const [leadFormId, setLeadFormId] = useState("");
  const usesForm = goal === "leads" && leadLocation === "instant_form";
  const selectedPage = pages.find((p) => p.id === pageId) ?? null;
  const usesMessages = goal === "whatsapp" || (goal === "sales" && conversionLocation === "messages");
  // Destino automático = todos os apps disponíveis (Instagram só se a página tiver IG).
  const dests: MessageDestination[] = autoDest
    ? (["whatsapp", "messenger", "instagram"] as MessageDestination[]).filter(
        (d) => d !== "instagram" || Boolean(selectedPage?.instagram),
      )
    : manualDests;
  const setDests = setManualDests;
  const needsPixel = (goal === "sales" && conversionLocation === "website") || (goal === "leads" && !usesForm);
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
    if (usesForm && !leadFormId) {
      setUploadError("Escolha ou crie o formulário instantâneo.");
      return;
    }

    for (const [index, c] of creatives.entries()) {
      if (usesForm && (c.format === "post" || isMulti(c.format))) {
        setUploadError(`Criativo ${index + 1}: com formulário instantâneo, use imagem, vídeo ou carrossel.`);
        return;
      }
      if (c.format === "post" && (!c.post || c.post.pageId !== pageId)) {
        setUploadError(`Criativo ${index + 1}: escolha o post${c.post ? " de novo (a página mudou)" : ""}.`);
        return;
      }
      if (c.format === "single" && !c.file) {
        setUploadError(`Criativo ${index + 1}: escolha a imagem ou o vídeo.`);
        return;
      }
      if (c.format === "single" && c.file) {
        const problem = mediaProblem(c.file);
        if (problem) {
          setUploadError(`Criativo ${index + 1}: ${problem}`);
          return;
        }
      }
      if (isMulti(c.format)) {
        const name = c.format === "dynamic" ? "criativo dinâmico" : "mídia flexível";
        if (usesMessages) {
          setUploadError(`Criativo ${index + 1}: ${name} só funciona com destino no site.`);
          return;
        }
        if (c.format === "flexible" && goal !== "sales") {
          setUploadError(`Criativo ${index + 1}: a Meta só aceita mídia flexível no objetivo Vendas.`);
          return;
        }
        if (c.files.length === 0) {
          setUploadError(`Criativo ${index + 1}: escolha ao menos uma imagem ou vídeo.`);
          return;
        }
        const videos = c.files.filter(isVideoFile).length;
        if (videos > MULTI_MEDIA_MAX || c.files.length - videos > MULTI_MEDIA_MAX) {
          setUploadError(`Criativo ${index + 1}: no máximo ${MULTI_MEDIA_MAX} imagens e ${MULTI_MEDIA_MAX} vídeos.`);
          return;
        }
        for (const file of c.files) {
          const problem = mediaProblem(file);
          if (problem) {
            setUploadError(`Criativo ${index + 1} (${file.name}): ${problem}`);
            return;
          }
        }
        if (!c.texts.some((t) => t.trim()) || !c.headlines.some((t) => t.trim())) {
          setUploadError(`Criativo ${index + 1}: escreva ao menos um texto principal e um título.`);
          return;
        }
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
      (n, c) =>
        n + (c.format === "carousel" ? c.cards.length : c.format === "post" ? 0 : isMulti(c.format) ? c.files.length : 1),
      0,
    );
    let sent = 0;
    const uploadOne = async (file: File, silent = false): Promise<string | { error: string }> => {
      if (!silent) {
        sent += 1;
        setProgress(`Enviando mídia ${sent} de ${totalImages}…`);
      }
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
        cta: usesForm && !LEAD_FORM_CTA_IDS.includes(item.cta) ? "SIGN_UP" : item.cta,
        adName: item.adName,
      };

      if (isMulti(item.format)) {
        const media: { imageHash: string; videoId: string | null }[] = [];
        for (const file of item.files) {
          if (!isVideoFile(file)) {
            const hash = await uploadOne(file);
            if (typeof hash !== "string") {
              setProgress(null);
              setUploadError(`Criativo ${index + 1} (${file.name}): ${hash.error}`);
              return;
            }
            media.push({ imageHash: hash, videoId: null });
            continue;
          }
          sent += 1;
          const label = `Enviando mídia ${sent} de ${totalImages} (vídeo)`;
          setProgress(`${label}: preparando a capa…`);
          const thumb = await videoThumbnail(file);
          if (!thumb) {
            setProgress(null);
            setUploadError(`Criativo ${index + 1} (${file.name}): não consegui ler o vídeo neste navegador. Tente MP4 (H.264).`);
            return;
          }
          const hash = await uploadOne(thumb, true);
          if (typeof hash !== "string") {
            setProgress(null);
            setUploadError(`Criativo ${index + 1} (capa de ${file.name}): ${hash.error}`);
            return;
          }
          const video = await uploadVideo(accountId, file, file.name, (pct) => setProgress(`${label}: ${pct}%`));
          if ("error" in video) {
            setProgress(null);
            setUploadError(`Criativo ${index + 1} (${file.name}): ${video.error}`);
            return;
          }
          media.push({ imageHash: hash, videoId: video.videoId });
        }
        const texts = item.texts.map((t) => t.trim()).filter(Boolean);
        const headlines = item.headlines.map((t) => t.trim()).filter(Boolean);
        payload.push({
          ...base,
          primaryText: texts[0] ?? "",
          headline: headlines[0] ?? "",
          imageHash: "",
          cards: [],
          media,
          texts,
          headlines,
        });
      } else if (item.format === "post") {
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
      } else if (isVideoFile(item.file as File)) {
        // Vídeo: capa (um quadro do próprio vídeo) + envio em partes para a Meta.
        const file = item.file as File;
        sent += 1;
        const label = `Enviando vídeo ${sent} de ${totalImages}`;
        setProgress(`${label}: preparando a capa…`);
        const thumb = await videoThumbnail(file);
        if (!thumb) {
          setProgress(null);
          setUploadError(`Criativo ${index + 1}: não consegui ler o vídeo neste navegador. Tente MP4 (H.264).`);
          return;
        }
        const hash = await uploadOne(thumb, true);
        if (typeof hash !== "string") {
          setProgress(null);
          setUploadError(`Criativo ${index + 1} (capa do vídeo): ${hash.error}`);
          return;
        }
        const video = await uploadVideo(accountId, file, item.adName || file.name, (pct) =>
          setProgress(`${label}: ${pct}%`),
        );
        if ("error" in video) {
          setProgress(null);
          setUploadError(`Criativo ${index + 1}: ${video.error}`);
          return;
        }
        payload.push({ ...base, imageHash: hash, videoId: video.videoId, cards: [] });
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

        {goal === "leads" ? (
          <div className="space-y-2">
            <Label htmlFor="c-lead-location">Local da conversão</Label>
            <select
              id="c-lead-location"
              name="leadLocation"
              className={SELECT_CLASS}
              value={leadLocation}
              onChange={(event) => setLeadLocation(event.target.value as LeadLocation)}
            >
              <option value="website">Site</option>
              <option value="instant_form">Formulários instantâneos</option>
            </select>
            <p className="text-xs text-muted-foreground">
              {usesForm
                ? "O lead preenche um formulário da Meta sem sair do Facebook/Instagram."
                : "O lead se cadastra na sua página; o pixel conta o evento Lead."}
            </p>
          </div>
        ) : null}

        {usesForm ? (
          <LeadFormSection accountId={accountId} pageId={pageId} formId={leadFormId} onFormId={setLeadFormId} />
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
        ) : usesForm ? null : (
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
            <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
              {(
                [
                  { id: "single", label: "Imagem ou vídeo" },
                  { id: "carousel", label: "Carrossel" },
                  { id: "post", label: "Usar post existente" },
                  { id: "dynamic", label: "Criativo dinâmico" },
                  { id: "flexible", label: "Mídia flexível" },
                ] as const
              ).map((f) => {
                // Dinâmico e flexível: só com destino no site; flexível só em Vendas (regra da Meta).
                // Formulário instantâneo: só imagem, vídeo ou carrossel.
                const blocked =
                  (usesForm && (f.id === "post" || f.id === "dynamic" || f.id === "flexible")) ||
                  ((f.id === "dynamic" || f.id === "flexible") &&
                    (usesMessages || (f.id === "flexible" && goal !== "sales")));
                return (
                  <label
                    key={f.id}
                    className={`flex items-center gap-2 ${blocked ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}
                    title={
                      blocked
                        ? usesForm
                          ? "Com formulário instantâneo, use imagem, vídeo ou carrossel"
                          : f.id === "flexible" && goal !== "sales"
                          ? "Só no objetivo Vendas, com destino no site"
                          : "Só com destino no site"
                        : undefined
                    }
                  >
                    <input
                      type="radio"
                      checked={item.format === f.id}
                      disabled={blocked}
                      onChange={() => update(item.key, { format: f.id })}
                      className="size-4 accent-[hsl(var(--primary))]"
                    />
                    {f.label}
                  </label>
                );
              })}
            </div>

            {item.format === "post" ? (
              <PostPicker
                accountId={accountId}
                pages={pages}
                pageId={pageId}
                onPageChange={setPageId}
                value={item.post}
                onChange={(post) => update(item.key, { post })}
              />
            ) : isMulti(item.format) ? (
              <MultiFields item={item} update={(patch) => update(item.key, patch)} />
            ) : item.format === "single" ? (
              <div className="space-y-2">
                <Label htmlFor={`c-image-${item.key}`}>
                  Imagem (JPG ou PNG, até 4 MB) ou vídeo (MP4 ou MOV, até 1 GB)
                </Label>
                <Input
                  id={`c-image-${item.key}`}
                  type="file"
                  accept={MEDIA_ACCEPT}
                  onChange={(event) => update(item.key, { file: event.target.files?.[0] ?? null })}
                />
                {item.file ? (
                  <p className="text-xs text-muted-foreground">
                    {isVideoFile(item.file) ? "Vídeo: " : ""}
                    {item.file.name} · {formatSize(item.file.size)}
                  </p>
                ) : null}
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
            {isMulti(item.format) ? null : item.format !== "post" ? (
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
                    value={usesForm && !LEAD_FORM_CTA_IDS.includes(item.cta) ? "SIGN_UP" : item.cta}
                    onChange={(event) => update(item.key, { cta: event.target.value })}
                  >
                    {(usesForm ? LEAD_FORM_CTA_OPTIONS : CTA_OPTIONS).map((c) => (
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
            Adicionar várias imagens ou vídeos de uma vez
            <input
              type="file"
              accept={MEDIA_ACCEPT}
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
