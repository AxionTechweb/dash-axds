import { Download, FileText } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { Card, SectionHeading } from "@/components/ui/card";
import { getAccess } from "@/lib/access";
import { getActiveArea } from "@/lib/areas";
import { listDocuments } from "@/lib/documents";
import { DOC_KIND_LABEL, DOC_KINDS, formatBytesShort, type DocKind } from "@/lib/documents/model";
import { formatCurrency, formatNumber } from "@/lib/format";
import { DEFAULT_SETTINGS, getSettings } from "@/lib/settings";
import { cn } from "@/lib/utils";

import { DeleteDocButton } from "./delete-button";
import { UploadForm } from "./upload-form";

export const metadata: Metadata = { title: "Contratos e NFs" };
export const dynamic = "force-dynamic";

const TABS: { id: DocKind | "todos"; label: string }[] = [
  { id: "todos", label: "Todos" },
  { id: "contrato", label: "Contratos" },
  { id: "nota_fiscal", label: "Notas fiscais" },
  { id: "outro", label: "Outros" },
];

function fmtDate(ymd: string | null): string {
  if (!ymd) return "—";
  const [y, m, d] = ymd.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

export default async function ContratosPage({ searchParams }: { searchParams: Promise<{ tipo?: string }> }) {
  // Só a equipe admin (o item do menu também é adminOnly).
  if ((await getAccess())?.isAdmin !== true) redirect("/dashboard");

  const area = await getActiveArea();
  if (!area) {
    return (
      <Card className="p-6">
        <p className="text-sm text-muted-foreground">Crie uma área para guardar contratos e notas fiscais.</p>
      </Card>
    );
  }

  const { tipo } = await searchParams;
  const kind = (DOC_KINDS as readonly string[]).includes(tipo ?? "") ? (tipo as DocKind) : undefined;

  const [all, settings] = await Promise.all([listDocuments(area.id), getSettings(area.id)]);
  const currency = settings?.currency ?? DEFAULT_SETTINGS.currency;
  const docs = kind ? all.filter((d) => d.kind === kind) : all;
  const count = (k: DocKind) => all.filter((d) => d.kind === k).length;
  const nfTotal = all.filter((d) => d.kind === "nota_fiscal").reduce((s, d) => s + (d.amount ?? 0), 0);

  return (
    <div className="space-y-4">
      <SectionHeading
        title="Contratos e NFs"
        description={`Contratos e notas fiscais da área ${area.nome}. Só a equipe admin vê, envia e baixa; os arquivos ficam num armazenamento privado, sem link público.`}
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Card className="p-4">
          <p className="micro-label">Contratos</p>
          <p className="stat-value mt-2 text-3xl">{formatNumber(count("contrato"))}</p>
        </Card>
        <Card className="p-4">
          <p className="micro-label">Notas fiscais</p>
          <p className="stat-value mt-2 text-3xl">{formatNumber(count("nota_fiscal"))}</p>
        </Card>
        <Card className="p-4">
          <p className="micro-label">Valor das notas fiscais</p>
          <p className="stat-value sensitive mt-2 text-3xl">{formatCurrency(nfTotal, currency)}</p>
        </Card>
      </div>

      <Card>
        <div className="border-b border-border px-4 py-3">
          <span className="micro-label">Enviar documento</span>
        </div>
        <UploadForm defaultKind={kind ?? "contrato"} />
      </Card>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div className="flex flex-wrap gap-1">
            {TABS.map((t) => {
              const active = (kind ?? "todos") === t.id;
              return (
                <Link
                  key={t.id}
                  href={t.id === "todos" ? "/contratos" : `/contratos?tipo=${t.id}`}
                  className={cn(
                    "rounded-full px-3 py-1 text-xs transition-colors",
                    active
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-[hsl(var(--foreground)/0.06)] hover:text-foreground",
                  )}
                >
                  {t.label}
                </Link>
              );
            })}
          </div>
          <span className="text-xs text-muted-foreground">
            {formatNumber(docs.length)} {docs.length === 1 ? "documento" : "documentos"}
          </span>
        </div>

        {docs.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">Nenhum documento aqui ainda.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left">
                  <th className="micro-label px-4 py-2.5 font-normal">Documento</th>
                  <th className="micro-label px-4 py-2.5 font-normal">Tipo</th>
                  <th className="micro-label px-4 py-2.5 font-normal">Número</th>
                  <th className="micro-label px-4 py-2.5 font-normal">Data</th>
                  <th className="micro-label px-4 py-2.5 text-right font-normal">Valor</th>
                  <th className="micro-label px-4 py-2.5 font-normal">Enviado</th>
                  <th className="px-4 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {docs.map((d) => (
                  <tr key={d.id} className="border-b border-border/60 last:border-0">
                    <td className="px-4 py-3">
                      <div className="flex items-start gap-2.5">
                        <FileText className="mt-0.5 size-4 shrink-0 text-primary" />
                        <div className="min-w-0">
                          <p className="truncate font-medium text-foreground">{d.title}</p>
                          <p className="truncate text-[0.7rem] text-muted-foreground">
                            {d.file_name} · {formatBytesShort(d.size_bytes)}
                            {d.notes ? ` · ${d.notes}` : ""}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{DOC_KIND_LABEL[d.kind]}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{d.number ?? "—"}</td>
                    <td className="whitespace-nowrap px-4 py-3 tabular text-muted-foreground">{fmtDate(d.doc_date)}</td>
                    <td className="sensitive whitespace-nowrap px-4 py-3 text-right tabular">
                      {d.amount === null ? "—" : formatCurrency(d.amount, currency)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-[0.7rem] text-muted-foreground">
                      {fmtDate(d.created_at)}
                      {d.uploaded_by ? <span className="block">{d.uploaded_by}</span> : null}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <a
                          href={`/api/documentos/${d.id}`}
                          title="Baixar"
                          aria-label={`Baixar ${d.title}`}
                          className="inline-flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-[hsl(var(--primary)/0.1)] hover:text-primary"
                        >
                          <Download className="size-3.5" />
                        </a>
                        <DeleteDocButton id={d.id} title={d.title} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
