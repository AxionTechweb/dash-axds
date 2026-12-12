"use client";

import { Loader2, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { cn } from "@/lib/utils";

import { createFunnelAction, deleteFunnelAction } from "./actions";

/** Abas dos funis da área + criar (modelo ou em branco) e excluir. */
export function FunnelPicker({
  funnels,
  currentId,
  query,
}: {
  funnels: { id: string; name: string }[];
  currentId: string | null;
  query: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const href = (id: string) => {
    const q = new URLSearchParams(query);
    q.set("f", id);
    return `/funil?${q.toString()}`;
  };

  const create = (starter: boolean) =>
    start(async () => {
      setError(null);
      const r = await createFunnelAction(starter ? "Novo funil" : "Funil em branco", starter);
      if (r.id) router.push(href(r.id));
      else setError(r.error ?? "Não foi possível criar.");
    });

  const remove = () => {
    if (!currentId) return;
    const name = funnels.find((f) => f.id === currentId)?.name ?? "este funil";
    if (!window.confirm(`Excluir "${name}"? O desenho é apagado e não volta.`)) return;
    start(async () => {
      const r = await deleteFunnelAction(currentId);
      if (r.error) setError(r.error);
      else router.push("/funil");
    });
  };

  const btn = "inline-flex h-9 items-center gap-1.5 rounded-full border border-border px-4 text-sm hover:bg-muted/40 disabled:opacity-50";
  return (
    <div className="flex flex-wrap items-center gap-2">
      {funnels.map((f) => (
        <Link
          key={f.id}
          href={href(f.id)}
          className={cn(
            "h-9 max-w-[220px] truncate rounded-full border px-4 text-sm leading-9",
            f.id === currentId ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:text-foreground",
          )}
        >
          {f.name}
        </Link>
      ))}
      <button type="button" disabled={pending} onClick={() => create(true)} className={btn}>
        {pending ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} Novo funil
      </button>
      <button type="button" disabled={pending} onClick={() => create(false)} className={cn(btn, "text-muted-foreground")}>
        Em branco
      </button>
      {currentId ? (
        <button
          type="button"
          disabled={pending}
          onClick={remove}
          className={cn(btn, "ml-auto text-muted-foreground hover:text-destructive")}
        >
          <Trash2 className="size-4" /> Excluir funil
        </button>
      ) : null}
      {error ? <p className="w-full text-xs text-destructive">{error}</p> : null}
    </div>
  );
}
