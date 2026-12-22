import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { Header } from "@/components/panel/header";
import { MobileDock } from "@/components/panel/mobile-dock";
import { NavLoader } from "@/components/panel/nav-loader";
import { Sidebar } from "@/components/panel/sidebar";
import { SIDEBAR_COOKIE } from "@/components/panel/sidebar-toggle";
import { ValuesProvider } from "@/components/panel/values-context";
import { PanelI18n } from "@/components/panel-i18n";
import { getAccess } from "@/lib/access";
import { getActiveArea, getAreas } from "@/lib/areas";
import { displayName, getCurrentUser } from "@/lib/auth";
import { getBranding } from "@/lib/branding";
import { getLocale } from "@/lib/i18n/server";
import { getRevenueTotal } from "@/lib/metrics";
import { DEFAULT_SETTINGS, getSettings } from "@/lib/settings";

/** O painel depende de sessão/cookies — sempre dinâmico. */
export const dynamic = "force-dynamic";

export default async function PanelLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  // A barra de meta é MENSAL — independe do período selecionado no header.
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  // Tudo que depende só da área sai em paralelo (antes eram 3 etapas em fila).
  const [access, branding, areas, activeArea, locale, cookieStore] =
    await Promise.all([
      getAccess(),
      getBranding(),
      getAreas(),
      getActiveArea(),
      getLocale(),
      cookies(),
    ]);
  // Menu guardado pelo botão da sidebar (só desktop).
  const sidebarHidden = cookieStore.get(SIDEBAR_COOKIE)?.value === "hidden";

  const [settings, revenue] = activeArea
    ? await Promise.all([
        getSettings(activeArea.id),
        getRevenueTotal(activeArea.id, monthStart, now),
      ])
    : [null, 0];
  const currency = settings?.currency ?? DEFAULT_SETTINGS.currency;

  // A meta operacional vem das settings da área; cai no valor da própria área.
  const goal = settings?.revenue_goal ?? activeArea?.revenue_goal ?? 0;

  const sidebarProps = {
    branding,
    areas,
    activeArea,
    userEmail: user.email ?? "",
    isAdmin: access?.isAdmin === true,
    locale,
  };

  return (
    <ValuesProvider>
      <PanelI18n locale={locale} />
      <div
        data-sidebar={sidebarHidden ? "hidden" : "shown"}
        className="group/panel"
      >
        <Sidebar {...sidebarProps} />

        <div className="lg:pl-64 lg:group-data-[sidebar=hidden]/panel:pl-0">
          <Header
            {...sidebarProps}
            userName={displayName(user)}
            revenue={revenue}
            goal={goal}
            currency={currency}
          />
          {/* pb extra no celular: espaço para o dock flutuante não cobrir o conteúdo. */}
          <main className="p-4 pb-28 lg:p-6">
            {children}
            {/* Frase do rodapé vem do Branding; sem frase, sem rodapé. */}
            {branding.footer_text ? (
              <footer className="app-footer -mx-4 lg:-mx-6">
                {branding.footer_text}
              </footer>
            ) : null}
          </main>
        </div>
      </div>
      <MobileDock
        userEmail={user.email ?? ""}
        isAdmin={access?.isAdmin === true}
        locale={locale}
      />
      {/* useSearchParams exige Suspense no App Router. */}
      <Suspense fallback={null}>
        <NavLoader />
      </Suspense>
    </ValuesProvider>
  );
}
