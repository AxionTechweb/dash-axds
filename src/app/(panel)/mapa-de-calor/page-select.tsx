"use client";

import { useRouter } from "next/navigation";

/** Escolha da página analisada; troca a URL (mantém período e demais filtros). */
export function PageSelect({ options, value, baseQuery }: { options: { url: string; label: string }[]; value: string; baseQuery: string }) {
  const router = useRouter();
  return (
    <select
      value={value}
      onChange={(e) => {
        const q = new URLSearchParams(baseQuery);
        q.set("url", e.target.value);
        q.delete("ad");
        router.push(`/mapa-de-calor?${q.toString()}`, { scroll: false });
      }}
      className="h-9 w-full max-w-xl rounded-full border border-border bg-transparent px-4 text-sm text-foreground"
    >
      {options.map((o) => (
        <option key={o.url} value={o.url} className="bg-[hsl(var(--background))]">
          {o.label}
        </option>
      ))}
    </select>
  );
}
