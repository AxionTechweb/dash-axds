import "server-only";

import { getDb } from "@/lib/db/client";
import { normalizeUrl } from "@/lib/funnels/model";
import { getMetaEntities } from "@/lib/meta/campaigns";

import { salePhase, webinarWindow, type Webinar, type WebinarAuto, type WebinarInput } from "./model";

/** Webinários (migration 0018). Toda leitura/escrita filtra pela área. */

export const MAX_WEBINARS_PER_AREA = 100;

type Row = {
  id: string;
  name: string;
  campaign_term: string;
  capture_url: string | null;
  capture_start: string;
  live_start: string | null;
  pitch_at: string | null;
  live_end: string | null;
  replay_end: string | null;
  group_joined: number | null;
  group_on_day: number | null;
  attendance_live: number | null;
  max_live: number | null;
  live_at_pitch: number | null;
  attendance_replay: number | null;
  mql: number | null;
};

const COLUMNS =
  "id, name, campaign_term, capture_url, capture_start, live_start, pitch_at, live_end, replay_end, group_joined, group_on_day, attendance_live, max_live, live_at_pitch, attendance_replay, mql";

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

function fromRow(r: Row): Webinar {
  return {
    id: r.id,
    name: r.name,
    campaignTerm: r.campaign_term,
    captureUrl: r.capture_url,
    captureStart: r.capture_start,
    liveStart: r.live_start,
    pitchAt: r.pitch_at,
    liveEnd: r.live_end,
    replayEnd: r.replay_end,
    groupJoined: num(r.group_joined),
    groupOnDay: num(r.group_on_day),
    attendanceLive: num(r.attendance_live),
    maxLive: num(r.max_live),
    liveAtPitch: num(r.live_at_pitch),
    attendanceReplay: num(r.attendance_replay),
    mql: num(r.mql),
  };
}

export async function listWebinars(areaId: string): Promise<Webinar[]> {
  try {
    const db = await getDb();
    const { results } = await db
      .prepare(`SELECT ${COLUMNS} FROM webinars WHERE area_id = ? ORDER BY capture_start DESC, created_at DESC LIMIT ?`)
      .bind(areaId, MAX_WEBINARS_PER_AREA)
      .all();
    return ((results ?? []) as Row[]).map(fromRow);
  } catch {
    return []; // migration 0018 ainda não aplicada
  }
}

function values(w: WebinarInput) {
  return [
    w.name,
    w.campaignTerm,
    w.captureUrl,
    w.captureStart,
    w.liveStart,
    w.pitchAt,
    w.liveEnd,
    w.replayEnd,
    w.groupJoined,
    w.groupOnDay,
    w.attendanceLive,
    w.maxLive,
    w.liveAtPitch,
    w.attendanceReplay,
    w.mql,
  ];
}

