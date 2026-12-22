"use client";

import { PanelLeftClose, PanelLeftOpen } from "lucide-react";

/**
 * Guardar / mostrar a sidebar no desktop. O estado fica no cookie
 * `sidebar` (lido pelo layout, então a página já abre do jeito certo) e no
 * atributo `data-sidebar` do contêiner do painel, que o CSS usa para
 * esconder a barra e tirar o recuo do conteúdo.
 */
export const SIDEBAR_COOKIE = "sidebar";

function setHidden(hidden: boolean) {
  document.querySelector("[data-sidebar]")?.setAttribute("data-sidebar", hidden ? "hidden" : "shown");
  document.cookie = `${SIDEBAR_COOKIE}=${hidden ? "hidden" : "shown"}; path=/; max-age=31536000; samesite=lax`;
}

const base =
  "hidden size-9 shrink-0 items-center justify-center rounded-full border border-border bg-[hsl(var(--foreground)/0.04)] text-muted-foreground transition-colors hover:bg-[hsl(var(--foreground)/0.08)] hover:text-foreground";

/** Fica dentro da sidebar: guarda a barra. */
export function HideSidebarButton() {
  return (
    <button
      type="button"
      onClick={() => setHidden(true)}
      aria-label="Guardar menu"
      title="Guardar menu"
      className={`${base} lg:inline-flex`}
    >
      <PanelLeftClose className="size-4" />
    </button>
  );
}

/** Fica no header: só aparece com a barra guardada. */
export function ShowSidebarButton() {
  return (
    <button
      type="button"
      onClick={() => setHidden(false)}
      aria-label="Mostrar menu"
      title="Mostrar menu"
      className={`${base} lg:group-data-[sidebar=hidden]/panel:inline-flex`}
    >
      <PanelLeftOpen className="size-4" />
    </button>
  );
}
