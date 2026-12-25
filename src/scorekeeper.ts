// Reusable local scorekeeper core. Chinchon ships first; a future Truco
// scorekeeper reuses players/rounds/undo/persistence shape with its own
// round rules. Pure functions only: no storage, no network, no DOM.
export type RejoinRule = "highest-active" | "limit-minus-10";
export interface ScorePlayer {
  id: string; name: string; total: number; eliminated: boolean; rejoins: number;
}
export interface ScoreRound {
  scores: Record<string, number>;
  chinchonId?: string;
  eliminatedIds: string[];
}
export interface ScorekeeperState {
  version: 1;
  game: "chinchon";
  limit: number;
  rejoinRule: RejoinRule;
  players: ScorePlayer[];
  rounds: ScoreRound[];
  events: string[];
  winnerIds: string[];
  past: string[];
}
export const CHINCHON_LIMITS = [50, 70, 100, 150] as const;
export const CHINCHON_SHORTCUTS = [-10, -5, 0, 5, 10, 15, 20, 25, 30] as const;
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 8;

const clampInt = (v: unknown, min: number, max: number, fallback: number) => {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
export const cleanName = (name: unknown, fallback: string) =>
  String(name ?? "").trim().replace(/\s+/g, " ").slice(0, 24) || fallback;

export function createScorekeeper(names = ["Player 1", "Player 2"], limit = 100): ScorekeeperState {
  const clean = names.slice(0, MAX_PLAYERS).map((n, i) => cleanName(n, `Player ${i + 1}`));
  while (clean.length < MIN_PLAYERS) clean.push(`Player ${clean.length + 1}`);
  return {
    version: 1, game: "chinchon",
    limit: clampInt(limit, 10, 500, 100),
    rejoinRule: "highest-active",
    players: clean.map((name, i) => ({ id: `p${i + 1}`, name, total: 0, eliminated: false, rejoins: 0 })),
    rounds: [], events: [], winnerIds: [], past: [],
  };
}

function snapshot(state: ScorekeeperState): ScorekeeperState {
  const { past: _past, ...core } = state;
  return { ...structuredClone(core), past: [...state.past, JSON.stringify(core)].slice(-30) };
}
export function undoScorekeeper(state: ScorekeeperState): ScorekeeperState {
  const previous = state.past[state.past.length - 1];
  if (!previous) return state;
  const core = JSON.parse(previous) as Omit<ScorekeeperState, "past">;
  return { ...core, past: state.past.slice(0, -1) };
}

export function activePlayers(state: ScorekeeperState): ScorePlayer[] {
  return state.players.filter((p) => !p.eliminated);
}

function settle(state: ScorekeeperState): void {
  const active = activePlayers(state);
  if (state.winnerIds.length) return;
  if (active.length === 1 && state.players.length > 1 && state.rounds.length > 0) {
    state.winnerIds = [active[0].id];
    state.events.push(`${active[0].name} wins: last player standing.`);
  } else if (active.length === 0 && state.players.length) {
    const best = Math.min(...state.players.map((p) => p.total));
    state.winnerIds = state.players.filter((p) => p.total === best).map((p) => p.id);
    const names = state.players.filter((p) => state.winnerIds.includes(p.id)).map((p) => p.name).join(" and ");
    state.events.push(`Everyone reached the limit. Lowest total wins: ${names} (${best}).`);
  }
}

export function addRound(
  input: ScorekeeperState,
  scores: Record<string, number>,
  chinchonId?: string,
): ScorekeeperState {
  if (input.winnerIds.length) throw new Error("Match finished. Undo or start a new match.");
  const state = snapshot(input);
  const roundScores: Record<string, number> = {};
  for (const player of state.players) {
    if (player.eliminated) continue;
    const score = clampInt(scores[player.id] ?? 0, -50, 200, 0);
    roundScores[player.id] = score;
    player.total += score;
  }
  const eliminatedIds: string[] = [];
  if (chinchonId && state.players.some((p) => p.id === chinchonId && !p.eliminated)) {
    const winner = state.players.find((p) => p.id === chinchonId)!;
    state.winnerIds = [winner.id];
    state.events.push(`${winner.name} made chinchon and wins instantly.`);
  } else {
    for (const player of state.players) {
      if (!player.eliminated && player.total >= state.limit) {
        player.eliminated = true;
        eliminatedIds.push(player.id);
        state.events.push(`${player.name} is out at ${player.total} (limit ${state.limit}).`);
      }
    }
  }
  state.rounds.push({ scores: roundScores, chinchonId: state.winnerIds.length && chinchonId ? chinchonId : undefined, eliminatedIds });
  settle(state);
  return state;
}

export function rejoinScore(state: ScorekeeperState, playerId: string): number | null {
  const player = state.players.find((p) => p.id === playerId);
  const active = activePlayers(state);
  if (!player?.eliminated || !active.length) return null;
  return state.rejoinRule === "limit-minus-10"
    ? Math.max(0, state.limit - 10)
    : Math.max(...active.map((p) => p.total));
}

export function rejoinPlayer(input: ScorekeeperState, playerId: string): ScorekeeperState {
  const score = rejoinScore(input, playerId);
  if (score === null) throw new Error("That player cannot rejoin now.");
  const state = snapshot(input);
  const player = state.players.find((p) => p.id === playerId)!;
  player.total = score;
  player.eliminated = false;
  player.rejoins += 1;
  state.winnerIds = [];
  state.events.push(`${player.name} rejoins (reenganche) at ${score}.`);
  return state;
}

export function newMatch(input: ScorekeeperState): ScorekeeperState {
  const state = snapshot(input);
  for (const p of state.players) { p.total = 0; p.eliminated = false; p.rejoins = 0; }
  state.rounds = []; state.events = []; state.winnerIds = [];
  return state;
}

export function sanitizeScorekeeper(raw: unknown): ScorekeeperState {
  if (!raw || typeof raw !== "object") return createScorekeeper();
  const r = raw as Partial<ScorekeeperState>;
  const base = createScorekeeper(
    Array.isArray(r.players) ? r.players.map((p: any) => p?.name) : undefined,
    r.limit,
  );
  if (Array.isArray(r.players)) {
    base.players = r.players.slice(0, MAX_PLAYERS).map((p: any, i: number) => ({
      id: String(p?.id || `p${i + 1}`).slice(0, 24),
      name: cleanName(p?.name, `Player ${i + 1}`),
      total: clampInt(p?.total, -500, 5000, 0),
      eliminated: Boolean(p?.eliminated),
      rejoins: clampInt(p?.rejoins, 0, 99, 0),
    }));
    if (base.players.length < MIN_PLAYERS) return createScorekeeper(undefined, r.limit);
  }
  base.rejoinRule = r.rejoinRule === "limit-minus-10" ? "limit-minus-10" : "highest-active";
  base.rounds = Array.isArray(r.rounds) ? r.rounds.slice(-200).map((round: any) => ({
    scores: Object.fromEntries(Object.entries(round?.scores ?? {}).slice(0, MAX_PLAYERS)
      .map(([k, v]) => [String(k).slice(0, 24), clampInt(v, -50, 200, 0)])),
    chinchonId: round?.chinchonId ? String(round.chinchonId).slice(0, 24) : undefined,
    eliminatedIds: Array.isArray(round?.eliminatedIds) ? round.eliminatedIds.slice(0, MAX_PLAYERS).map(String) : [],
  })) : [];
  base.events = Array.isArray(r.events) ? r.events.slice(-60).map((e) => String(e).slice(0, 160)) : [];
  base.winnerIds = Array.isArray(r.winnerIds)
    ? r.winnerIds.filter((id) => base.players.some((p) => p.id === id)).slice(0, MAX_PLAYERS)
    : [];
  base.past = Array.isArray(r.past) ? r.past.slice(-30).map((s) => String(s).slice(0, 60000)) : [];
  return base;
}