export async function createWebinar(areaId: string, w: WebinarInput): Promise<string | null> {
  const db = await getDb();
  const count = (await db.prepare("SELECT count(*) AS n FROM webinars WHERE area_id = ?").bind(areaId).first()) as {
    n: number;
  } | null;
  if (Number(count?.n ?? 0) >= MAX_WEBINARS_PER_AREA) return null;
  const row = (await db
    .prepare(
      `INSERT INTO webinars (area_id, name, campaign_term, capture_url, capture_start, live_start, pitch_at, live_end, replay_end,
         group_joined, group_on_day, attendance_live, max_live, live_at_pitch, attendance_replay, mql)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    )
    .bind(areaId, ...values(w))
    .first()) as { id: string } | null;
  return row?.id ?? null;
}

export async function updateWebinar(areaId: string, id: string, w: WebinarInput): Promise<boolean> {
  const db = await getDb();
  const out = (await db
    .prepare(
      `UPDATE webinars SET name = ?, campaign_term = ?, capture_url = ?, capture_start = ?, live_start = ?, pitch_at = ?,
         live_end = ?, replay_end = ?, group_joined = ?, group_on_day = ?, attendance_live = ?, max_live = ?,
         live_at_pitch = ?, attendance_replay = ?, mql = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE area_id = ? AND id = ?`,
    )
    .bind(...values(w), areaId, id)
    .run()) as { meta?: { changes?: number } };
  return (out.meta?.changes ?? 0) > 0;
}

export async function deleteWebinar(areaId: string, id: string): Promise<boolean> {
  const db = await getDb();
  const out = (await db.prepare("DELETE FROM webinars WHERE area_id = ? AND id = ?").bind(areaId, id).run()) as {
    meta?: { changes?: number };
  };
  return (out.meta?.changes ?? 0) > 0;
}

/** Parte do nome (host sem www) usada para estreitar a busca de eventos da página. */
function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/**
 * Números automáticos do webinário, na janela captação → fim do replay:
 * Meta (anúncios das campanhas cujo nome contém o termo), track.js da página de
 * captura e vendas aprovadas dessas campanhas (por ad_id ou utm_campaign).
 */
export async function getWebinarAuto(areaId: string, w: Webinar): Promise<WebinarAuto & { errors: string[] }> {
  const { from, to } = webinarWindow(w);
  const term = w.campaignTerm.toLowerCase();
  const captureKey = w.captureUrl ? normalizeUrl(w.captureUrl) : null;
  const db = await getDb();
  const f = from.toISOString();
  const t = to.toISOString();

  const metaPromise = getMetaEntities(areaId, "ad", from, to);
  const pagePromise = captureKey
    ? db
        .prepare(
          `SELECT event_name, user_id, page_url FROM events_log
            WHERE area_id = ? AND event_name IN ('page_view', 'form_start', 'form_submit', 'lead')
              AND page_url LIKE ? AND created_at >= ? AND created_at <= ?
            LIMIT 50000`,
        )
        .bind(areaId, `%${hostOf(captureKey)?.replace(/^www\./, "") ?? ""}%`, f, t)
        .all()
    : null;

  const meta = await metaPromise;
  const ads = meta.rows.filter((e) => (e.campaignName ?? "").toLowerCase().includes(term));
  const adIds = new Set(ads.flatMap((e) => (e.adIds.length ? e.adIds : [e.id])));
  const campaigns = [...new Set(ads.map((e) => e.campaignName ?? "").filter(Boolean))].sort();

  const salesRes = await db
    .prepare(
      `SELECT transaction_id, ad_id, utm_campaign, valor, created_at FROM purchases
        WHERE area_id = ? AND status = 'approved' AND created_at >= ? AND created_at <= ?
        LIMIT 20000`,
    )
    .bind(areaId, f, t)
    .all();

  let salesLive = 0;
  let salesReplay = 0;
  let salesOther = 0;
  let revenue = 0;
  const seen = new Set<string>();
  for (const s of (salesRes.results ?? []) as {
    transaction_id: string;
    ad_id: string | null;
    utm_campaign: string | null;
    valor: number | null;
    created_at: string;
  }[]) {
    const mine = (s.ad_id && adIds.has(s.ad_id)) || (s.utm_campaign ?? "").toLowerCase().includes(term);
    if (!mine || seen.has(s.transaction_id)) continue;
    seen.add(s.transaction_id);
    revenue += Number(s.valor) || 0;
    const phase = salePhase(s.created_at, w);
    if (phase === "live") salesLive++;
    else if (phase === "replay") salesReplay++;
    else salesOther++;
  }

  let pageVisitors: number | null = null;
  let pageViews: number | null = null;
  let siteFormStarts: number | null = null;
  let siteFormSubmits: number | null = null;
  if (pagePromise) {
    const { results } = await pagePromise;
    const visitors = new Set<string>();
    const starts = new Set<string>();
    const submits = new Set<string>();
    let views = 0;
    for (const e of (results ?? []) as { event_name: string; user_id: string; page_url: string | null }[]) {
      if (!e.page_url || normalizeUrl(e.page_url.split(/[?#]/)[0]) !== captureKey) continue;
      if (e.event_name === "page_view") {
        views++;
        visitors.add(e.user_id);
      } else if (e.event_name === "form_start") starts.add(e.user_id);
      else submits.add(e.user_id);
    }
    pageVisitors = visitors.size;
    pageViews = views;
    siteFormStarts = starts.size;
    siteFormSubmits = submits.size;
  }

  return {
    metaConfigured: meta.configured,
    errors: meta.errors,
    campaigns,
    spend: ads.reduce((s, e) => s + e.spend, 0),
    impressions: ads.reduce((s, e) => s + e.impressions, 0),
    linkClicks: ads.reduce((s, e) => s + (e.linkClicks ?? e.clicks), 0),
    metaFormLeads: ads.reduce((s, e) => s + e.metaFormLeads, 0),
    pageVisitors,
    pageViews,
    siteFormStarts,
    siteFormSubmits,
    salesLive,
    salesReplay,
    salesOther,
    revenue,
  };
}
