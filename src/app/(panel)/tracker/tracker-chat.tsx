"use client";

import { Bot, Loader2, RotateCcw, Send } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Turn = { role: "user" | "assistant"; content: string };

const SUGGESTIONS = [
  "Como foram as vendas e o ROAS nos últimos 7 dias?",
  "Qual campanha teve o melhor custo por venda este mês?",
  "Quais anúncios gastaram e não venderam nada nos últimos 3 dias?",
  "De quais estados vieram mais vendas este mês?",
];

/* ------------------------------------------------ Markdown simples, sem HTML */

function inline(text: string): ReactNode[] {
  // **negrito** e `código`; todo o resto é texto puro (sem innerHTML).
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((p, i) =>
    p.startsWith("**") && p.endsWith("**") && p.length > 4 ? (
      <strong key={i} className="text-foreground">
        {p.slice(2, -2)}
      </strong>
    ) : p.startsWith("`") && p.endsWith("`") && p.length > 2 ? (
      <code key={i} className="rounded bg-muted px-1 font-mono text-xs">
        {p.slice(1, -1)}
      </code>
    ) : (
      <Fragment key={i}>{p}</Fragment>
    ),
  );
}

function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r/g, "").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
        if (!/^\s*\|[\s:|-]+\|\s*$/.test(lines[i])) {
          rows.push(lines[i].trim().slice(1, -1).split("|").map((c) => c.trim()));
        }
        i++;
      }
      const [head, ...body] = rows;
      blocks.push(
        <div key={blocks.length} className="my-2 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                {head?.map((c, k) => (
                  <th key={k} className="px-2 py-1 font-medium">
                    {inline(c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {body.map((r, k) => (
                <tr key={k} className="border-b border-border/50">
                  {r.map((c, j) => (
                    <td key={j} className="px-2 py-1 tabular-nums">
                      {inline(c)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const items: string[] = [];
      const ordered = /^\s*\d+\./.test(line);
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*([-*]|\d+\.)\s+/, ""));
        i++;
      }
      const List = ordered ? "ol" : "ul";
      blocks.push(
        <List key={blocks.length} className={cn("my-1 space-y-0.5 pl-5", ordered ? "list-decimal" : "list-disc")}>
          {items.map((it, k) => (
            <li key={k}>{inline(it)}</li>
          ))}
        </List>,
      );
      continue;
    }
    const heading = /^#{1,4}\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push(
        <p key={blocks.length} className="mt-2 font-semibold text-foreground">
          {inline(heading[1])}
        </p>,
      );
    } else if (line.trim()) {
      blocks.push(
        <p key={blocks.length} className="my-1">
          {inline(line)}
        </p>,
      );
    }
    i++;
  }
  return <>{blocks}</>;
}

/* ------------------------------------------------------------------ chat */

function Avatar({ src, size = "size-9" }: { src: string | null; size?: string }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element -- data URL do avatar, vindo do banco
    <img src={src} alt="Tracker" className={cn(size, "shrink-0 rounded-full object-cover ring-1 ring-[hsl(var(--primary)/0.4)]")} />
  ) : (
    <span className={cn(size, "flex shrink-0 items-center justify-center rounded-full bg-[hsl(var(--primary)/0.12)] text-[hsl(var(--primary))]")}>
      <Bot className="size-1/2" />
    </span>
  );
}

export function TrackerChat({ areaId, areaName, avatar }: { areaId: string; areaName: string; avatar: string | null }) {
  const storageKey = `tracker-chat:${areaId}`;
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  // A conversa fica só neste navegador (aba), por área.
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- restaura a conversa guardada na aba
      if (saved) setTurns(JSON.parse(saved) as Turn[]);
    } catch {
      // sem sessionStorage: começa vazio
    }
  }, [storageKey]);

  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(turns.slice(-30)));
    } catch {
      // cheio/indisponível: segue sem guardar
    }
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns, storageKey]);

  async function ask(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    const next = [...turns, { role: "user" as const, content: q.slice(0, 4000) }];
    setTurns(next);
    setText("");
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/tracker/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ messages: next.slice(-20) }),
      });
      const data = (await res.json().catch(() => ({}))) as { reply?: string; error?: string };
      if (!res.ok || !data.reply) throw new Error(data.error ?? "Não consegui responder agora.");
      setTurns((t) => [...t, { role: "assistant", content: data.reply! }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não consegui responder agora.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-[calc(100vh-14rem)] min-h-[28rem] flex-col">
      <div className="flex-1 space-y-4 overflow-y-auto pr-1">
        {turns.length === 0 ? (
          <div className="flex flex-col items-center gap-4 py-10 text-center">
            <Avatar src={avatar} size="size-20" />
            <div>
              <p className="display-title text-xl">Tracker</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Pergunte sobre vendas, campanhas, leads, visitas e webinários de <strong>{areaName}</strong>.
              </p>
            </div>
            <div className="flex max-w-2xl flex-wrap justify-center gap-2">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => ask(s)}
                  className="rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:border-[hsl(var(--primary)/0.4)] hover:text-foreground"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          turns.map((t, i) =>
            t.role === "user" ? (
              <div key={i} className="flex justify-end">
                <p className="max-w-[80%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-[hsl(var(--primary)/0.12)] px-4 py-2 text-sm">
                  {t.content}
                </p>
              </div>
            ) : (
              <div key={i} className="flex items-start gap-3">
                <Avatar src={avatar} />
                <div className="max-w-[85%] rounded-2xl rounded-tl-sm border border-border px-4 py-2 text-sm text-muted-foreground">
                  <Markdown text={t.content} />
                </div>
              </div>
            ),
          )
        )}
        {busy ? (
          <div className="flex items-center gap-3 text-sm text-muted-foreground">
            <Avatar src={avatar} />
            <Loader2 className="size-4 animate-spin" /> Consultando os dados…
          </div>
        ) : null}
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        <div ref={endRef} />
      </div>

      <form
        className="mt-4 flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(text);
        }}
      >
        {turns.length > 0 ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            title="Nova conversa"
            onClick={() => {
              setTurns([]);
              setError(null);
            }}
          >
            <RotateCcw className="size-4" />
          </Button>
        ) : null}
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void ask(text);
            }
          }}
          rows={2}
          maxLength={4000}
          placeholder="Pergunte ao Tracker… (Enter envia, Shift+Enter quebra a linha)"
          className="min-h-[2.75rem] flex-1 resize-none rounded-xl border border-border bg-[hsl(var(--foreground)/0.02)] px-3.5 py-2.5 text-sm focus-visible:border-[hsl(var(--primary)/0.4)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
        />
        <Button type="submit" variant="primary" disabled={busy || !text.trim()}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
          Enviar
        </Button>
      </form>
    </div>
  );
}
