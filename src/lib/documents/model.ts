/**
 * Contratos e NFs (puro, sem servidor): tipos, validação dos campos e do arquivo.
 * O arquivo vai para o R2 (bucket privado); o banco guarda só os metadados.
 */
import { z } from "zod";

export const DOC_KINDS = ["contrato", "nota_fiscal", "outro"] as const;
export type DocKind = (typeof DOC_KINDS)[number];

export const DOC_KIND_LABEL: Record<DocKind, string> = {
  contrato: "Contrato",
  nota_fiscal: "Nota fiscal",
  outro: "Outro",
};

/** Tamanho máximo de um arquivo. */
export const MAX_DOC_BYTES = 20 * 1024 * 1024;

/** Formatos aceitos: o tipo vem dos primeiros bytes do arquivo, não do nome. */
export const DOC_TYPES = {
  pdf: { mime: "application/pdf", ext: "pdf", label: "PDF" },
  xml: { mime: "application/xml", ext: "xml", label: "XML" },
  png: { mime: "image/png", ext: "png", label: "PNG" },
  jpg: { mime: "image/jpeg", ext: "jpg", label: "JPG" },
} as const;
export type DocType = keyof typeof DOC_TYPES;

export const ACCEPT_ATTR = ".pdf,.xml,.png,.jpg,.jpeg,application/pdf,text/xml,application/xml,image/png,image/jpeg";

/** Descobre o formato pelos primeiros bytes. XML (NF-e) começa com "<" (após BOM/espaços). */
export function sniffDocType(head: Uint8Array): DocType | null {
  const b = head;
  if (b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) return "pdf"; // %PDF-
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  let i = 0;
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) i = 3; // BOM UTF-8
  while (i < b.length && (b[i] === 0x20 || b[i] === 0x09 || b[i] === 0x0a || b[i] === 0x0d)) i++;
  if (b[i] === 0x3c) {
    const text = new TextDecoder().decode(b.slice(i, Math.min(b.length, i + 400))).toLowerCase();
    // Só XML de verdade: <?xml ou uma tag de NF; nunca HTML.
    if (text.includes("<html") || text.includes("<script") || text.includes("<!doctype html")) return null;
    if (text.startsWith("<?xml") || /^<(nfeproc|nfe|cteproc|nfse|compnfse)\b/.test(text)) return "xml";
  }
  return null;
}

/** Nome de arquivo seguro para o cabeçalho de download (sem caminho, aspas ou controle). */
export function safeFileName(name: string, type: DocType): string {
  const base = (name.split(/[\\/]/).pop() ?? "")
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f"\\]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  const ext = DOC_TYPES[type].ext;
  const stem = base.replace(/\.[A-Za-z0-9]{1,5}$/, "") || "documento";
  return `${stem}.${ext}`;
}

const optText = (max: number, msg: string) =>
  z
    .string()
    .trim()
    .max(max, msg)
    .transform((v) => (v === "" ? null : v))
    .nullable();

/** Campos do formulário (o arquivo é validado à parte). */
export const DocFieldsSchema = z.object({
  kind: z.enum(DOC_KINDS, { message: "Escolha o tipo do documento." }),
  title: z.string().trim().min(1, "Dê um nome ao documento.").max(120, "Nome muito longo (até 120)."),
  number: optText(40, "Número muito longo (até 40)."),
  doc_date: z
    .string()
    .trim()
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .refine((v) => v === null || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`))), "Data inválida."),
  amount: z
    .string()
    .trim()
    .transform((v, ctx) => {
      if (v === "") return null;
      // Aceita "1.234,56", "1234,56" e "1234.56".
      const n = Number(/,\d{1,2}$/.test(v) ? v.replace(/\./g, "").replace(",", ".") : v.replace(/,/g, ""));
      if (!Number.isFinite(n) || n < 0 || n > 1e10) {
        ctx.addIssue({ code: "custom", message: "Valor inválido." });
        return z.NEVER;
      }
      return Math.round(n * 100) / 100;
    })
    .nullable(),
  notes: optText(500, "Observação muito longa (até 500)."),
});
export type DocFields = z.infer<typeof DocFieldsSchema>;

export type AreaDocument = {
  id: string;
  area_id: string;
  kind: DocKind;
  title: string;
  number: string | null;
  doc_date: string | null;
  amount: number | null;
  notes: string | null;
  file_name: string;
  content_type: string;
  size_bytes: number;
  uploaded_by: string | null;
  created_at: string;
};

export function formatBytesShort(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
}
