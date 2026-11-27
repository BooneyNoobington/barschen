/** Derived information about a game state, shared by several components. */
import { type GameState, type Turn, remainingTurns } from '../../../shared/engine.ts';
import { type Contender, type Dist, bestChoice, buildModel, evaluateChoice, turnExpectation, winChances } from '../../../shared/stats.ts';

/** The turn whose dice are on the table: the current one once rolled, otherwise the previous one. */
export function displayTurn(state: GameState): Turn | null {
  const t = state.turn;
  if (t && t.rollsUsed > 0) return t;
  return state.lastTurn ?? t;
}

export function seatOfUser(state: GameState, userId: number | undefined): number {
  return userId === undefined ? -1 : state.players.findIndex((p) => p.userId === userId);
}

export function contenders(state: GameState, partial?: { seat: number; dist: Dist }): Contender[] {
  return state.players.map((p, seat) => {
    const remaining = remainingTurns(state, seat);
    if (partial && partial.seat === seat) return { total: p.total, remaining: Math.max(0, remaining - 1), partial: partial.dist, out: p.left };
    return { total: p.total, remaining, out: p.left };
  });
}

/** Distribution of the active regular turn under optimal play (null before its first roll). */
function activePartial(state: GameState): { seat: number; dist: Dist } | undefined {
  const turn = state.turn;
  if (!turn || turn.kind !== 'regular' || turn.rollsUsed === 0) return undefined;
  const model = buildModel(state.settings);
  return { seat: turn.seat, dist: evaluateChoice(model, turn, bestChoice(model, turn).choice).dist };
}

export function tableWinChances(state: GameState): number[] | null {
  if (state.status !== 'playing') return null;
  return winChances(buildModel(state.settings), contenders(state, activePartial(state)));
}

/** Expected final total of every player. */
export function projections(state: GameState): number[] {
  const model = buildModel(state.settings);
  const perTurn = turnExpectation(model);
  const partial = activePartial(state);
  return state.players.map((p, seat) => {
    const remaining = remainingTurns(state, seat);
    if (partial && partial.seat === seat) {
      let e = 0;
      for (const [v, q] of partial.dist) e += v * q;
      return p.total + e + Math.max(0, remaining - 1) * perTurn;
    }
    return p.total + remaining * perTurn;
  });
}
