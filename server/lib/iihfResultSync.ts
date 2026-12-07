import type { SupabaseClient } from "@supabase/supabase-js";
import { applyMatchResult } from "./resultSync.ts";

// Výsledky MS v hokeji 2027 z TheSportsDB (liga 4976). Samostatný malý modul:
// stávající resultSync je napevno pro fotbalové MS 2026.
export const IIHF_TOURNAMENT_ID = "iihf-wc-2027";
export const IIHF_LEAGUE_ID = "4976";
export const IIHF_SEASON = "2027";
export const IIHF_SOURCE = "thesportsdb-iihf";
const SEASON_URL = `https://www.thesportsdb.com/api/v1/json/123/eventsseason.php?id=${IIHF_LEAGUE_ID}&s=${IIHF_SEASON}`;
const GAME_MIN_MINUTES = 150; // dřív po výhozu výsledek nepřijímáme (hokejový zápas + prodloužení)
const KICKOFF_TOLERANCE_MS = 36 * 3600 * 1000;

export type IihfEvent = {
  id: string;
  home: string;
  away: string;
  kickoffMs: number;
  homeScore: number | null;
  awayScore: number | null;
  finished: boolean;
};
export type IihfLocalMatch = {
  id: string;
  home_participant_id: string;
  away_participant_id: string;
  start_time_utc: string;
  status: string | null;
  home_score: number | null;
  away_score: number | null;
};
export type IihfParticipant = { id: string; name: string | null; short_name: string | null };

const ALIASES: Record<string, string> = {
  "czech republic": "czechia", "united states": "usa", "united states of america": "usa",
  "slovak republic": "slovakia", "russia": "russia"
};
export const normalizeTeam = (name: string) => {
  const key = name.trim().toLowerCase().replace(/\s+/g, " ");
  return ALIASES[key] ?? key;
};

const FINISHED = new Set(["match finished", "ft", "aot", "ap", "final", "finished"]);
const toScore = (value: unknown) => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 99 ? n : null;
};

export function parseIihfEvents(payload: unknown): IihfEvent[] {
  const raw = (payload as { events?: unknown })?.events;
  if (!Array.isArray(raw)) return [];
  const events: IihfEvent[] = [];
  for (const item of raw as Record<string, unknown>[]) {
    const stamp = String(item.strTimestamp ?? "");
    const kickoffMs = Date.parse(/z$/i.test(stamp) || /[+-]\d\d:\d\d$/.test(stamp) ? stamp : `${stamp}Z`);
    if (!item.idEvent || !item.strHomeTeam || !item.strAwayTeam || !Number.isFinite(kickoffMs)) continue;
    events.push({
      id: String(item.idEvent), home: String(item.strHomeTeam), away: String(item.strAwayTeam), kickoffMs,
      homeScore: toScore(item.intHomeScore), awayScore: toScore(item.intAwayScore),
      finished: FINISHED.has(String(item.strStatus ?? "").trim().toLowerCase())
    });
  }
  return events;
}

export type IihfDecision =
  | { action: "write"; matchId: string; eventId: string; home: number; away: number }
  | { action: "skip"; matchId: string | null; eventId: string; reason: string };

export function decideIihfWrites(
  events: IihfEvent[], matches: IihfLocalMatch[], participants: IihfParticipant[], now = new Date()
): IihfDecision[] {
  const byParticipant = new Map<string, string>();
  for (const p of participants) {
    if (p.name) byParticipant.set(p.id, normalizeTeam(p.name));
  }
  const used = new Set<string>();
  return events.map((event): IihfDecision => {
    const home = normalizeTeam(event.home);
    const away = normalizeTeam(event.away);
    const candidates = matches.filter(match =>
      byParticipant.get(match.home_participant_id) === home
      && byParticipant.get(match.away_participant_id) === away
      && Math.abs(Date.parse(match.start_time_utc) - event.kickoffMs) <= KICKOFF_TOLERANCE_MS);
    if (candidates.length !== 1) {
      return { action: "skip", matchId: null, eventId: event.id,
        reason: candidates.length === 0 ? "no_local_match" : "ambiguous_local_match" };
    }
    const match = candidates[0];
    const skip = (reason: string): IihfDecision => ({ action: "skip", matchId: match.id, eventId: event.id, reason });
    if (used.has(match.id)) return skip("duplicate_event");
    used.add(match.id);
    if (!event.finished) return skip("not_finished");
    if (event.homeScore === null || event.awayScore === null) return skip("no_score");
    if (event.homeScore === event.awayScore) return skip("draw_needs_review");
    if (now.getTime() < Date.parse(match.start_time_utc) + GAME_MIN_MINUTES * 60000) return skip("too_early");
    if (match.status === "finished") {
      return match.home_score === event.homeScore && match.away_score === event.awayScore
        ? skip("already_applied") : skip("conflict_with_existing_result");
    }
    return { action: "write", matchId: match.id, eventId: event.id, home: event.homeScore, away: event.awayScore };
  });
}

export async function fetchIihfSeason(transport: typeof fetch = fetch) {
  const response = await transport(SEASON_URL, { signal: AbortSignal.timeout(12000), cache: "no-store" });
  if (!response.ok) throw new Error(`TheSportsDB unavailable (${response.status}).`);
  return response.json();
}

export async function runIihfResultSync(
  supabaseAdmin: SupabaseClient,
  { apply = false, transport = fetch, now = new Date() }: { apply?: boolean; transport?: typeof fetch; now?: Date } = {}
) {
  const events = parseIihfEvents(await fetchIihfSeason(transport));
  const { data: matches, error: matchError } = await supabaseAdmin.from("matches")
    .select("id,home_participant_id,away_participant_id,start_time_utc,status,home_score,away_score")
    .eq("tournament_id", IIHF_TOURNAMENT_ID);
  if (matchError) throw matchError;
  const { data: participants, error: participantError } = await supabaseAdmin.from("participants")
    .select("id,name,short_name").like("id", "hockey-iihf-%");
  if (participantError) throw participantError;

  const decisions = decideIihfWrites(events, (matches || []) as IihfLocalMatch[], (participants || []) as IihfParticipant[], now);
  const applied: string[] = [];
  const failed: { matchId: string; error: unknown }[] = [];
  if (apply) {
    for (const decision of decisions) {
      if (decision.action !== "write") continue;
      const result = await applyMatchResult({
        supabaseAdmin, matchId: decision.matchId, homeScore: decision.home, awayScore: decision.away,
        source: IIHF_SOURCE, actor: "iihf-result-sync"
      });
      if (result.statusCode === 200) applied.push(decision.matchId);
      else failed.push({ matchId: decision.matchId, error: result.body });
    }
  }
  const count = (reason: string) => decisions.filter(d => d.action === "skip" && d.reason === reason).length;
  return {
    mode: apply ? "write" : "dry-run", events: events.length,
    to_write: decisions.filter(d => d.action === "write").length, applied, failed,
    skipped: {
      no_local_match: count("no_local_match"), ambiguous_local_match: count("ambiguous_local_match"),
      not_finished: count("not_finished"), too_early: count("too_early"), already_applied: count("already_applied"),
      draw_needs_review: count("draw_needs_review"), conflict_with_existing_result: count("conflict_with_existing_result")
    },
    decisions: decisions.filter(d => d.action === "write" || ["draw_needs_review", "conflict_with_existing_result", "ambiguous_local_match"].includes(d.reason))
  };
}
