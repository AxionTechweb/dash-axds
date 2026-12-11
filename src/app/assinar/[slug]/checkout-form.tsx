"use client";

import { useActionState, useEffect } from "react";

import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

import { startCheckout, type CheckoutState } from "./actions";

export function CheckoutForm({
  slug,
  utmContent = "",
  sck = "",
}: {
  slug: string;
  utmContent?: string;
  sck?: string;
}) {
  const [state, formAction, pending] = useActionState<CheckoutState, FormData>(startCheckout, {});

  // Deu certo: segue para a tela de pagamento do Asaas.
  useEffect(() => {
    if (state.url) window.location.href = state.url;
  }, [state.url]);

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="utm_content" value={utmContent} />
      <input type="hidden" name="sck" value={sck} />
      <div>
        <Label htmlFor="nome">Nome completo</Label>
        <Input id="nome" name="nome" required autoComplete="name" />
      </div>
      <div>
        <Label htmlFor="email">E-mail</Label>
        <Input id="email" name="email" type="email" required autoComplete="email" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="telefone">WhatsApp</Label>
          <Input id="telefone" name="telefone" required inputMode="tel" autoComplete="tel" placeholder="(11) 99999-9999" />
        </div>
        <div>
          <Label htmlFor="cpfCnpj">CPF ou CNPJ</Label>
          <Input id="cpfCnpj" name="cpfCnpj" required inputMode="numeric" />
        </div>
      </div>
      <fieldset className="space-y-2">
        <legend className="micro-label mb-2">Forma de pagamento</legend>
        <label className="flex cursor-pointer items-start gap-2 text-sm">
          <input type="radio" name="forma" value="cartao" defaultChecked className="mt-1" />
          <span>Cartão de crédito</span>
        </label>
        <label className="flex cursor-pointer items-start gap-2 text-sm">
          <input type="radio" name="forma" value="pix" className="mt-1" />
          <span>Pix</span>
        </label>
      </fieldset>
      <label className="flex cursor-pointer items-start gap-2 text-xs text-muted-foreground">
        <input type="checkbox" name="aceite" required className="mt-0.5" />
        <span>
          Concordo com a{" "}
          <a href="/privacidade" target="_blank" className="underline hover:text-foreground">
            Política de Privacidade
          </a>
          .
        </span>
      </label>

      {state.error ? <p className="text-xs text-destructive">{state.error}</p> : null}

      <Button type="submit" variant="primary" className="w-full" disabled={pending || Boolean(state.url)}>
        {state.url ? "Abrindo o pagamento..." : pending ? "Gerando..." : "Ir para o pagamento"}
      </Button>
    </form>
  );
}
