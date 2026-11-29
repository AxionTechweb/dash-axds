import "server-only";

import { demoVturbByAd, isDemoArea } from "@/lib/demo";
import { extractAdId } from "@/lib/webhooks/parse";

import {
  getVturbAccount,
  getVturbPlayers,
  toVturbDateTime,
  vturbPost,
} from "./client";
import { VTURB_HOOK_THRESHOLD_SECONDS } from "./config";
import { discoverVturbPlayers } from "./discover";

/**
 * Métricas de VSL por criativo, vindas da Analytics API da Vturb.
 *
 * O casamento com o `ad_id` da Meta usa o MESMO mecanismo já validado para a
 * PayT (`extractAdId`, src/lib/webhooks/parse.ts): o `utm_content` chega na
 * Vturb como `"<nome-do-criativo>|<ad_id>"` (confirmado num teste real contra
 * a API — `grouped_field` vem exatamente nesse formato), e `extractAdId`
 * separa por `_|,;:-\s/` e mantém só o segmento puramente numérico.
 *
 * Duas chamadas por player, batidas contra a API real:
 *  1) `/traffic_origin/stats` (query_key=utm_content) — plays, play_rate,
 *     cliques de CTA e retenção do pitch, JÁ agregados por criativo.
 *  2) `/times/user_engagement_by_traffic_origin`, com todos os valores de (1)
 *     em lote — curva de retenção por segundo assistido, usada para calcular
 *     o Hook Rate (não vem pronto em nenhum endpoint).
 */

export type VturbRow = {
  playerId: string;
  views: number;
  uniqueViews: number;
  /**
   * ATENÇÃO: mantido com esse nome (e sem mudar de valor) porque
   * `creative_reports.plays` já lê este campo — é na
   * verdade `total_started_session_uniq` (reproduções ÚNICAS), não o total
   * bruto. `rawPlays`/`uniquePlays` abaixo são os nomes corretos, pra quem
   * consome de novo (tabela por criativo em /vturb).
   */
  plays: number;
  /** Reproduções brutas (total_started, sem dedupe por sessão). */
  rawPlays: number;
  /** Igual a `plays` — nome sem ambiguidade pra novos consumidores. */
  uniquePlays: number;
  playRate: number | null;
  ctaClicks: number;
  /** % de sessões que ultrapassaram o `pitch_time` do vídeo. */
  pitchRetention: number | null;
  /** Quantas sessões ultrapassaram o `pitch_time` (contagem bruta, não %). */
  pitchAudience: number;
  /** % de engajamento que a própria Vturb calcula (`engagement_rate`). */
  engagementRate: number | null;
  /** % de sessões ainda assistindo em VTURB_HOOK_THRESHOLD_SECONDS. */
  hookRate: number | null;
  /** % de sessões que chegaram a 25/50/75% da duração do vídeo. */
  retention25: number | null;
  retention50: number | null;
  retention75: number | null;
  /** % de sessões que chegaram a 60s ("Retenção 1º min"). */
  retention60: number | null;
  /**
   * Funil pedido pelo usuário pra tabela por criativo — DIFERENTE de
   * `hookRate`/`retention25/50/75` acima: gancho fixo em 3s (não
   * VTURB_HOOK_THRESHOLD_SECONDS=5s) relativo a VIEWS (não ao total de
   * sessões), e cada retenção seguinte relativa à contagem do gancho de 3s,
   * não ao total — mesma fórmula já usada nos KPIs de /vturb (stats.ts).
   */
  funnelHookRate: number | null;
  funnelRetention25: number | null;
  funnelRetention50: number | null;
  funnelRetention75: number | null;
  /** Tempo médio assistido (segundos) — aproximado pelo último ponto visto. */
  avgWatchSeconds: number | null;
  /** `avgWatchSeconds` / duração do vídeo — null sem duração conhecida. */
  avgWatchPercent: number | null;
  conversions: number;
  conversionRate: number | null;
  /** Receita que a própria Vturb atribui ao criativo (pixel dela, não a nossa). */
  vturbRevenue: number;
};

export type VturbByAd = Map<string, VturbRow>;

type TrafficOriginStatsRow = {
  grouped_field: string;
  total_viewed: number;
  total_viewed_session_uniq: number;
  total_started: number;
  total_started_session_uniq: number;
  total_clicked_session_uniq: number;
  play_rate: number | string | null;
  over_pitch_rate: number | string | null;
  total_over_pitch: number;
  engagement_rate: number | string | null;
  total_conversions: number;
  overall_conversion_rate: number | string | null;
  total_amount_brl: number;
};

type EngagementByOriginRow = {
  group_key: string;
  group_values: { timed: number; totalUsers: number }[];
};

