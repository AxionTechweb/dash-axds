"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import type { Branding } from "@/lib/branding";

import { saveBranding, type BrandingState } from "./branding-actions";

export function BrandingForm({ branding }: { branding: Branding }) {
  const [state, formAction, pending] = useActionState<BrandingState, FormData>(
    saveBranding,
    {},
  );

  return (
    <form action={formAction} className="space-y-4 p-4">
      <div>
        <Label htmlFor="product_name">Nome do produto</Label>
        <Input
          id="product_name"
          name="product_name"
          required
          maxLength={60}
          defaultValue={branding.product_name}
        />
        <p className="mt-1 text-[0.7rem] text-muted-foreground">
          Usado no título das páginas, na sidebar e na tela de login.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="logo_dark_url">Logo (tema escuro)</Label>
          <Input
            id="logo_dark_url"
            name="logo_dark_url"
            defaultValue={branding.logo_dark_url ?? ""}
            placeholder="https://... ou /logo-dark.svg"
          />
        </div>
        <div>
          <Label htmlFor="logo_light_url">Logo (tema claro)</Label>
          <Input
            id="logo_light_url"
            name="logo_light_url"
            defaultValue={branding.logo_light_url ?? ""}
            placeholder="https://... ou /logo-light.svg"
          />
        </div>
        <div>
          <Label htmlFor="favicon_url">Favicon</Label>
          <Input
            id="favicon_url"
            name="favicon_url"
            defaultValue={branding.favicon_url ?? ""}
            placeholder="https://... ou /favicon.ico"
          />
        </div>
        <div>
          <Label htmlFor="primary_color_override">
            Cor primária (opcional)
          </Label>
          <Input
            id="primary_color_override"
            name="primary_color_override"
            defaultValue={branding.primary_color_override ?? ""}
            placeholder="142 76% 58%"
          />
          <p className="mt-1 text-[0.7rem] text-muted-foreground">
            HSL sem a função. Vazio mantém o dourado padrão.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="style">Estilo visual</Label>
          <select
            id="style"
            name="style"
            defaultValue={branding.style ?? ""}
            className="h-10 w-full rounded-lg border border-input bg-[hsl(var(--card))] px-3 text-sm"
          >
            <option value="">Padrão</option>
            <option value="deco">Art déco (molduras douradas)</option>
          </select>
          <p className="mt-1 text-[0.7rem] text-muted-foreground">
            Art déco: cards com moldura, títulos em fonte display e as artes de fundo abaixo.
          </p>
        </div>
        <div>
          <Label htmlFor="footer_text">Frase do rodapé (opcional)</Label>
          <Input
            id="footer_text"
            name="footer_text"
            maxLength={200}
            defaultValue={branding.footer_text ?? ""}
            placeholder="Vazio = sem rodapé"
          />
        </div>
        <div>
          <Label htmlFor="bg_left_url">Arte de fundo — junto ao menu</Label>
          <Input
            id="bg_left_url"
            name="bg_left_url"
            defaultValue={branding.bg_left_url ?? ""}
            placeholder="https://... ou /brand/arte-esquerda.webp"
          />
        </div>
        <div>
          <Label htmlFor="bg_right_url">Arte de fundo — alto à direita</Label>
          <Input
            id="bg_right_url"
            name="bg_right_url"
            defaultValue={branding.bg_right_url ?? ""}
            placeholder="https://... ou /brand/arte-direita.webp"
          />
          <p className="mt-1 text-[0.7rem] text-muted-foreground">
            As artes só aparecem no estilo art déco, com as bordas esfumadas no fundo.
          </p>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3">
        <div>
          {state.error ? (
            <p className="text-xs text-destructive">{state.error}</p>
          ) : null}
          {state.ok ? <p className="text-xs text-primary">{state.ok}</p> : null}
        </div>
        <Button type="submit" variant="primary" size="sm" disabled={pending}>
          {pending ? "Salvando..." : "Salvar branding"}
        </Button>
      </div>
    </form>
  );
}
