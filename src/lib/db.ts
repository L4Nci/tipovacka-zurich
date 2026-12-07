import { supabase } from "./supabase.ts";
import { translate, type Locale } from '../i18n/index.ts';
import { getClerkAccessToken } from "./clerkSupabase.ts";
import { normalizeAccountProfile, type AccountProfile } from "./clerkAccount.ts";
import { calculatePoints } from "./scoring.ts";
import { resolveTournamentWinnerId } from "./leaderboard.ts";
import { isMmaTournament } from "./mma.ts";
import { isDrawPrediction, requiresFootballWinner, isHockeyTournament } from "./matchRules.ts";
import {
  Player,
  Team,
  Match,
  Prediction,
  Lobby,
  LobbyMember,
  LobbyCommunity,
  LobbyJoinRequest,
  MembershipHomeItem,
  HallOfFameEntry,
  LobbyPrizeEntry
} from "../types.ts";
import {
  summarizeHomeDashboardContext,
  type HomeDashboardContextInput,
  type HomeDashboardMatchInput,
  type HomeDashboardSummary
} from "./homeDashboard.ts";
import {
  isLobbyPrizeSchemaMismatch,
  normalizeLobbyPrizeEntries,
  prepareLobbyPrizeSelection,
  type LobbyPrizeMetadata
} from "./productEvolution.ts";

const SUPABASE_PAGE_SIZE = 1000;
const SUPABASE_MAX_PAGES = 20;
let warnedMissingPredictionCountRpc = false;
let warnedMissingHomeDashboardRpc = false;

const fetchAllSupabaseRows = async <T>(query: any, label: string): Promise<T[]> => {
  const rows: T[] = [];

  for (let page = 0; page < SUPABASE_MAX_PAGES; page++) {
    const from = page * SUPABASE_PAGE_SIZE;
    const to = from + SUPABASE_PAGE_SIZE - 1;
    const { data, error } = await query.range(from, to);

    if (error) throw error;

    const pageRows = (data || []) as T[];
    rows.push(...pageRows);

    if (pageRows.length < SUPABASE_PAGE_SIZE) {
      return rows;
    }
  }

  throw new Error(`${label} exceeded safe pagination limit (${SUPABASE_MAX_PAGES * SUPABASE_PAGE_SIZE} rows).`);
};

const isMissingPredictionCountRpcError = (error: any) => {
  const message = String(error?.message || "").toLowerCase();
  return error?.code === "PGRST202" ||
    message.includes("get_lobby_tournament_prediction_counts") &&
    (message.includes("not find") || message.includes("not found") || message.includes("missing"));
};

const isMissingHomeDashboardRpcError = (error: any) => {
  const message = String(error?.message || "").toLowerCase();
  return error?.code === "PGRST202" ||
    message.includes("get_user_home_dashboard") &&
    (message.includes("not find") || message.includes("not found") || message.includes("missing"));
};

const fetchPredictionCountsByMatchId = async (
  lobbyId: string,
  tournamentId: string | undefined,
  matchIds: string[]
) => {
  const statsMap = new Map<string, number>();
  if (matchIds.length === 0) return statsMap;

  let groupedCounts: {match_id: string; prediction_count: number}[] | undefined;
  let groupedCountsError: any;
  try {
    groupedCounts = await fetchAllSupabaseRows(supabase.rpc("get_lobby_tournament_prediction_counts", {
      lobby_id_param: lobbyId,
      tournament_id_param: tournamentId || null
    }).order('match_id'), 'Grouped tournament prediction counts');
  } catch (error) { groupedCountsError = error; }

  if (!groupedCountsError && groupedCounts) {
    groupedCounts.forEach((row: any) => {
      statsMap.set(row.match_id, Number(row.prediction_count) || 0);
    });
    return statsMap;
  }

  if (groupedCountsError && !isMissingPredictionCountRpcError(groupedCountsError)) {
    throw groupedCountsError;
  }

  if (groupedCountsError && !warnedMissingPredictionCountRpc) {
    warnedMissingPredictionCountRpc = true;
    console.warn("Prediction count RPC is unavailable; falling back to client-side grouped counts.");
  }

  let countQuery = supabase
    .from("predictions")
    .select("match_id, match:matches!inner(tournament_id)")
    .eq("lobby_id", lobbyId)
    .order("match_id", { ascending: true }).order('user_id');
  if (tournamentId) countQuery = countQuery.eq('match.tournament_id', tournamentId);

  const countRows = await fetchAllSupabaseRows<{ match_id: string }>(
    countQuery,
    "fetchPredictionCountsByMatchId fallback"
  );

  const allowed = new Set(matchIds);
  countRows.filter(pred => allowed.has(pred.match_id)).forEach(pred => {
    statsMap.set(pred.match_id, (statsMap.get(pred.match_id) || 0) + 1);
  });

  return statsMap;
};

/** Identity and internal player UUID are resolved atomically by the database. */
export const bootstrapMyAccount = async (locale: Locale = 'en'): Promise<AccountProfile> => {
  if (!await getClerkAccessToken()) throw new Error(translate(locale, 'account.sessionExpired'));
  const { data, error } = await supabase.rpc("bootstrap_my_account").abortSignal(AbortSignal.timeout(15_000));
  if (error) throw error;
  return normalizeAccountProfile(data);
};

export const completeMyProfile = async (
  displayName: string,
  avatarEmoji: string,
  avatarBg: string,
  locale: Locale,
): Promise<AccountProfile> => {
  const name = displayName.trim();
  if (name.length < 2 || name.length > 40) {
    throw new Error(translate(locale, 'account.displayNameLength'));
  }
  const { data, error } = await supabase.rpc("complete_my_profile", {
    p_display_name: name,
    p_avatar_emoji: avatarEmoji,
    p_avatar_bg: avatarBg,
    p_locale: locale,
  });
  if (error) throw error;
  return normalizeAccountProfile(data);
};

export { calculatePoints };

/**
 * Fetch list of tournaments
 */
export const fetchTournaments = async () => {
  const { data, error } = await supabase
    .from("tournaments")
    .select("*")
    .neq("status", "hidden")
    .order("name", { ascending: true });
  if (error) throw error;
  return data;
};

/**
 * Fetch participants of a sport
 */
export const fetchParticipants = async (sportId: string = "football") => {
  const { data, error } = await supabase
    .from("participants")
    .select("*")
    .eq("sport_id", sportId)
    .order("name", { ascending: true });
  if (error) throw error;
  return data;
};

/**
 * Fetch all lobbies that user belongs to (FÁZE S7 & S8)
 */
