"use client";

import { useActionState } from "react";

import { saveUsageSettings, type UsageSettingsState } from "./actions";

const field =
  "h-9 w-full rounded-md border border-border bg-[hsl(var(--input)/0.35)] px-3 text-sm";

export function UsageSettingsForm({
  accountId,
  hasToken,
  plan,
}: {
  accountId: string | null;
  hasToken: boolean;
  plan: "free" | "paid";
}) {
  const [state, action, pending] = useActionState<UsageSettingsState, FormData>(saveUsageSettings, {});
  return (
    <form action={action} className="grid gap-3 text-sm md:grid-cols-[1fr_1fr_auto_auto] md:items-end">
      <label className="grid gap-1">
        <span className="micro-label">Account ID</span>
        <input name="account_id" defaultValue={accountId ?? ""} placeholder="32 caracteres" className={field} autoComplete="off" />
      </label>
      <label className="grid gap-1">
        <span className="micro-label">Token de Analytics {hasToken ? "(salvo)" : ""}</span>
        <input
          name="api_token"
          type="password"
          placeholder={hasToken ? "•••••••• (deixe em branco para manter)" : "Account Analytics: Read"}
          className={field}
          autoComplete="off"
        />
      </label>
      <label className="grid gap-1">
        <span className="micro-label">Plano</span>
        <select name="plan" defaultValue={plan} className={field}>
          <option value="free">Workers Free</option>
          <option value="paid">Workers Paid</option>
        </select>
      </label>
      <button
        type="submit"
        disabled={pending}
        className="h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-60"
      >
        {pending ? "Salvando…" : "Salvar"}
      </button>
      {hasToken ? (
        <label className="flex items-center gap-2 text-xs text-muted-foreground md:col-span-4">
          <input type="checkbox" name="remove_token" value="1" /> Remover o token salvo
        </label>
      ) : null}
      {state.ok ? <p className="text-xs text-emerald md:col-span-4">{state.ok}</p> : null}
      {state.error ? <p className="text-xs text-destructive md:col-span-4">{state.error}</p> : null}
    </form>
  );
}
