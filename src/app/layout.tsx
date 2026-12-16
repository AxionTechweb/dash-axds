import type { Metadata, Viewport } from "next";
import { Bebas_Neue, Cinzel, Manrope } from "next/font/google";

import { HTML_LANG } from "@/lib/i18n/dict";
import { getLocale } from "@/lib/i18n/server";
import { ICON_VERSION } from "@/lib/app-icons";
import { getBranding } from "@/lib/branding";

import "./globals.css";

/**
 * Fonte única do painel — Manrope (texto, títulos, rótulos, tabelas e números).
 * Variável: todos os pesos de 200 a 800 num arquivo só.
 */
const manrope = Manrope({
  variable: "--font-manrope",
  subsets: ["latin"],
  display: "swap",
});

/**
 * Fontes do estilo "art déco" do Branding (display condensada e serifada de
 * rodapé). Só entram em uso com data-style="deco" no <html>.
 */
const bebas = Bebas_Neue({
  variable: "--font-bebas",
  weight: "400",
  subsets: ["latin"],
  display: "swap",
});
const cinzel = Cinzel({
  variable: "--font-cinzel",
  subsets: ["latin"],
  display: "swap",
});

/** Título/ícone vêm do branding da instância (defaults neutros). */
export async function generateMetadata(): Promise<Metadata> {
  const branding = await getBranding();
  return {
    title: {
      default: branding.product_name,
      template: `%s · ${branding.product_name}`,
    },
    description: "Painel de tracking e atribuição de anúncios.",
    // Aba do navegador: favicon do Branding. Tela inicial do iPhone: sempre o
    // PNG quadrado de /public/icons (o favicon pode não ser quadrado).
    icons: {
      icon: branding.favicon_url ?? "/icons/icon-192.png",
      apple: `/icons/apple-touch-icon.png?v=${ICON_VERSION}`,
    },
    // iOS não lê o manifest pra instalar — precisa desses meta tags próprios.
    appleWebApp: {
      capable: true,
      statusBarStyle: "black-translucent",
      title: branding.product_name !== "Dashboard" ? branding.product_name : "Axion",
    },
  };
}

/** Cor da barra de status/moldura do navegador ao instalar — preto absoluto da Axion. */
export const viewport: Viewport = {
  themeColor: "#000000",
  colorScheme: "dark",
};

/**
 * Aplica o tema salvo antes da primeira pintura (evita flash).
 * O padrão é escuro; o toggle grava "light"/"dark" no localStorage.
 */
const themeScript = `
(function(){try{var t=localStorage.getItem('theme');
if(t==='light'||t==='dark'){document.documentElement.setAttribute('data-theme',t);}}catch(e){}})();
`;

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const [branding, locale] = await Promise.all([getBranding(), getLocale()]);

  // Override opcional da cor primária pelo painel (formato HSL "142 76% 58%") e,
  // no estilo art déco, as artes de fundo (URLs já validadas em getBranding).
  const htmlVars: Record<string, string> = {};
  if (branding.primary_color_override) htmlVars["--primary"] = branding.primary_color_override;
  if (branding.style === "deco") {
    if (branding.bg_left_url) htmlVars["--deco-bg-left"] = `url("${branding.bg_left_url}")`;
    if (branding.bg_right_url) htmlVars["--deco-bg-right"] = `url("${branding.bg_right_url}")`;
  }
  const htmlStyle = Object.keys(htmlVars).length
    ? (htmlVars as React.CSSProperties)
    : undefined;

  return (
    <html
      lang={HTML_LANG[locale]}
      data-theme="dark"
      data-style={branding.style ?? undefined}
      style={htmlStyle}
      className={`${manrope.variable} ${bebas.variable} ${cinzel.variable} h-full`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