export const fetchUserLobbies = async (userId: string) => {
  let data: any = null;

  try {
    const res = await supabase
      .from("lobby_members")
      .select(`
        lobby_id,
        role,
        joined_at,
        lobby:lobbies (
          id,
          name,
          owner_id,
          tournament_id,
          short_description,
          long_description,
          join_code,
          join_policy,
          visibility,
          tournament:tournaments (
            name
          ),
          lobby_tournaments (
            id,
            tournament_id,
            status,
            tournament:tournaments (
              name,
              sport_id,
              status
            )
          )
        )
      `)
      .eq("user_id", userId)
      .eq("membership_status", "active");

    if (res.error) throw res.error;
    data = res.data;
  } catch (err: any) {
    console.warn("fetchUserLobbies original query failed. Attempting fallback without lobby_tournaments.", err);
    const res = await supabase
      .from("lobby_members")
      .select(`
        lobby_id,
        role,
        joined_at,
        lobby:lobbies (
          id,
          name,
          owner_id,
          tournament_id,
          short_description,
          long_description,
          join_code,
          join_policy,
          visibility,
          tournament:tournaments (
            name
          )
        )
      `)
      .eq("user_id", userId)
      .eq("membership_status", "active");
    if (res.error) throw res.error;
    data = res.data;
  }

  const formatted: Lobby[] = [];
  data?.forEach(item => {
    if (item.lobby) {
      const lob = item.lobby as any;
      
      // Fallback: if lobby_tournaments is missing or empty, build one from the legacy tournament_id
      let tournaments = lob.lobby_tournaments || [];
      if (tournaments.length === 0 && lob.tournament_id) {
        tournaments = [{
          lobby_id: lob.id,
          tournament_id: lob.tournament_id,
          status: 'active',
          tournament: lob.tournament
        }];
      }

      formatted.push({
        id: lob.id,
        name: lob.name,
        owner_id: lob.owner_id,
        tournament_id: lob.tournament_id, // legacy fallback 
        short_description: lob.short_description || null,
        long_description: lob.long_description || null,
        join_code: lob.join_code,
        join_policy: lob.join_policy === 'approval_required' ? 'approval_required' : 'open',
        visibility: lob.visibility,
        tournament_name: lob.tournament?.name || "FIFA World Cup 2026",
        is_owner: lob.owner_id === userId,
        lobby_role: lob.owner_id === userId ? 'owner' : (item.role || 'member'),
        tournaments
      });
    }
  });

  const lobbyIds = formatted.map(lobby => lobby.id);
  if (lobbyIds.length > 0) {
    const { data: memberRows, error: memberCountErr } = await supabase
      .from("lobby_members")
      .select("lobby_id")
      .in("lobby_id", lobbyIds)
      .eq("membership_status", "active");

    if (memberCountErr) {
      console.warn("Could not fetch lobby member counts.", memberCountErr);
    } else {
      const countsByLobby = new Map<string, number>();
      memberRows?.forEach(row => {
        countsByLobby.set(row.lobby_id, (countsByLobby.get(row.lobby_id) || 0) + 1);
      });
      formatted.forEach(lobby => {
        lobby.member_count = countsByLobby.get(lobby.id) ?? 0;
      });
    }
  }

  return formatted;
};

export class LobbyPrizeSchemaUnavailableError extends Error {
  constructor() {
    super('Ceny lobby nejsou v tomto databázovém rollout stavu dostupné.');
    this.name = 'LobbyPrizeSchemaUnavailableError';
  }
}

export const fetchLobbyPrizeMetadata = async (
  lobbyIds: string[]
): Promise<LobbyPrizeMetadata[]> => {
  if (lobbyIds.length === 0) return [];

  const { data, error } = await supabase
    .from('lobbies')
    .select('id, prizes_enabled, prize_entries')
    .in('id', lobbyIds);

  if (error) {
    if (isLobbyPrizeSchemaMismatch(error)) {
      throw new LobbyPrizeSchemaUnavailableError();
    }
    throw error;
  }

  return (data || []).map((row: any) => ({
    id: String(row.id),
    prizes_enabled: Boolean(row.prizes_enabled),
    prize_entries: Array.isArray(row.prize_entries)
      ? normalizeLobbyPrizeEntries(row.prize_entries)
      : []
  }));
};

const normalizeHomeDashboardSummary = (row: any): HomeDashboardSummary => ({
  lobby_id: String(row.lobby_id),
  lobby_name: String(row.lobby_name),
  lobby_role: row.lobby_role === 'owner' || row.lobby_role === 'admin' ? row.lobby_role : 'member',
  member_count: Number(row.member_count) || 0,
  tournament_id: String(row.tournament_id),
  tournament_name: String(row.tournament_name),
  tournament_status: row.tournament_status === 'archived' ? 'archived' : 'active',
  is_completed: Boolean(row.is_completed),
  actionable_match_count: Number(row.actionable_match_count) || 0,
  next_actionable_lock_time: row.next_actionable_lock_time || null,
  next_missing_lock_time: row.next_missing_lock_time || null,
  all_known_unlocked_predicted: Boolean(row.all_known_unlocked_predicted),
  schedule_state: row.schedule_state,
  requires_owner_attention: Boolean(row.requires_owner_attention)
});

const fetchHomeDashboardBatchedFallback = async (
  userId: string,
  lobbies: Lobby[]
): Promise<HomeDashboardSummary[]> => {
  const contexts: HomeDashboardContextInput[] = lobbies.flatMap(lobby => {
    const relations = lobby.tournaments?.length
      ? lobby.tournaments
      : lobby.tournament_id
        ? [{ lobby_id: lobby.id, tournament_id: lobby.tournament_id, status: 'active' as const }]
        : [];

    return relations
      .filter(relation => relation.status === 'active')
      .map(relation => ({
        lobby_id: lobby.id,
        lobby_name: lobby.name,
        lobby_role: lobby.lobby_role || (lobby.is_owner ? 'owner' : 'member'),
        member_count: lobby.member_count || 0,
        tournament_id: relation.tournament_id,
        tournament_name: relation.tournament?.name || lobby.tournament_name || relation.tournament_id,
        tournament_status: relation.status,
        actual_tournament_winner_id: null
      }));
  });

  const tournamentIds = Array.from(new Set(contexts.map(context => context.tournament_id)));
  if (tournamentIds.length === 0) return [];

  const [tournamentRows, matchRows] = await Promise.all([
    fetchAllSupabaseRows<any>(supabase
      .from('tournaments')
      .select('id, name, actual_tournament_winner_id')
      .in('id', tournamentIds).order('id'), 'Home tournaments'),
    fetchAllSupabaseRows<any>(supabase
      .from('matches')
      .select('id, tournament_id, home_participant_id, away_participant_id, lock_time_utc, status, home_score, away_score')
      .in('tournament_id', tournamentIds)
      .order('lock_time_utc', { ascending: true }).order('id'), 'Home tournament matches')
  ]);

  const matches = (matchRows || []) as HomeDashboardMatchInput[];
  const matchIds = matches.map(match => match.id);
  const lobbyIds = Array.from(new Set(contexts.map(context => context.lobby_id)));
  let predictionRows: Array<{ lobby_id: string; match_id: string }> = [];

  if (matchIds.length > 0 && lobbyIds.length > 0) {
    const predictionsQuery = supabase
      .from('predictions')
      .select('lobby_id, match_id, match:matches!inner(tournament_id)')
      .eq('user_id', userId)
      .in('lobby_id', lobbyIds)
      .in('match.tournament_id', tournamentIds)
      .order('lobby_id', { ascending: true })
      .order('match_id', { ascending: true });
    predictionRows = await fetchAllSupabaseRows(predictionsQuery, 'fetchHomeDashboard fallback predictions');
  }

  const tournamentsById = new Map((tournamentRows || []).map(row => [row.id, row]));
  const predictionsByLobby = new Map<string, Set<string>>();
  predictionRows.forEach(row => {
    const current = predictionsByLobby.get(row.lobby_id) || new Set<string>();
    current.add(row.match_id);
    predictionsByLobby.set(row.lobby_id, current);
  });

  return contexts.map(context => {
    const tournament = tournamentsById.get(context.tournament_id);
    return summarizeHomeDashboardContext(
      {
        ...context,
        tournament_name: tournament?.name || context.tournament_name,
        actual_tournament_winner_id: tournament?.actual_tournament_winner_id || null
      },
      matches,
      predictionsByLobby.get(context.lobby_id) || new Set<string>()
    );
  });
};

