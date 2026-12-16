"use client";

import { Trash2 } from "lucide-react";
import { useActionState } from "react";

import { removeDocument, type DeleteDocState } from "./actions";

/** Apagar com confirmação (o arquivo sai do armazenamento, sem volta). */
export function DeleteDocButton({ id, title }: { id: string; title: string }) {
  const [state, action, pending] = useActionState<DeleteDocState, FormData>(removeDocument, {});
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!window.confirm(`Apagar "${title}"? O arquivo é removido e não dá para desfazer.`)) e.preventDefault();
      }}
      className="inline-flex items-center gap-2"
    >
      <input type="hidden" name="id" value={id} />
      <button
        type="submit"
        disabled={pending}
        title="Apagar"
        aria-label={`Apagar ${title}`}
        className="inline-flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-[hsl(var(--destructive)/0.1)] hover:text-destructive disabled:opacity-50"
      >
        <Trash2 className="size-3.5" />
      </button>
      {state.error ? <span className="text-[0.7rem] text-destructive">{state.error}</span> : null}
    </form>
  );
}
