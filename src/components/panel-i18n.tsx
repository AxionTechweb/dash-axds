"use client";

import { useEffect } from "react";

import type { Locale } from "@/lib/i18n/dict";
import { createTranslator, type PanelDict } from "@/lib/i18n/panel/translate";

const ATTRS = ["placeholder", "title", "aria-label", "alt"] as const;
// O medidor do Recharts é criado fora do React: nunca é "assumido" e seguraria a página.
const SKIP =
  "script,style,textarea,code,pre,[translate=no],[contenteditable=true],#recharts_measurement_span";

const LOADERS: Record<Exclude<Locale, "pt">, () => Promise<{ default: PanelDict }>> = {
  es: () => import("@/lib/i18n/panel/es.json"),
  en: () => import("@/lib/i18n/panel/en.json"),
};

/**
 * O React já assumiu este elemento? Mexer no texto antes disso faz a hidratação
 * falhar e a tela ser montada de novo. O React marca cada elemento que assume
 * com uma chave `__reactFiber$…`; HTML injetado herda a resposta do pai.
 */
function isHydrated(el: Element | null): boolean {
  for (let e = el; e; e = e.parentElement) {
    if (e === document.head) return true;
    const props = Object.keys(e).find((k) => k.startsWith("__reactProps$"));
    if (props) {
      if (e === el) return true;
      const value = (e as unknown as Record<string, { dangerouslySetInnerHTML?: unknown }>)[props];
      return Boolean(value?.dangerouslySetInnerHTML);
    }
  }
  return false;
}

/** Liga a tradução na página e devolve a função que desliga. `onReady` roda quando o HTML inicial terminou. */
function startTranslating(translate: (text: string) => string, onReady: () => void): () => void {
  // Último texto que escrevemos em cada nó: evita traduzir a própria tradução.
  const written = new WeakMap<Node, string>();
  const writtenAttrs = new WeakMap<Element, Record<string, string>>();

  function textNode(node: Text) {
    const value = node.nodeValue ?? "";
    if (!value.trim() || written.get(node) === value) return;
    const parent = node.parentElement;
    if (!parent || parent.closest(SKIP)) return;
    // <option> sem value envia o próprio texto no formulário: não mexer.
    if (parent instanceof HTMLOptionElement && !parent.hasAttribute("value")) return;
    // `data-i18n` desfaz ambiguidade ("Meta" objetivo × "Meta" empresa).
    const key = parent.getAttribute("data-i18n");
    const next = key ? translate(key) : translate(value);
    if (next === value) return;
    written.set(node, next);
    node.nodeValue = next;
  }

  function attributes(el: Element) {
    for (const name of ATTRS) {
      const value = el.getAttribute(name);
      if (!value) continue;
      const done = writtenAttrs.get(el) ?? {};
      if (done[name] === value) continue;
      const next = translate(value);
      if (next === value) continue;
      done[name] = next;
      writtenAttrs.set(el, done);
      el.setAttribute(name, next);
    }
  }

  // HTML que veio do servidor: espera o React assumir (e mais uma volta).
  const waiting = new Map<Text | Element, boolean>();
  const startedAt = Date.now();
  let timer: number | undefined;
  let ready = false;

  function apply(node: Text | Element) {
    if (node instanceof Text) textNode(node);
    else attributes(node);
  }

  function visit(node: Text | Element, initial = false) {
    // Só entra na fila o que tem algo a traduzir (script, estilo e HTML do Next
    // fora do React nunca seriam "assumidos" e segurariam a página).
    if (node instanceof Text) {
      if (!node.nodeValue?.trim() || node.parentElement?.closest(`${SKIP},noscript,template,nextjs-portal`)) return;
    } else if (!ATTRS.some((name) => node.hasAttribute(name))) return;
    const el = node instanceof Text ? node.parentElement : node;
    if (!initial && !waiting.has(node) && isHydrated(el)) apply(node);
    else if (!waiting.has(node)) waiting.set(node, false);
  }

  function flush() {
    timer = undefined;
    const force = Date.now() - startedAt > 8000;
    for (const [node, seen] of waiting) {
      if (!node.isConnected) waiting.delete(node);
      else if (force || (seen && isHydrated(node instanceof Text ? node.parentElement : node))) {
        waiting.delete(node);
        apply(node);
      } else if (isHydrated(node instanceof Text ? node.parentElement : node)) waiting.set(node, true);
    }
    if (waiting.size > 0) schedule();
    else if (!ready) {
      ready = true;
      onReady();
    }
  }
  function schedule() {
    if (timer === undefined) timer = window.setTimeout(flush, 50);
  }

  function tree(node: Node, initial = false) {
    if (node instanceof Text) visit(node, initial);
    if (!(node instanceof Element)) return;
    visit(node, initial);
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) visit(n as Text | Element, initial);
  }

  const observer = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "childList") r.addedNodes.forEach((n) => tree(n));
      else if (r.target instanceof Text || r.target instanceof Element) visit(r.target);
    }
    if (waiting.size > 0) schedule();
  });
  tree(document.documentElement, true);
  schedule();
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: [...ATTRS],
  });

  const nativeConfirm = window.confirm;
  window.confirm = (message) => nativeConfirm.call(window, translate(String(message ?? "")));

  return () => {
    observer.disconnect();
    window.clearTimeout(timer);
    window.confirm = nativeConfirm;
  };
}

/** Esconde a página até traduzir (no máximo 2,5 s), pra não piscar em português. */
const HOLD = `(function(){var c=document.documentElement.classList;c.add('i18n-hold');setTimeout(function(){c.remove('i18n-hold')},2500)})()`;

/** Traduz o painel logado. Em português não carrega nada. */
export function PanelI18n({ locale }: { locale: Locale }) {
  useEffect(() => {
    if (locale === "pt") return;
    let stop: (() => void) | undefined;
    let cancelled = false;
    const release = () => document.documentElement.classList.remove("i18n-hold");
    LOADERS[locale]()
      .then((mod) => {
        if (!cancelled) stop = startTranslating(createTranslator(mod.default), release);
      })
      .catch((err) => {
        console.error("[i18n]", err);
        release();
      });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [locale]);

  if (locale === "pt") return null;
  return (
    <>
      <style>{".i18n-hold body{visibility:hidden}"}</style>
      <script dangerouslySetInnerHTML={{ __html: HOLD }} />
    </>
  );
}