export const fetchHomeDashboard = async (userId: string, lobbies: Lobby[]) => {
  const hasMma = lobbies.some(lobby => lobby.tournaments?.some(relation => isMmaTournament(relation.tournament_id)));
  const [{ data, error }, pending, mma] = await Promise.all([
    supabase.rpc('get_user_home_dashboard'),
    supabase.rpc('get_my_pending_match_counts'),
    hasMma ? supabase.rpc('get_my_mma_home') : Promise.resolve({ data: [], error: null }),
  ]);
  if (error && !isMissingHomeDashboardRpcError(error)) throw error;
  if (error && !warnedMissingHomeDashboardRpc) {
    warnedMissingHomeDashboardRpc = true;
    console.warn('Home dashboard RPC is unavailable; using the batched read-only fallback.');
  }
  const base: HomeDashboardSummary[] = !error && data ? data.map(normalizeHomeDashboardSummary)
    : await fetchHomeDashboardBatchedFallback(userId, lobbies);
  const countByContext = new Map((pending.data ?? []).map((row: any) => [row.lobby_id + ':' + row.tournament_id, Number(row.missing_count)]));
  const summaries = base.filter(row => !isMmaTournament(row.tournament_id)).map(row => ({
    ...row, missing_match_count: pending.error ? undefined : countByContext.get(row.lobby_id + ':' + row.tournament_id) ?? 0,
  }));
  if (mma.error) throw new Error('MMA přehled se nepodařilo načíst.');
  for (const row of mma.data ?? []) {
    const lobby = lobbies.find(item => item.id === row.lobby_id);
    const relation = lobby?.tournaments?.find(item => item.tournament_id === row.tournament_id);
    if (!lobby || !relation || relation.status !== 'active') continue;
    const completed = row.event_status === 'cancelled' || (row.event_status === 'completed' && Number(row.fight_count) > 0 && Number(row.settled_count) === Number(row.fight_count));
    summaries.push({
      lobby_id: lobby.id, lobby_name: lobby.name, lobby_role: lobby.lobby_role ?? 'member',
      member_count: lobby.member_count ?? 0, tournament_id: row.tournament_id,
      tournament_name: relation.tournament?.name ?? row.tournament_id, tournament_status: 'active',
      is_completed: completed, actionable_match_count: Number(row.urgent_count), missing_match_count: Number(row.missing_count),
      total_match_count: Number(row.fight_count), settled_match_count: Number(row.settled_count), event_starts_at: row.event_starts_at,
      next_actionable_lock_time: Number(row.urgent_count) > 0 ? row.next_lock : null,
      next_missing_lock_time: row.next_lock, all_known_unlocked_predicted: Number(row.open_count) > 0 && Number(row.missing_count) === 0,
      schedule_state: completed ? 'completed' : Number(row.fight_count) === 0 || Number(row.settled_count) === Number(row.fight_count) ? 'schedule_pending'
        : Number(row.open_count) > 0 ? 'ready' : 'waiting_results', requires_owner_attention: false,
    });
  }
  return {
    summaries,
    source: !error && data ? 'rpc' as const : 'batched-fallback' as const,
  };
};

export const fetchHomeMembershipState = async (): Promise<MembershipHomeItem[]> => {
  const { data, error } = await supabase.rpc("get_user_membership_dashboard");
  if (error) throw error;

  return (data || []).map((row: any) => ({
    item_type: row.item_type === 'management'
      ? 'management'
      : row.item_type === 'membership'
        ? 'membership'
        : 'join_request',
    lobby_id: String(row.lobby_id),
    lobby_name: String(row.lobby_name),
    lobby_role: row.lobby_role === 'owner' || row.lobby_role === 'admin' || row.lobby_role === 'member'
      ? row.lobby_role
      : null,
    join_policy: row.join_policy === 'approval_required' ? 'approval_required' : 'open',
    request_id: row.request_id ? String(row.request_id) : null,
    request_status: row.request_status === 'pending' ||
      row.request_status === 'approved' ||
      row.request_status === 'rejected'
      ? row.request_status
      : null,
    membership_status: row.membership_status === 'removed' || row.membership_status === 'left'
      ? row.membership_status
      : null,
    pending_request_count: Number(row.pending_request_count) || 0,
    event_at: String(row.event_at)
  }));
};

type LobbyRpcRow = {
  membership_state?: 'joined' | 'rejoined' | 'already_member' | 'pending' | 'removed';
  id: string;
  name: string;
  owner_id: string;
  tournament_id: string;
  short_description?: string | null;
  long_description?: string | null;
  join_code: string;
  join_policy?: 'open' | 'approval_required';
  visibility: 'private' | 'public';
  prizes_enabled?: boolean;
  prize_entries?: Lobby['prize_entries'];
  created_at?: string;
  tournament_name?: string;
  is_owner?: boolean;
};

const firstLobbyRpcRow = (data: LobbyRpcRow[] | LobbyRpcRow | null): LobbyRpcRow => {
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) throw new Error("Databáze nevrátila lobby.");
  return row;
};

const lobbyFromRpcRow = (row: LobbyRpcRow): Lobby => ({
  id: row.id,
  name: row.name,
  owner_id: row.owner_id,
  tournament_id: row.tournament_id,
  short_description: row.short_description ?? null,
  long_description: row.long_description ?? null,
  join_code: row.join_code,
  join_policy: row.join_policy === 'approval_required' ? 'approval_required' : 'open',
  visibility: row.visibility,
  prizes_enabled: Boolean(row.prizes_enabled),
  prize_entries: Array.isArray(row.prize_entries) ? row.prize_entries : [],
  created_at: row.created_at,
  tournament_name: row.tournament_name || "",
  is_owner: Boolean(row.is_owner),
  lobby_role: row.is_owner ? 'owner' : 'member'
});

/**
 * Create a lobby atomically. Caller identity and ownership are derived in SQL.
 */
