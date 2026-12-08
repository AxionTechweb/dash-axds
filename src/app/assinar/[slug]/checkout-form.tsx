"use client";

import { useActionState, useEffect } from "react";

import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

import { startCheckout, type CheckoutState } from "./actions";

export function CheckoutForm({ slug }: { slug: string }) {
  const [state, formAction, pending] = useActionState<CheckoutState, FormData>(startCheckout, {});

  // Deu certo: segue para a tela de pagamento do Asaas.
  useEffect(() => {
    if (state.url) window.location.href = state.url;
  }, [state.url]);

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="slug" value={slug} />
      <div>
        <Label htmlFor="nome">Nome completo</Label>
        <Input id="nome" name="nome" required autoComplete="name" />
      </div>
      <div>
        <Label htmlFor="empresa">Empresa (opcional)</Label>
        <Input id="empresa" name="empresa" autoComplete="organization" />
      </div>
      <div>
        <Label htmlFor="email">E-mail (vira o seu login)</Label>
        <Input id="email" name="email" type="email" required autoComplete="email" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="cpfCnpj">CPF ou CNPJ</Label>
          <Input id="cpfCnpj" name="cpfCnpj" required inputMode="numeric" />
        </div>
        <div>
          <Label htmlFor="telefone">WhatsApp</Label>
          <Input id="telefone" name="telefone" required inputMode="tel" autoComplete="tel" placeholder="(11) 99999-9999" />
        </div>
      </div>
      <fieldset className="space-y-2">
        <legend className="micro-label mb-2">Forma de pagamento</legend>
        <label className="flex cursor-pointer items-start gap-2 text-sm">
          <input type="radio" name="forma" value="cartao" defaultChecked className="mt-1" />
          <span>
            Cartão de crédito
            <span className="block text-xs text-muted-foreground">Cobra sozinho todo mês.</span>
          </span>
        </label>
        <label className="flex cursor-pointer items-start gap-2 text-sm">
          <input type="radio" name="forma" value="pix_boleto" className="mt-1" />
          <span>
            Pix ou boleto
            <span className="block text-xs text-muted-foreground">Você recebe a fatura por e-mail todo mês.</span>
          </span>
        </label>
      </fieldset>
      <label className="flex cursor-pointer items-start gap-2 text-xs text-muted-foreground">
        <input type="checkbox" name="aceite" required className="mt-0.5" />
        <span>
          Concordo com a cobrança mensal recorrente e com a{" "}
          <a href="/privacidade" target="_blank" className="underline hover:text-foreground">
            Política de Privacidade
          </a>
          . Posso cancelar quando quiser.
        </span>
      </label>

      {state.error ? <p className="text-xs text-destructive">{state.error}</p> : null}

      <Button type="submit" variant="primary" className="w-full" disabled={pending || Boolean(state.url)}>
        {state.url ? "Abrindo o pagamento..." : pending ? "Gerando..." : "Ir para o pagamento"}
      </Button>
      <p className="text-center text-[0.7rem] text-muted-foreground">
        Depois do pagamento você recebe por e-mail o link para criar sua senha.
      </p>
    </form>
  );
}
