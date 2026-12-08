import Link from "next/link";

import { Brand } from "@/components/brand";
import type { Branding } from "@/lib/branding";

/** Moldura das páginas públicas de assinatura (mesmo visual do login). */
export function CheckoutShell({
  branding,
  children,
  wide = false,
}: {
  branding: Branding;
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden p-6">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 size-[560px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[hsl(var(--primary)/0.07)] blur-[120px]"
      />
      <div className={`relative w-full ${wide ? "max-w-4xl" : "max-w-md"}`}>
        <div className="mb-8 flex flex-col items-center gap-4 text-center">
          <Brand branding={branding} imgClassName="h-9 w-auto" />
          <div className="inline-flex items-center gap-2 rounded-full border border-border bg-[hsl(var(--foreground)/0.04)] px-3 py-1">
            <span className="status-dot" />
            <span className="micro-label">Assinatura</span>
          </div>
        </div>
        {children}
        <div className="hairline-fade mx-auto mt-8 w-2/3" />
        <p className="mt-4 text-center text-xs text-muted-foreground">
          Pagamento processado pelo Asaas ·{" "}
          <Link href="/privacidade" className="hover:text-foreground">
            Política de Privacidade
          </Link>
        </p>
      </div>
    </main>
  );
}