export const createLobby = async (
  name: string,
  tournamentId: string,
  visibility: 'private' | 'public' = 'public',
  shortDescription = "",
  longDescription = "",
  joinPolicy: 'open' | 'approval_required' = 'open',
  prizes?: {
    enabled: boolean;
    entries: LobbyPrizeEntry[];
  },
  tipsVisible = true
) => {
  const baseParams = {
    lobby_name_param: name,
    tournament_id_param: tournamentId,
    visibility_param: visibility,
    short_description_param: shortDescription,
    long_description_param: longDescription,
    join_policy_param: joinPolicy
  };
  const prizeSelection = prizes
    ? prepareLobbyPrizeSelection(prizes)
    : null;
  const { data, error } = prizeSelection
    ? await supabase.rpc("create_lobby_with_prizes_secure", {
        ...baseParams,
        prizes_enabled_param: prizeSelection.enabled,
        prize_entries_param: prizeSelection.entries
      })
    : await supabase.rpc("create_lobby_secure", baseParams);

  if (error) throw error;
  const created = lobbyFromRpcRow(firstLobbyRpcRow(data as LobbyRpcRow[] | null));
  if (!tipsVisible) {
    const { error: visibilityError } = await supabase.rpc("set_lobby_tips_visibility", {
      lobby_id_param: created.id,
      tips_visible_param: false
    });
    if (visibilityError) throw visibilityError;
  }
  return created;
};

/**
 * Add a new tournament to an existing lobby.
 */
export const addTournamentToLobby = async (lobbyId: string, tournamentId: string) => {
  // We use the authenticated Supabase client, which will be protected by RLS
  // Only owners/admins can insert into lobby_tournaments (Policy "Owners can manage lobby tournaments")
  
  const { error } = await supabase
    .from("lobby_tournaments")
    .insert({
      lobby_id: lobbyId,
      tournament_id: tournamentId,
      status: 'active'
    });

  if (error) {
    if (error.code === '23505') return { success: true }; // UNIQUE constraint violation, already added
    console.error("Error adding tournament to lobby:", error);
    throw error;
  }
  
  return { success: true };
};

export class LobbyJoinPendingError extends Error {
  lobbyName: string;

  constructor(lobbyName: string) {
    super("Tvoje žádost o vstup čeká na schválení.");
    this.name = "LobbyJoinPendingError";
    this.lobbyName = lobbyName;
  }
}

/**
 * Join a lobby atomically. The RPC accepts only the invitation code and derives
 * the caller identity and member role from the database's current player resolver.
 */
export const joinLobbyByCode = async (joinCode: string) => {
  const { data, error } = await supabase.rpc("join_lobby_secure", {
    join_code_param: joinCode.trim().toUpperCase()
  });

  if (error) {
    if (error.code === "P0002") {
      throw new Error("Žádná lobby s tímto kódem neexistuje.");
    }
    throw error;
  }

  const row = firstLobbyRpcRow(data as LobbyRpcRow[] | null);
  if (row.membership_state === 'pending') {
    throw new LobbyJoinPendingError(row.name);
  }
  if (row.membership_state === 'removed') {
    throw new Error("Přístup do této lobby ti musí obnovit její majitel.");
  }

  return lobbyFromRpcRow(row);
};

const normalizeCommunityMember = (row: any): LobbyMember => ({
  id: String(row.id),
  user_id: String(row.user_id),
  username: String(row.username || "Tipující"),
  role: 'player',
  lobby_role: row.lobby_role === 'owner' || row.lobby_role === 'admin'
    ? row.lobby_role
    : 'member',
  membership_status: row.membership_status === 'removed' || row.membership_status === 'left'
    ? row.membership_status
    : 'active',
  avatar_emoji: row.avatar_emoji || "😀",
  avatar_bg: row.avatar_bg || "#fee2e2",
  joined_at: String(row.joined_at),
  ended_at: row.ended_at ? String(row.ended_at) : null,
  ended_by: row.ended_by ? String(row.ended_by) : null
});

const normalizeJoinRequest = (row: any): LobbyJoinRequest => ({
  id: String(row.id),
  lobby_id: String(row.lobby_id),
  user_id: String(row.user_id),
  username: String(row.username || "Tipující"),
  status: row.status === 'approved' || row.status === 'rejected' || row.status === 'cancelled'
    ? row.status
    : 'pending',
  avatar_emoji: row.avatar_emoji || "😀",
  avatar_bg: row.avatar_bg || "#fee2e2",
  created_at: String(row.created_at)
});

const normalizeHallOfFameEntry = (row: any): HallOfFameEntry => ({
  player_id: String(row.player_id),
  username: String(row.username || "Tipující"),
  avatar_emoji: row.avatar_emoji || "😀",
  avatar_bg: row.avatar_bg || "#fee2e2",
  total_points: Number(row.total_points) || 0,
  completed_tournaments_count: Number(row.completed_tournaments_count) || 0
});

export const fetchLobbyCommunity = async (lobbyId: string): Promise<LobbyCommunity> => {
  const [communityResult, hallOfFameResult] = await Promise.all([
    supabase.rpc("get_lobby_community", { lobby_id_param: lobbyId }),
    supabase.rpc("get_lobby_hall_of_fame", { lobby_id_param: lobbyId })
  ]);

  if (communityResult.error) throw communityResult.error;
  if (hallOfFameResult.error) throw hallOfFameResult.error;

  const community = communityResult.data as any;
  return {
    lobby_id: String(community?.lobby_id || lobbyId),
    join_policy: community?.join_policy === 'approval_required' ? 'approval_required' : 'open',
    viewer_role: community?.viewer_role === 'owner' ||
      community?.viewer_role === 'admin' ||
      community?.viewer_role === 'platform_admin'
      ? community.viewer_role
      : 'member',
    active_member_count: Number(community?.active_member_count) || 0,
    members: Array.isArray(community?.members)
      ? community.members.map(normalizeCommunityMember)
      : [],
    pending_requests: Array.isArray(community?.pending_requests)
      ? community.pending_requests.map(normalizeJoinRequest)
      : [],
    hall_of_fame: (hallOfFameResult.data || []).map(normalizeHallOfFameEntry)
  };
};

const runMembershipLifecycleRpc = async (
  functionName: "leave_lobby_secure" | "remove_lobby_member_secure" | "restore_lobby_member_secure",
  args: Record<string, string>
) => {
  const { data, error } = await supabase.rpc(functionName, args);
  if (error) throw new Error(error.message || "Membership operation failed.");
  return String(data || "");
};

export const leaveLobby = (lobbyId: string) => (
  runMembershipLifecycleRpc("leave_lobby_secure", {
    lobby_id_param: lobbyId
  })
);

export const removeLobbyMember = (lobbyId: string, memberId: string) => (
  runMembershipLifecycleRpc("remove_lobby_member_secure", {
    lobby_id_param: lobbyId,
    member_id_param: memberId
  })
);

export const restoreLobbyMember = (lobbyId: string, memberId: string) => (
  runMembershipLifecycleRpc("restore_lobby_member_secure", {
    lobby_id_param: lobbyId,
    member_id_param: memberId
  })
);

export const setLobbyJoinPolicy = async (
  lobbyId: string,
  joinPolicy: 'open' | 'approval_required'
) => {
  const { data, error } = await supabase.rpc("set_lobby_join_policy", {
    lobby_id_param: lobbyId,
    join_policy_param: joinPolicy
  });
  if (error) throw new Error(error.message || "Join policy update failed.");
  return data === 'approval_required' ? 'approval_required' as const : 'open' as const;
};