function toNumberOrNull(value: number | string | null): number | null {
  if (value === null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * Fração dos usuários cujo ponto mais distante assistido é >= um limiar (em
 * segundos). `group_values` é um histograma esparso (um bucket por usuário,
 * no segundo em que ele foi visto pela última vez) — não é uma série densa
 * por segundo, então soma-se por limiar em vez de indexar por posição exata.
 * Usada tanto para o Hook Rate (limiar fixo) quanto para Ret. 25/50/75%
 * (limiar = fração da duração do vídeo).
 */
function retentionAt(
  groupValues: EngagementByOriginRow["group_values"],
  thresholdSeconds: number,
): number | null {
  if (!groupValues || groupValues.length === 0) return null;

  let total = 0;
  let retained = 0;
  for (const { timed, totalUsers } of groupValues) {
    total += totalUsers;
    if (timed >= thresholdSeconds) retained += totalUsers;
  }

  return total > 0 ? (retained / total) * 100 : null;
}

/** Contagem BRUTA (não %) de usuários cujo ponto mais distante é >= um limiar. */
function countAtOrAbove(
  groupValues: EngagementByOriginRow["group_values"],
  thresholdSeconds: number,
): number {
  if (!groupValues || groupValues.length === 0) return 0;
  return groupValues.reduce(
    (sum, { timed, totalUsers }) =>
      sum + (timed >= thresholdSeconds ? totalUsers : 0),
    0,
  );
}

/** Tempo médio assistido = média do último ponto visto, ponderada por usuário. */
function averageWatchSeconds(
  groupValues: EngagementByOriginRow["group_values"],
): number | null {
  if (!groupValues || groupValues.length === 0) return null;

  let total = 0;
  let weightedSum = 0;
  for (const { timed, totalUsers } of groupValues) {
    total += totalUsers;
    weightedSum += timed * totalUsers;
  }

  return total > 0 ? weightedSum / total : null;
}

export async function getVturbByAd(
  areaId: string,
  from: Date,
  to: Date,
): Promise<{ byAd: VturbByAd; errors: string[] }> {
  const byAd: VturbByAd = new Map();
  const errors: string[] = [];

  if (await isDemoArea(areaId)) return demoVturbByAd(from, to);

  const account = await getVturbAccount(areaId);
  if (!account) return { byAd, errors };

  const players = await getVturbPlayers(areaId);
  if (players.length === 0) return { byAd, errors };

  // video_duration/pitch_time são exigidos pelo endpoint de retenção (2) e
  // não ficam salvos em vturb_players (evita duplicar o que a Vturb já sabe
  // de cada vídeo) — busca uma vez por rodada via /players/list.
  const discovered = await discoverVturbPlayers(areaId, account.apiKey);
  if (!discovered.ok)
    errors.push(`Vturb (metadados dos vídeos): ${discovered.error}`);
  const playerMeta = new Map(
    discovered.ok ? discovered.players.map((p) => [p.id, p]) : [],
  );

  const startDate = toVturbDateTime(from, false);
  const endDate = toVturbDateTime(to, true);

  // Um player por vez era 2 round-trips sequenciais à Vturb cada — com vários
  // vídeos monitorados isso dominava o tempo de carregamento de /vturb (e de
  // /vendas, que também chama essa função). Players são independentes entre
  // si, então rodam em paralelo — mas em lotes de 8 (16 chamadas por lote):
  // a Vturb tem rate limit interno de VTURB_RATE_LIMIT.max por
  // VTURB_RATE_LIMIT.windowSeconds (20/60s), compartilhado por TODA a área
  // (chave `vturb:${areaId}`, não por player) — 8 cobre os players
  // monitorados hoje (7) numa rodada só, deixando ~20% do orçamento livre
  // pra uso concorrente (outra aba, o cron semanal). Se o número de players
  // monitorados crescer além disso, volta a precisar de 2+ rodadas
  // sequenciais — degrada graciosamente, não quebra. O merge final no
  // `byAd` (abaixo) preserva a ordem de `players` pra manter o mesmo
  // desempate "último player processado vence" de antes.
  const PLAYER_BATCH_SIZE = 8;
  const perPlayerResults: { rows: [string, VturbRow][]; errors: string[] }[] =
    [];
  for (let i = 0; i < players.length; i += PLAYER_BATCH_SIZE) {
    const batch = players.slice(i, i + PLAYER_BATCH_SIZE);
    const batchResults = await Promise.all(
      batch.map(async (player) => {
        const rows: [string, VturbRow][] = [];
        const playerErrors: string[] = [];

        const meta = playerMeta.get(player.playerId);
        const durationParams = meta
          ? { video_duration: meta.duration, pitch_time: meta.pitchTime }
          : {};

        const statsResult = await vturbPost<TrafficOriginStatsRow[]>(
          account,
          "/traffic_origin/stats",
          {
            player_id: player.playerId,
            query_key: "utm_content",
            start_date: startDate,
            end_date: endDate,
            timezone: "America/Sao_Paulo",
            ...durationParams,
          },
        );

        if (statsResult.error) {
          playerErrors.push(`${player.label}: ${statsResult.error}`);
          return { rows, errors: playerErrors };
        }

        // ad_id → (grouped_field original, linha) — o grouped_field original é
        // reusado como "value" na chamada de retenção logo abaixo.
        const rowsByAdId = new Map<
          string,
          { groupedField: string; row: TrafficOriginStatsRow }
        >();
        for (const row of statsResult.data ?? []) {
          const adId = extractAdId(row.grouped_field, "last");
          if (!adId) continue; // utm_content sem ad_id numérico — não atribuível a um criativo
          rowsByAdId.set(adId, { groupedField: row.grouped_field, row });
        }

        if (rowsByAdId.size === 0) return { rows, errors: playerErrors };

        const groupedFields = [...rowsByAdId.values()].map(
          (v) => v.groupedField,
        );
        const engagementResult = await vturbPost<EngagementByOriginRow[]>(
          account,
          "/times/user_engagement_by_traffic_origin",
          {
            player_id: player.playerId,
            query_key: "utm_content",
            values: groupedFields,
            start_date: startDate,
            end_date: endDate,
            timezone: "America/Sao_Paulo",
            ...durationParams,
          },
        );

        if (engagementResult.error) {
          playerErrors.push(`${player.label}: ${engagementResult.error}`);
        }

        const groupValuesByGroupedField = new Map<
          string,
          EngagementByOriginRow["group_values"]
        >();
        for (const group of engagementResult.data ?? []) {
          groupValuesByGroupedField.set(group.group_key, group.group_values);
        }

        const durationSeconds = meta?.duration ?? null;

        for (const [adId, { groupedField, row }] of rowsByAdId) {
          const groupValues =
            groupValuesByGroupedField.get(groupedField) ?? null;

          const uniquePlays = Number(row.total_started_session_uniq) || 0;
          const views = Number(row.total_viewed) || 0;

          // Funil (Hook Rate / Retenção 25-50-75%) pedido pra tabela por
          // criativo: gancho fixo em 3s sobre views, retenções seguintes sobre
          // a contagem do gancho — ver comentário do tipo `funnelHookRate`.
          const countAt3s = groupValues ? countAtOrAbove(groupValues, 3) : 0;
          const countAt25 =
            groupValues && durationSeconds
              ? countAtOrAbove(groupValues, durationSeconds * 0.25)
              : 0;
          const countAt50 =
            groupValues && durationSeconds
              ? countAtOrAbove(groupValues, durationSeconds * 0.5)
              : 0;
          const countAt75 =
            groupValues && durationSeconds
              ? countAtOrAbove(groupValues, durationSeconds * 0.75)
              : 0;
          const avgWatchSeconds = groupValues
            ? averageWatchSeconds(groupValues)
            : null;

          rows.push([
            adId,
            {
              playerId: player.playerId,
              views,
              uniqueViews: Number(row.total_viewed_session_uniq) || 0,
              plays: uniquePlays,
              rawPlays: Number(row.total_started) || 0,
              uniquePlays,
              playRate: toNumberOrNull(row.play_rate),
              ctaClicks: Number(row.total_clicked_session_uniq) || 0,
              pitchRetention: toNumberOrNull(row.over_pitch_rate),
              pitchAudience: Number(row.total_over_pitch) || 0,
              engagementRate: toNumberOrNull(row.engagement_rate),
              hookRate: groupValues
                ? retentionAt(groupValues, VTURB_HOOK_THRESHOLD_SECONDS)
                : null,
              retention25:
                groupValues && durationSeconds
                  ? retentionAt(groupValues, durationSeconds * 0.25)
                  : null,
              retention50:
                groupValues && durationSeconds
                  ? retentionAt(groupValues, durationSeconds * 0.5)
                  : null,
              retention75:
                groupValues && durationSeconds
                  ? retentionAt(groupValues, durationSeconds * 0.75)
                  : null,
              retention60: groupValues ? retentionAt(groupValues, 60) : null,
              avgWatchSeconds,
              avgWatchPercent:
                avgWatchSeconds !== null && durationSeconds
                  ? (avgWatchSeconds / durationSeconds) * 100
                  : null,
              conversions: Number(row.total_conversions) || 0,
              conversionRate: toNumberOrNull(row.overall_conversion_rate),
              // A API devolve o valor em centavos (mesmo formato de /sessions/stats).
              vturbRevenue: (Number(row.total_amount_brl) || 0) / 100,
              funnelHookRate: views > 0 ? (countAt3s / views) * 100 : null,
              funnelRetention25:
                countAt3s > 0 ? (countAt25 / countAt3s) * 100 : null,
              funnelRetention50:
                countAt3s > 0 ? (countAt50 / countAt3s) * 100 : null,
              funnelRetention75:
                countAt3s > 0 ? (countAt75 / countAt3s) * 100 : null,
            },
          ]);
        }

        return { rows, errors: playerErrors };
      }),
    );
    perPlayerResults.push(...batchResults);
  }

  // Merge na ordem original de `players` — mesmo desempate de antes quando um
  // ad_id aparece em mais de um player (raro): o último processado vence.
  for (const { rows, errors: playerErrors } of perPlayerResults) {
    errors.push(...playerErrors);
    for (const [adId, vturbRow] of rows) {
      byAd.set(adId, vturbRow);
    }
  }

  return { byAd, errors };
}
