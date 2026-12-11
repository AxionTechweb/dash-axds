import { NextResponse, type NextRequest } from "next/server";

import { checkoutHost, routeCheckout } from "@/lib/billing/checkout-host";
import { getSessionFromToken, SESSION_COOKIE } from "@/lib/db/auth";

/**
 * Next.js 16: `middleware` foi renomeado para `proxy` (runtime nodejs, sem edge).
 *
 * Responsabilidades:
 *  1. Conferir a sessão do painel (cookie httpOnly → tabela auth_sessions no D1).
 *  2. Proteger as rotas do painel — sem sessão, redireciona para /login.
 *
 * Rotas públicas: /login, /setup, o fluxo de redefinição de senha
 * (/esqueci-senha, /auth/confirm, /redefinir-senha), as páginas públicas de
 * texto (/docs, /privacidade) e /api/* (os endpoints
 * públicos de captura e webhooks fazem a própria validação: zod + rate
 * limit + CORS/assinatura).
 */

const PUBLIC_PATHS = [
  "/login",
  "/setup",
  "/esqueci-senha",
  "/auth/confirm",
  "/redefinir-senha",
  "/docs",
  "/privacidade",
  "/assinar",
];

function isPublic(pathname: string): boolean {
  if (pathname.startsWith("/api/")) return true;
  return PUBLIC_PATHS.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`),
  );
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Domínio do checkout: só as páginas de assinatura, sem sessão nem painel.
  const host = request.headers.get("host")?.toLowerCase();
  if (host && host === checkoutHost()) {
    const route = routeCheckout(pathname);
    if (route.type === "next") return NextResponse.next({ request });
    if (route.type === "notFound") return new NextResponse("Not found", { status: 404 });
    const url = request.nextUrl.clone();
    url.pathname = route.pathname;
    if (route.type === "rewrite") return NextResponse.rewrite(url, { request });
    url.search = "";
    return NextResponse.redirect(url);
  }

  // Rota pública sem cookie: nem consulta o banco.
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token && isPublic(pathname)) return NextResponse.next({ request });

  const session = token ? await getSessionFromToken(token) : null;
  // Sessão aberta pelo link do e-mail só vale pra definir a senha.
  const user = session?.kind === "session" ? session.user : null;

  if (session?.kind === "recovery" && !isPublic(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/redefinir-senha";
    url.search = "";
    return NextResponse.redirect(url);
  }

  if (!user && !isPublic(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }

  if (user && pathname === "/login") {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    url.search = "";
    return NextResponse.redirect(url);
  }

  const res = NextResponse.next({ request });
  // Cookie de sessão inválido/expirado: limpa pra não consultar o banco à toa.
  if (token && !session) res.cookies.delete(SESSION_COOKIE);
  return res;
}

export const config = {
  matcher: [
    /*
     * Todas as rotas, exceto arquivos estáticos, imagens e o manifest do PWA
     * (precisa ser servido direto — sem sessão, o navegador recebe um
     * redirect pro /login em vez do JSON, e a instalação quebra).
     */
    "/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