export const resolveLobbyJoinRequest = async (
  requestId: string,
  decision: 'approved' | 'rejected'
) => {
  const { data, error } = await supabase.rpc("resolve_lobby_join_request", {
    request_id_param: requestId,
    decision_param: decision
  });
  if (error) throw new Error(error.message || "Join request update failed.");
  return String(data || decision);
};

export const cancelLobbyJoinRequest = async (requestId: string) => {
  const { data, error } = await supabase.rpc("cancel_lobby_join_request", {
    request_id_param: requestId
  });
  if (error) throw new Error(error.message || "Join request cancellation failed.");
  return String(data || "");
};

/**
 * Fetch matches, participants, and users predictions in a single dashboard query (FÁZE S9 & FÁZE S10)
 */
export const fetchLobbyDashboard = async (lobbyId: string, userId: string, explicitTournamentId?: string) => {
  // 1. Get lobby details with tournament actual winner and lobby_tournaments
  let lobby: any;
  let tournamentId: string;
  let lobbyName: string;
  let actualWinnerId = null;

  try {
    const { data, error: lobbyErr } = await supabase
      .from("lobbies")
      .select(`
        tournament_id,
        name,
        short_description,
        long_description,
        tournament:tournaments (
          actual_tournament_winner_id
        ),
        lobby_tournaments (
          id,
          tournament_id,
          status,
          tournament:tournaments (
            name,
            sport_id,
            status,
            actual_tournament_winner_id
          )
        )
      `)
      .eq("id", lobbyId)
      .single();

    if (lobbyErr) throw lobbyErr;
    lobby = data;
    tournamentId = explicitTournamentId || lobby.tournament_id;
    lobbyName = lobby.name;
    actualWinnerId = resolveTournamentWinnerId(tournamentId, lobby);
  } catch (err: any) {
    console.warn("fetchLobbyDashboard original query failed. Attempting fallback.", err);
    try {
      const { data, error: fbErr } = await supabase
        .from("lobbies")
        .select(`
          tournament_id,
          name,
          short_description,
          long_description,
          tournament:tournaments (
            actual_tournament_winner_id
          )
        `)
        .eq("id", lobbyId)
        .single();

      if (fbErr) throw fbErr;
      lobby = data;
      tournamentId = explicitTournamentId || lobby.tournament_id;
      lobbyName = lobby.name;
      actualWinnerId = resolveTournamentWinnerId(tournamentId, lobby);
    } catch (fallbackErr: any) {
      console.warn("fetchLobbyDashboard actual_tournament_winner_id lookup failed. Trying bare minimum.", fallbackErr);
      const { data, error: bareErr } = await supabase
        .from("lobbies")
        .select(`
          tournament_id,
          name,
          short_description,
          long_description,
          tournament:tournaments (
            name
          )
        `)
        .eq("id", lobbyId)
        .single();

      if (bareErr) throw bareErr;
      lobby = data;
      tournamentId = explicitTournamentId || lobby.tournament_id;
      lobbyName = lobby.name;
    }
  }

  // Derive active and archived tournaments
  let active_tournaments: any[] = [];
  let archived_tournaments: any[] = [];
  const lt = lobby.lobby_tournaments || [];
  
  if (lt.length > 0) {
    active_tournaments = lt.filter((t: any) => t.status === 'active');
    archived_tournaments = lt.filter((t: any) => t.status === 'archived');
  } else if (lobby.tournament_id) {
    // Fallback: use legacy tournament
    active_tournaments = [{
      lobby_id: lobbyId,
      tournament_id: lobby.tournament_id,
      status: 'active',
      tournament: lobby.tournament // Might be missing details, but that's ok for fallback
    }];
  }

  // 2. Fetch matches for this tournament
  const matches = await fetchAllSupabaseRows<any>(supabase
    .from("matches")
    .select("*")
    .eq("tournament_id", tournamentId)
    .order("start_time_utc", { ascending: true }).order('id'), 'Tournament matches');

  // 3. Fetch participants to get details like flags and full names
  const { data: participants, error: pErr } = await supabase
    .from("participants")
    .select("*");

  if (pErr) throw pErr;
  
  const participantsMap = new Map();
  participants?.forEach(p => participantsMap.set(p.id, p));

  // 4. Fetch predictions made by this user in this lobby
  const userPreds = await fetchAllSupabaseRows<any>(supabase
    .from("predictions")
    .select("*")
    .eq("lobby_id", lobbyId)
    .eq("user_id", userId).order('match_id'), 'My lobby predictions');
  const predictionsMap = new Map();
  userPreds?.forEach(p => predictionsMap.set(p.match_id, p));

  // 5. Query grouped prediction counts per match inside this lobby/tournament.
  const statsMap = await fetchPredictionCountsByMatchId(
    lobbyId,
    tournamentId,
    (matches || []).map(match => match.id)
  );

  // 6. Map matches to the expected frontend Match signature
  const formattedMatches: Match[] = (matches || []).map(m => {
    const homePart = participantsMap.get(m.home_participant_id);
    const awayPart = participantsMap.get(m.away_participant_id);
    const userPred = predictionsMap.get(m.id);

    return {
      id: m.id,
      tournament_id: m.tournament_id,
      home_team_id: m.home_participant_id,
      away_team_id: m.away_participant_id,
      start_time_utc: m.start_time_utc,
      lock_time_utc: m.lock_time_utc,
      home_score: m.home_score ?? null,
      away_score: m.away_score ?? null,
      status: m.status === "finished" ? "finished" : "scheduled",
      stage: m.stage || "Group Stage",
      home_name: homePart?.short_name || homePart?.name || m.home_participant_id.replace(/^(football|hockey)-/, '').toUpperCase(),
      home_flag: homePart?.flag_code || "⚽",
      home_logo_url: homePart?.logo_url || null,
      away_name: awayPart?.short_name || awayPart?.name || m.away_participant_id.replace(/^(football|hockey)-/, '').toUpperCase(),
      away_flag: awayPart?.flag_code || "⚽",
      away_logo_url: awayPart?.logo_url || null,
      predicted_home_score: userPred ? userPred.predicted_home_score : null,
      predicted_away_score: userPred ? userPred.predicted_away_score : null,
      total_predictions: statsMap.get(m.id) || 0
    };
  });

  return {
    lobbyName: lobby.name,
    lobbyShortDescription: lobby.short_description || null,
    lobbyLongDescription: lobby.long_description || null,
    tournamentId, // legacy primary tournament
    active_tournaments,
    archived_tournaments,
    matches: formattedMatches,
    participants: (participants || []).map(p => ({
      ...p,
      is_final_winner: p.id === actualWinnerId ? 1 : 0
    }))
  };
};

/**
 * Save user's prediction inside a SPECIFIC lobby (FÁZE S10)
 */
