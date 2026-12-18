/**
 * Visita de robô (não é gente): a Meta abrindo o link do anúncio para revisar,
 * monitores e raspadores rodando em centro de dados. Esses acessos rodam o
 * track.js num Chrome de verdade, então só o user-agent não basta: olhamos a
 * rede de origem (ASN que a Cloudflare informa) e as faixas de IP da Meta.
 *
 * Puro (sem server-only): testável. Usado pelas rotas de captura para NÃO
 * gravar a visita nem mandar PageView para a API de Conversões.
 */

/** Redes de centro de dados / nuvem. Provedor de internet residencial e móvel nunca entra aqui. */
export const DATACENTER_ASNS: Record<number, string> = {
  32934: "Meta",
  63293: "Meta",
  54115: "Meta",
  16509: "Amazon AWS",
  14618: "Amazon AWS",
  15169: "Google",
  396982: "Google Cloud",
  8075: "Microsoft Azure",
  14061: "DigitalOcean",
  16276: "OVH",
  24940: "Hetzner",
  63949: "Akamai Linode",
  20473: "Vultr",
  31898: "Oracle Cloud",
  45102: "Alibaba Cloud",
  132203: "Tencent Cloud",
  9009: "M247",
  212238: "Datacamp",
  60068: "Datacamp",
  51167: "Contabo",
  36352: "ColoCrossing",
};

/** Faixas IPv4 da Meta (AS32934), para quando o ASN não vier. */
const META_V4: [string, number][] = [
  ["31.13.24.0", 21],
  ["31.13.64.0", 18],
  ["45.64.40.0", 22],
  ["57.141.0.0", 16],
  ["57.144.0.0", 14],
  ["66.220.144.0", 20],
  ["69.63.176.0", 20],
  ["69.171.224.0", 19],
  ["74.119.76.0", 22],
  ["102.132.96.0", 20],
  ["103.4.96.0", 22],
  ["129.134.0.0", 16],
  ["147.75.208.0", 20],
  ["157.240.0.0", 16],
  ["163.70.128.0", 17],
  ["163.77.128.0", 17],
  ["173.252.64.0", 18],
  ["179.60.192.0", 22],
  ["185.60.216.0", 22],
  ["185.89.216.0", 22],
  ["204.15.20.0", 22],
];

const BOT_UA =
  /\bbot\b|bot\/|crawler|spider|crawl|facebookexternalhit|facebookcatalog|meta-externalagent|headlesschrome|lighthouse|pagespeed|google-inspectiontool|petalbot|bytespider|python-requests|curl\/|wget|go-http-client|axios\/|node-fetch|phantomjs|puppeteer|playwright/i;

function v4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    const v = Number(p);
    if (!Number.isInteger(v) || v < 0 || v > 255) return null;
    n = n * 256 + v;
  }
  return n;
}

function inV4Range(ip: string, base: string, bits: number): boolean {
  const a = v4ToInt(ip);
  const b = v4ToInt(base);
  if (a === null || b === null) return false;
  const size = 2 ** (32 - bits);
  return Math.floor(a / size) === Math.floor(b / size);
}

function isMetaIp(ip: string): boolean {
  const v = ip.trim().toLowerCase();
  // IPv6 da Meta: 2a03:2880::/32 (e 2620:0:1c00::/40, mais raro).
  if (v.includes(":")) return v.startsWith("2a03:2880:") || v.startsWith("2620:0:1c");
  return META_V4.some(([base, bits]) => inV4Range(v, base, bits));
}

/** Motivo ("Meta", "Amazon AWS", "robô (user-agent)") ou null quando parece gente. */
export function botReason(input: { ip: string | null; userAgent: string | null; asn: number | null }): string | null {
  if (!input.userAgent || BOT_UA.test(input.userAgent)) return "robô (user-agent)";
  if (input.asn !== null && DATACENTER_ASNS[input.asn]) return DATACENTER_ASNS[input.asn];
  if (input.ip && isMetaIp(input.ip)) return "Meta";
  return null;
}
