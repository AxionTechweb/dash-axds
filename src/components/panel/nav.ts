import {
  Bot,
  FileBarChart,
  FileSignature,
  Flame,
  Gauge,
  Globe2,
  Images,
  LayoutDashboard,
  LineChart,
  Mail,
  Megaphone,
  Plug,
  Presentation,
  Route,
  Send,
  Sparkles,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Video,
  Workflow,
  Wallet,
  Users,
  Zap,
  type LucideIcon,
} from "lucide-react";

/** Seções da sidebar — viram rótulos micro em caixa-alta, como na referência. */
export type NavSection = "analise" | "operacao";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  section: NavSection;
  /** Só aparece para a equipe admin (role 'admin'). */
  adminOnly?: boolean;
};

/** Itens visíveis para quem está logado. */
export function navItemsFor(isAdmin: boolean): NavItem[] {
  return NAV_ITEMS.filter((i) => isAdmin || !i.adminOnly);
}

export const NAV_SECTIONS: { id: NavSection; label: string }[] = [
  { id: "analise", label: "Análise" },
  { id: "operacao", label: "Operação" },
];

/** Navegação principal da sidebar. */
export const NAV_ITEMS: NavItem[] = [
  { href: "/primeiros-passos", label: "Primeiros passos", icon: Sparkles, section: "analise" },
  { href: "/visao-geral", label: "Visão Geral", icon: Globe2, section: "analise" },
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, section: "analise" },
  { href: "/relatorios", label: "Relatórios", icon: FileBarChart, section: "analise" },
  { href: "/campanhas", label: "Campanhas", icon: Megaphone, section: "analise" },
  { href: "/criativos", label: "Criativos", icon: Images, section: "analise" },
  { href: "/vendas", label: "Vendas", icon: ShoppingCart, section: "analise" },
  { href: "/funil", label: "Funil da oferta", icon: Workflow, section: "analise" },
  { href: "/webinario", label: "Webinário", icon: Presentation, section: "analise" },
  { href: "/visitantes", label: "Visitantes", icon: Users, section: "analise" },
  { href: "/mapa-de-calor", label: "Mapa de Calor", icon: Flame, section: "analise" },
  { href: "/jornada", label: "Jornada do cliente", icon: Route, section: "analise" },
  { href: "/financeiro", label: "Financeiro", icon: Wallet, section: "analise" },
  { href: "/ga4", label: "GA4", icon: LineChart, section: "analise" },
  { href: "/vturb", label: "Vturb", icon: Video, section: "analise" },
  { href: "/disparos", label: "Disparos", icon: Send, section: "operacao" },
  { href: "/emails", label: "E-mails", icon: Mail, section: "operacao" },
  { href: "/tracker", label: "Tracker", icon: Bot, section: "operacao" },
  { href: "/integracoes", label: "Integrações", icon: Plug, section: "operacao" },
  { href: "/regras", label: "Regras", icon: Zap, section: "operacao" },
  { href: "/contratos", label: "Contratos e NFs", icon: FileSignature, section: "operacao", adminOnly: true },
  { href: "/configuracoes", label: "Configurações", icon: Settings, section: "operacao" },
  { href: "/uso", label: "Uso e Limites", icon: Gauge, section: "operacao", adminOnly: true },
  { href: "/admin", label: "Admin", icon: ShieldCheck, section: "operacao", adminOnly: true },
];