export const savePrediction = async (userId: string, lobbyId: string, matchId: string, home: number, away: number) => {
  if (!userId || !lobbyId || !matchId) throw new Error("Chybný dotaz - scházející parametry.");

  // Get match metadata needed for lock and prediction safety checks.
  const { data: match, error: mErr } = await supabase
    .from("matches")
    .select("lock_time_utc, tournament_id, stage, status, home_score, away_score")
    .eq("id", matchId)
    .single();

  if (mErr) throw mErr;
  if (!match) throw new Error("Zápas nenalezen.");

  const now = new Date();
  const lockTime = new Date(match.lock_time_utc);

  if (now >= lockTime) {
    throw new Error("Uzamčeno! Tipování pro tento zápas již vypršelo (5 min před startem).");
  }

  if (match.status === "finished" || match.home_score !== null || match.away_score !== null) {
    throw new Error("Zápas už má uložený výsledek, tip nelze změnit.");
  }

  if (home === away && isHockeyTournament(match.tournament_id)) {
    throw new Error("V hokeji není remíza povolena. Vyberte vítěze zápasu v základní době / po prodloužení!");
  }

  if (isDrawPrediction(home, away) && requiresFootballWinner(match.stage, match.tournament_id)) {
    throw new Error("V play-off nelze tipovat remízu.");
  }

  const { error: upsertErr } = await supabase
    .from("predictions")
    .upsert({
      user_id: userId,
      lobby_id: lobbyId,
      match_id: matchId,
      predicted_home_score: home,
      predicted_away_score: away
    });

  if (upsertErr) throw upsertErr;
};

/**
 * Fetch all lobby predictions for other members to expand (FÁZE S10 inside lobby)
 */
export const fetchMatchPredictions = async (lobbyId: string, matchId: string, tournamentId?: string) => {
  const { data, error } = await supabase
    .from("predictions")
    .select(`
      user_id,
      predicted_home_score,
      predicted_away_score,
      points_earned,
      profile:profiles (
        username,
        avatar_emoji,
        avatar_bg
      )
    `)
    .eq("lobby_id", lobbyId)
    .eq("match_id", matchId);

  if (error) throw error;

  // Do not decorate a pick with the player's team from another tournament.
  const { data: ltPreds, error: ltPredsErr } = tournamentId ? await supabase
    .from("longterm_predictions")
    .select("user_id, predicted_participant_id")
    .eq("lobby_id", lobbyId)
    .eq("tournament_id", tournamentId)
    .eq("prediction_type", "tournament_winner") : { data: [], error: null };

  if (ltPredsErr && ltPredsErr.code !== "PGRST205") {
    throw ltPredsErr;
  }

  const ltWinnerMap = new Map<string, string>();
  ltPreds?.forEach(p => ltWinnerMap.set(p.user_id, p.predicted_participant_id));

  const { data: participants } = await supabase.from("participants").select("id, flag_code");
  const pFlags = new Map();
  participants?.forEach(p => pFlags.set(p.id, p.flag_code));

  const result: Prediction[] = (data || []).map(p => {
    const rawProf = p.profile as any;
    const prof = Array.isArray(rawProf) ? rawProf[0] : rawProf;
    const pWinnerId = ltWinnerMap.get(p.user_id);
    return {
      player_id: p.user_id,
      match_id: matchId,
      predicted_home_score: p.predicted_home_score,
      predicted_away_score: p.predicted_away_score,
      points_earned: p.points_earned,
      username: prof?.username || "Uživatel",
      avatar_emoji: prof?.avatar_emoji || "😀",
      avatar_bg: prof?.avatar_bg || "#fee2e2",
      winner_flag: pWinnerId ? pFlags.get(pWinnerId) : undefined
    } as Prediction;
  });

  return result;
};

/**
 * Fetch Leaderboard for a lobby on-the-fly (FÁZE S12)
 */
export const fetchLobbyLeaderboard = async (
  lobbyId: string,
  tournamentId: string,
  preloadedPredictions?: Prediction[]
) => {
  // 1. Get all members of the lobby
  const { data: members, error: mErr } = await supabase
    .from("lobby_members")
    .select(`
      user_id,
      role,
      membership_status,
      profile:profiles!lobby_members_user_id_fkey (
        username,
        role,
        avatar_emoji,
        avatar_bg
      ),
      lobby:lobbies (
        owner_id
      )
    `)
    .eq("lobby_id", lobbyId)
    .in("membership_status", ["active", "left", "removed"]);

  if (mErr) throw mErr;

  // 2. Get predictions of this lobby to count earned points.
  // Deferred app loading can pass the already-loaded tournament prediction rows
  // to avoid downloading the same prediction dataset twice.
  let preds: any[];
  if (preloadedPredictions) {
    preds = preloadedPredictions.map(p => ({
      user_id: p.player_id,
      points_earned: p.points_earned,
      match_id: p.match_id,
      predicted_home_score: p.predicted_home_score,
      predicted_away_score: p.predicted_away_score,
      match: {
        home_score: (p as any).home_score,
        away_score: (p as any).away_score,
        tournament_id: (p as any).tournament_id
      }
    }));
  } else {
    const predsQuery = supabase
      .from("predictions")
      .select(`
        user_id,
        points_earned,
        match_id,
        predicted_home_score,
        predicted_away_score,
        match:matches!inner (
          home_score,
          away_score,
          tournament_id
        )
      `)
      .eq("lobby_id", lobbyId)
      .eq("match.tournament_id", tournamentId)
      .order("user_id", { ascending: true })
      .order("lobby_id", { ascending: true })
      .order("match_id", { ascending: true });

    preds = await fetchAllSupabaseRows<any>(predsQuery, "fetchLobbyLeaderboard predictions");
  }

  // 2b. Get longterm predictions of this lobby to aggregate points and determine chosen winners
  const ltQuery = supabase
    .from("longterm_predictions")
    .select("user_id, predicted_participant_id, points_earned")
    .eq("lobby_id", lobbyId)
    .eq("tournament_id", tournamentId)
    .eq("prediction_type", "tournament_winner")
    .order("user_id");

  const ltPreds = await fetchAllSupabaseRows<{
    user_id: string;
    predicted_participant_id: string;
    points_earned: number | null;
  }>(ltQuery, "fetchLobbyLeaderboard winner picks");

  const ltWinnerMap = new Map<string, string>();
  const ltPointsMap = new Map<string, number>();
  ltPreds?.forEach(lp => {
    ltWinnerMap.set(lp.user_id, lp.predicted_participant_id);
    ltPointsMap.set(lp.user_id, lp.points_earned || 0);
  });

  const userPointsMap = new Map<string, { total: number; exact: number; outcome: number }>();
  preds?.forEach(p => {
    const curr = userPointsMap.get(p.user_id) || { total: 0, exact: 0, outcome: 0 };
    const rawMatch = (p as any).match;
    const match = Array.isArray(rawMatch) ? rawMatch[0] : rawMatch;
    const hasFinishedScore = match?.home_score !== null &&
      match?.away_score !== null &&
      match?.home_score !== undefined &&
      match?.away_score !== undefined;
    const classifiedPoints = hasFinishedScore
      ? calculatePoints(
          p.predicted_home_score,
          p.predicted_away_score,
          match.home_score,
          match.away_score,
          isHockeyTournament(match.tournament_id) ? "hockey" : "football"
        )
      : (p.points_earned || 0);

    // Result sync is authoritative for awarded points. Recalculation here is
    // used only to classify the prediction for the detailed breakdown.
    curr.total += p.points_earned || 0;
    if (classifiedPoints === 5) curr.exact++;
    else if (classifiedPoints > 0) curr.outcome++;
    userPointsMap.set(p.user_id, curr);
  });

  const resolved: Player[] = (members || []).map(m => {
    const rawProf = m.profile as any;
    const prof = Array.isArray(rawProf) ? rawProf[0] : rawProf;
    const rawLobby = (m as any).lobby;
    const lobby = Array.isArray(rawLobby) ? rawLobby[0] : rawLobby;
    const stats = userPointsMap.get(m.user_id) || { total: 0, exact: 0, outcome: 0 };
    const longtermPoints = ltPointsMap.get(m.user_id) || 0;

    return {
      id: m.user_id,
      username: prof?.username || "Tipující",
      role: prof?.role || "player",
      lobby_role: lobby?.owner_id === m.user_id
        ? "owner"
        : (m.role === "admin" ? "admin" : "member"),
      avatar_emoji: prof?.avatar_emoji || "😀",
      avatar_bg: prof?.avatar_bg || "#fee2e2",
      tournament_winner_id: ltWinnerMap.get(m.user_id) || undefined,
      match_points: stats.total,
      longterm_points: longtermPoints,
      total_points: stats.total + longtermPoints,
      exact_hits: stats.exact,
      outcome_hits: stats.outcome
    };
  });

  // Sort by points desc, exact hits desc, and name asc
  resolved.sort((a, b) => b.total_points! - a.total_points! || b.exact_hits! - a.exact_hits! || a.username.localeCompare(b.username));

  return resolved;
};

