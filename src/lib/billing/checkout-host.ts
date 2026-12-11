/**
 * Domínio próprio do checkout (env CHECKOUT_HOST, ex.: checkout.suaempresa.com).
 * Mesmo Worker do painel, mas nesse domínio só existem as páginas de assinatura.
 * Sem a env, o checkout continua só em /assinar no domínio do painel.
 */
export function checkoutHost(): string | null {
  return process.env.CHECKOUT_HOST?.trim().toLowerCase() || null;
}

/** Endereço público da lista de planos (sem slug) ou de um plano. */
export function checkoutUrl(slug?: string): string {
  const host = checkoutHost();
  if (host) return `https://${host}/${slug ?? ""}`;
  return slug ? `/assinar/${slug}` : "/assinar";
}

export type CheckoutRoute =
  | { type: "next" }
  | { type: "rewrite"; pathname: string }
  | { type: "redirect"; pathname: string }
  | { type: "notFound" };

/** O que o domínio do checkout faz com cada caminho. Painel e APIs não abrem aqui. */
export function routeCheckout(pathname: string): CheckoutRoute {
  if (pathname === "/") return { type: "rewrite", pathname: "/assinar" };
  if (pathname === "/api" || pathname.startsWith("/api/")) return { type: "notFound" };
  if (pathname === "/privacidade" || pathname === "/assinar" || /^\/assinar\/[^/]+$/.test(pathname)) {
    return { type: "next" };
  }
  // /<slug do plano>; slug que não existe cai no 404 da própria página.
  if (/^\/[a-z0-9-]+$/.test(pathname)) return { type: "rewrite", pathname: `/assinar${pathname}` };
  return { type: "redirect", pathname: "/" };
}