/**
 * Pick tournament winner in longterm_predictions
 */
export const pickTournamentWinner = async (
  userId: string,
  participantId: string,
  lobbyId?: string,
  tournamentId?: string
) => {
  const targetLobbyId = lobbyId || "global-hockey-lobby";
  const targetTournamentId = tournamentId || "fifa-world-cup-2026";

  // Lock rule: Tip na vítěze se zamyká při začátku prvního zápasu
  const { data: firstMatch, error: mErr } = await supabase
    .from("matches")
    .select("start_time_utc")
    .eq("tournament_id", targetTournamentId)
    .order("start_time_utc", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (mErr) {
    console.error("Lock validation error:", mErr);
  }

  if (firstMatch) {
    const now = new Date();
    const lockTime = new Date(firstMatch.start_time_utc);
    if (now >= lockTime) {
      throw new Error("Uzamčeno! Tipování pro vítěze turnaje vypršelo se začátkem prvního zápasu.");
    }
  }

  const { error } = await supabase
    .from("longterm_predictions")
    .upsert({
      lobby_id: targetLobbyId,
      tournament_id: targetTournamentId,
      user_id: userId,
      prediction_type: "tournament_winner",
      predicted_participant_id: participantId,
      points_earned: 0,
      updated_at: new Date().toISOString()
    }, {
      onConflict: "lobby_id,tournament_id,user_id,prediction_type"
    });

  if (error) throw error;
};

/**
 * Legacy support / Single user fetch fallback (queries first lobby user has or defaults)
 */
export const fetchAllData = async (userId: string, lobbyId?: string, tournamentId?: string) => {
  // Let's retrieve user's lobbies
  const lobbiesList = await fetchUserLobbies(userId);
  let activeLobbyId = lobbyId;

  // Do not auto-create or auto-select. If no lobbyId provided, return just the lobbies list.
  if (!activeLobbyId) {
    return {
      lobbyId: null,
      lobbyName: "",
      lobbies: lobbiesList,
      matches: [],
      teams: [],
      leaderboard: [],
      allPredictions: []
    };
  }

  // Determine targetTournamentId
  let targetTournamentId = tournamentId;
  const activeLOB = lobbiesList.find(l => l.id === activeLobbyId);
  
  if (!targetTournamentId && activeLOB) {
    const activeTournamentsInLobby = activeLOB.tournaments || [];
    const activeTournObj = activeTournamentsInLobby.find(t => t.status === 'active');
    targetTournamentId = activeTournObj?.tournament_id || activeLOB.tournament_id;
  }
  if (isMmaTournament(targetTournamentId)) {
    if (!activeLOB || !activeLOB.tournaments?.some(relation => relation.tournament_id === targetTournamentId)) {
      throw new Error('Soutěž není dostupná v této lobby.');
    }
    return { lobbyId: activeLobbyId, lobbyName: activeLOB.name, lobbies: lobbiesList,
      matches: [] as Match[], teams: [] as Team[], leaderboard: [] as Player[], allPredictions: [] as Prediction[] };
  }

  const {
    lobbyName,
    lobbyShortDescription,
    lobbyLongDescription,
    tournamentId: finalTournamentId,
    matches,
    participants
  } = await fetchLobbyDashboard(activeLobbyId!, userId, targetTournamentId);
  const hydratedLobbiesList = lobbiesList.map(lobby => (
    lobby.id === activeLobbyId
      ? {
          ...lobby,
          short_description: lobbyShortDescription ?? lobby.short_description ?? null,
          long_description: lobbyLongDescription ?? lobby.long_description ?? null
        }
      : lobby
  ));

  const formattedPreds = await fetchFormattedLobbyPredictions(
    activeLobbyId!,
    finalTournamentId,
    matches,
    "fetchAllData predictions"
  );
  const leaderboard = await fetchLobbyLeaderboard(activeLobbyId!, finalTournamentId, formattedPreds);

  // Map participants to Teams interface for compatibility in profile selection
  const teams: Team[] = participants.map(p => ({
    id: p.id,
    name: p.name,
    flag_code: p.flag_code || "🏳️",
    logo_url: p.logo_url || null,
    group_name: p.short_name || "A",
    sport_id: p.sport_id || String(p.id).split("-")[0],
    short_name: p.short_name,
    is_final_winner: p.is_final_winner
  }));

  return {
    lobbyId: activeLobbyId,
    lobbyName,
    lobbies: hydratedLobbiesList,
    matches,
    teams,
    leaderboard,
    allPredictions: formattedPreds
  };
};

const fetchFormattedLobbyPredictions = async (
  lobbyId: string,
  tournamentId: string | undefined,
  matches: Match[],
  label: string
): Promise<Prediction[]> => {
  const matchById = new Map(matches.map(match => [match.id, match]));
  const matchIds = matches
    .filter(match => !tournamentId || !match.tournament_id || match.tournament_id === tournamentId)
    .map(match => match.id);

  if (tournamentId && matchIds.length === 0) {
    return [];
  }

  let predsQuery = supabase
    .from("predictions")
    .select("user_id, lobby_id, match_id, predicted_home_score, predicted_away_score, points_earned, match:matches!inner(tournament_id)")
    .eq("lobby_id", lobbyId)
    .order("user_id", { ascending: true })
    .order("lobby_id", { ascending: true })
    .order("match_id", { ascending: true });

  if (tournamentId) {
    predsQuery = predsQuery.eq('match.tournament_id', tournamentId);
  }

  const allPreds = await fetchAllSupabaseRows<any>(predsQuery, label);

  return (allPreds || []).filter(p => matchById.has(p.match_id)).map(p => {
    const match = matchById.get(p.match_id);
    return {
      player_id: p.user_id,
      match_id: p.match_id,
      predicted_home_score: p.predicted_home_score,
      predicted_away_score: p.predicted_away_score,
      points_earned: p.points_earned,
      home_score: match?.home_score,
      away_score: match?.away_score,
      start_time_utc: match?.start_time_utc,
      tournament_id: match?.tournament_id
    } as Prediction;
  });
};

export const fetchCriticalAppData = async (userId: string, lobbyId?: string, tournamentId?: string) => {
  const lobbiesList = await fetchUserLobbies(userId);
  let activeLobbyId = lobbyId;

  if (!activeLobbyId) {
    return {
      lobbyId: null,
      lobbyName: "",
      tournamentId: null,
      lobbies: lobbiesList,
      matches: [],
      teams: []
    };
  }

  let targetTournamentId = tournamentId;
  const activeLOB = lobbiesList.find(l => l.id === activeLobbyId);

  if (!targetTournamentId && activeLOB) {
    const activeTournamentsInLobby = activeLOB.tournaments || [];
    const activeTournObj = activeTournamentsInLobby.find(t => t.status === 'active');
    targetTournamentId = activeTournObj?.tournament_id || activeLOB.tournament_id;
  }
  if (isMmaTournament(targetTournamentId)) {
    if (!activeLOB || !activeLOB.tournaments?.some(relation => relation.tournament_id === targetTournamentId)) {
      throw new Error('Soutěž není dostupná v této lobby.');
    }
    return { lobbyId: activeLobbyId, lobbyName: activeLOB.name, tournamentId: targetTournamentId,
      lobbies: lobbiesList, matches: [] as Match[], teams: [] as Team[] };
  }

  const {
    lobbyName,
    lobbyShortDescription,
    lobbyLongDescription,
    tournamentId: finalTournamentId,
    matches,
    participants
  } = await fetchLobbyDashboard(activeLobbyId, userId, targetTournamentId);

  const hydratedLobbiesList = lobbiesList.map(lobby => (
    lobby.id === activeLobbyId
      ? {
          ...lobby,
          short_description: lobbyShortDescription ?? lobby.short_description ?? null,
          long_description: lobbyLongDescription ?? lobby.long_description ?? null
        }
      : lobby
  ));

  const teams: Team[] = participants.map(p => ({
    id: p.id,
    name: p.name,
    flag_code: p.flag_code || "🏳️",
    logo_url: p.logo_url || null,
    group_name: p.short_name || "A",
    sport_id: p.sport_id || String(p.id).split("-")[0],
    short_name: p.short_name,
    is_final_winner: p.is_final_winner
  }));

  return {
    lobbyId: activeLobbyId,
    lobbyName,
    tournamentId: finalTournamentId,
    lobbies: hydratedLobbiesList,
    matches,
    teams
  };
};

export const fetchDeferredAppData = async (lobbyId: string, tournamentId: string | undefined, matches: Match[]) => {
  if (!tournamentId) throw new Error("Missing tournament context for leaderboard.");
  if (isMmaTournament(tournamentId)) return { leaderboard: [] as Player[], allPredictions: [] as Prediction[] };
  const allPredictions = await fetchFormattedLobbyPredictions(lobbyId, tournamentId, matches, "fetchDeferredAppData predictions");
  const leaderboard = await fetchLobbyLeaderboard(lobbyId, tournamentId, allPredictions);

  return {
    leaderboard,
    allPredictions
  };
};

/**
 * Admin: Update match score and recalculate points of corresponding predictions (FÁZE S11)
 */
export const updateMatchResult = async (matchId: string, homeScore: number, awayScore: number) => {
  const accessToken = await getClerkAccessToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json"
  };

  if (!accessToken) throw new Error("Chybí přihlášení uživatele.");
  headers.Authorization = `Bearer ${accessToken}`;

  const response = await fetch("/api/admin/match-result", {
    method: "POST",
    headers,
    body: JSON.stringify({
      matchId,
      homeScore,
      awayScore
    })
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || "Nepodařilo se uložit výsledek zápasu.");
  }
  return data;
};

/**
 * Admin: Declare absolute final winner of tournament
 */
export const setTournamentWinner = async (
  participantId: string,
  tournamentId: string = "fifa-world-cup-2026",
  options: { confirm?: boolean; previewOnly?: boolean } = {}
) => {
  const accessToken = await getClerkAccessToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json"
  };

  if (!accessToken) throw new Error("Chybí přihlášení uživatele.");
  headers.Authorization = `Bearer ${accessToken}`;

  const response = await fetch("/api/admin/set-tournament-winner", {
    method: "POST",
    headers,
    body: JSON.stringify({
      teamId: participantId,
      tournamentId,
      confirm: options.confirm === true,
      previewOnly: options.previewOnly === true
    })
  });

  const data = await response.json().catch(() => ({
    error: "Server nevrátil platnou JSON odpověď."
  }));
  if (!response.ok) {
    throw new Error(data.error || "Nepodařilo se uložit vítěze turnaje.");
  }
  return data;
};

/**
 * Update Lobby name (Owner only - enforced by API/app logic context)
 */
export const updateLobbyName = async (lobbyId: string, newName: string) => {
  const accessToken = await getClerkAccessToken();
  if (!accessToken) throw new Error("Chybí přihlášení uživatele.");

  const response = await fetch("/api/lobby/update-name", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`
    },
    body: JSON.stringify({ lobbyId, newName })
  });
  
  if (!response.ok) {
    const data = await response.json();
    throw new Error(data.error || "Nepodařilo se přejmenovat lobby.");
  }
};

export const updateLobbyDetails = async (
  _userId: string,
  lobbyId: string,
  name: string,
  shortDescription: string,
  longDescription: string
) => {
  const { error } = await supabase
    .from("lobbies")
    .update({
      name: name.trim(),
      short_description: shortDescription.trim() || null,
      long_description: longDescription.trim() || null
    })
    .eq("id", lobbyId);

  if (error) {
    throw new Error(error.message || "Nepodařilo se uložit nastavení lobby.");
  }
};

/**
 * Delete Lobby (Owner only - enforced by API/app logic context)
 * Attempts manual cleanup to avoid FK constraint errors if cascade is missing.
 */
export const deleteLobby = async (lobbyId: string) => {
  // 1. Delete longterm_predictions
  await supabase.from("longterm_predictions").delete().eq("lobby_id", lobbyId);
  // 2. Delete predictions
  await supabase.from("predictions").delete().eq("lobby_id", lobbyId);
  // 3. Delete lobby_tournaments
  await supabase.from("lobby_tournaments").delete().eq("lobby_id", lobbyId);
  // 4. Delete lobby itself. lobby_members is removed by the FK cascade.
  const { error } = await supabase.from("lobbies").delete().eq("id", lobbyId);
  if (error) throw error;
};
