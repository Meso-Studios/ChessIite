import { Chess, type Move, type PieceSymbol } from 'chess.js';
import type { ChessBot, EffortSettings, GamePhase } from './types';
import { clamp } from './ratings';
import { baselineErrorProfileForElo, detectOpeningName, ensureBotEmulation } from './emulation';

export const MATE_SCORE = 100000;

export const PIECE_VALUES: Record<PieceSymbol, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 20000,
};

// PeSTO-inspired Piece-Square Tables (White POV, index 0 = a8, 63 = h1)
const PST_PAWN = [
  0, 0, 0, 0, 0, 0, 0, 0,
  55, 60, 60, 50, 50, 60, 60, 55,
  14, 14, 24, 34, 34, 24, 14, 14,
  6, 6, 12, 28, 28, 12, 6, 6,
  0, 0, 4, 24, 24, 4, 0, 0,
  5, -4, -8, 0, 0, -8, -4, 5,
  5, 10, 10, -22, -22, 10, 10, 5,
  0, 0, 0, 0, 0, 0, 0, 0,
];

const PST_KNIGHT = [
  -50, -40, -30, -30, -30, -30, -40, -50,
  -40, -20, 0, 4, 4, 0, -20, -40,
  -30, 5, 14, 18, 18, 14, 5, -30,
  -30, 6, 18, 24, 24, 18, 6, -30,
  -30, 4, 16, 22, 22, 16, 4, -30,
  -30, 5, 12, 16, 16, 12, 5, -30,
  -40, -20, 0, 5, 5, 0, -20, -40,
  -50, -40, -30, -30, -30, -30, -40, -50,
];

const PST_BISHOP = [
  -20, -10, -10, -10, -10, -10, -10, -20,
  -10, 0, 0, 0, 0, 0, 0, -10,
  -10, 4, 8, 12, 12, 8, 4, -10,
  -10, 6, 10, 14, 14, 10, 6, -10,
  -10, 2, 12, 14, 14, 12, 2, -10,
  -10, 10, 10, 10, 10, 10, 10, -10,
  -10, 6, 0, 0, 0, 0, 6, -10,
  -20, -10, -10, -10, -10, -10, -10, -20,
];

const PST_ROOK = [
  0, 0, 2, 4, 4, 2, 0, 0,
  8, 14, 14, 14, 14, 14, 14, 8,
  -4, 0, 0, 0, 0, 0, 0, -4,
  -4, 0, 0, 0, 0, 0, 0, -4,
  -4, 0, 0, 0, 0, 0, 0, -4,
  -4, 0, 0, 0, 0, 0, 0, -4,
  -4, 0, 0, 0, 0, 0, 0, -4,
  0, 0, 4, 10, 10, 4, 0, 0,
];

const PST_QUEEN = [
  -20, -10, -10, -5, -5, -10, -10, -20,
  -10, 0, 0, 0, 0, 0, 0, -10,
  -10, 0, 6, 6, 6, 6, 0, -10,
  -5, 0, 6, 8, 8, 6, 0, -5,
  0, 0, 6, 8, 8, 6, 0, -5,
  -10, 5, 6, 6, 6, 6, 0, -10,
  -10, 0, 4, 0, 0, 0, 0, -10,
  -20, -10, -10, -5, -5, -10, -10, -20,
];

const PST_KING_MG = [
  -30, -40, -40, -50, -50, -40, -40, -30,
  -30, -40, -40, -50, -50, -40, -40, -30,
  -30, -40, -40, -50, -50, -40, -40, -30,
  -30, -40, -40, -50, -50, -40, -40, -30,
  -20, -30, -30, -40, -40, -30, -30, -20,
  -10, -20, -20, -20, -20, -20, -20, -10,
  20, 22, 0, 0, 0, 0, 22, 20,
  20, 32, 16, -6, -12, 10, 32, 20,
];

const PST_KING_EG = [
  -40, -30, -20, -15, -15, -20, -30, -40,
  -25, -10, 0, 5, 5, 0, -10, -25,
  -20, 0, 18, 24, 24, 18, 0, -20,
  -15, 5, 24, 32, 32, 24, 5, -15,
  -15, 5, 24, 32, 32, 24, 5, -15,
  -20, 0, 18, 24, 24, 18, 0, -20,
  -25, -10, 0, 5, 5, 0, -10, -25,
  -40, -30, -20, -15, -15, -20, -30, -40,
];

export function getFenBookKey(fen: string): string {
  const parts = fen.split(' ');
  return `${parts[0]} ${parts[1] ?? 'w'}`;
}

export function moveToUci(move: Move): string {
  return `${move.from}${move.to}${move.promotion ?? ''}`;
}

export function getMaterialBalance(chess: Chess): { white: number; black: number } {
  let white = 0;
  let black = 0;
  const board = chess.board();
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sq = board[r][c];
      if (!sq || sq.type === 'k') continue;
      if (sq.color === 'w') white += PIECE_VALUES[sq.type];
      else black += PIECE_VALUES[sq.type];
    }
  }
  return { white, black };
}

/**
 * Classifies a chess position into Opening, Middlegame, or Endgame.
 */
export function detectGamePhase(chess: Chess, plyOverride?: number): GamePhase {
  let nonPawnMaterial = 0;
  const board = chess.board();
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sq = board[r][c];
      if (!sq || sq.type === 'p' || sq.type === 'k') continue;
      nonPawnMaterial += PIECE_VALUES[sq.type];
    }
  }
  if (nonPawnMaterial <= 2600) {
    return 'endgame';
  }
  const ply =
    plyOverride ??
    Math.max(0, (chess.moveNumber() - 1) * 2 + (chess.turn() === 'b' ? 1 : 0));
  if (ply < 16 && nonPawnMaterial >= 4400) {
    return 'opening';
  }
  return 'middlegame';
}

/**
 * Ultra-fast static board evaluation (White POV, centipawns).
 * Includes material, tapered PeSTO PSTs, bishop pair, and active development bonus.
 */
export function evaluateBoardStatic(chess: Chess): number {
  const board = chess.board();
  let totalNonPawnMaterial = 0;
  let whiteBishops = 0;
  let blackBishops = 0;
  let whiteUndeveloped = 0;
  let blackUndeveloped = 0;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sq = board[r][c];
      if (!sq) continue;
      if (sq.type !== 'p' && sq.type !== 'k') {
        totalNonPawnMaterial += PIECE_VALUES[sq.type];
      }
      if (sq.type === 'b') {
        if (sq.color === 'w') whiteBishops++;
        else blackBishops++;
      }
      if ((sq.type === 'n' || sq.type === 'b') && sq.color === 'w' && r === 7) whiteUndeveloped++;
      if ((sq.type === 'n' || sq.type === 'b') && sq.color === 'b' && r === 0) blackUndeveloped++;
    }
  }

  const isEndgame = totalNonPawnMaterial <= 2600;
  let score = 0;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sq = board[r][c];
      if (!sq) continue;
      const idx = sq.color === 'w' ? r * 8 + c : (7 - r) * 8 + c;
      let pst = 0;
      switch (sq.type) {
        case 'p':
          pst = PST_PAWN[idx];
          break;
        case 'n':
          pst = PST_KNIGHT[idx];
          break;
        case 'b':
          pst = PST_BISHOP[idx];
          break;
        case 'r':
          pst = PST_ROOK[idx];
          break;
        case 'q':
          pst = PST_QUEEN[idx];
          break;
        case 'k':
          pst = isEndgame ? PST_KING_EG[idx] : PST_KING_MG[idx];
          break;
      }
      const val = PIECE_VALUES[sq.type] + pst;
      score += sq.color === 'w' ? val : -val;
    }
  }

  if (whiteBishops >= 2) score += 32;
  if (blackBishops >= 2) score -= 32;
  if (!isEndgame) {
    score -= whiteUndeveloped * 14;
    score += blackUndeveloped * 14;
  }

  return score;
}

export function evaluatePosition(chess: Chess): number {
  if (chess.inCheck() && chess.isCheckmate()) {
    return chess.turn() === 'w' ? -MATE_SCORE : MATE_SCORE;
  }
  if (chess.isDraw() || chess.isStalemate()) {
    return 0;
  }
  return evaluateBoardStatic(chess);
}

function scoreMoveOrdering(move: Move): number {
  let score = 0;
  if (move.captured) {
    score += 10 * PIECE_VALUES[move.captured] - PIECE_VALUES[move.piece];
  }
  if (move.promotion) {
    score += PIECE_VALUES[move.promotion] * 8;
  }
  if (move.san.includes('#')) {
    score += 50000;
  } else if (move.san.includes('+')) {
    score += 220;
  }
  return score;
}

interface SearchContext {
  nodes: number;
  maxNodes: number;
}

function evaluateLeafWithExchange(
  chess: Chess,
  lastMove: Move | null,
  colorSign: number
): number {
  let scoreWhite = evaluateBoardStatic(chess);
  if (lastMove && lastMove.piece !== 'k') {
    const sideToMove = chess.turn();
    const moverColor = lastMove.color;
    const targetAttackedByOpp = chess.isAttacked(lastMove.to, sideToMove);
    if (targetAttackedByOpp) {
      const targetDefendedByMover = chess.isAttacked(lastMove.to, moverColor);
      const movedVal = PIECE_VALUES[lastMove.piece];
      const penalty = targetDefendedByMover
        ? Math.round(movedVal * 0.65)
        : Math.round(movedVal * 0.92);
      scoreWhite += moverColor === 'w' ? -penalty : penalty;
    }
  }
  return scoreWhite * colorSign;
}

function negamax(
  chess: Chess,
  depth: number,
  alpha: number,
  beta: number,
  colorSign: number,
  ply: number,
  ctx: SearchContext,
  lastMove: Move | null
): number {
  ctx.nodes++;

  if (depth <= 0 || ctx.nodes >= ctx.maxNodes) {
    if (chess.inCheck() && chess.isCheckmate()) {
      return -MATE_SCORE + ply;
    }
    return evaluateLeafWithExchange(chess, lastMove, colorSign);
  }

  const moves = chess.moves({ verbose: true });
  if (moves.length === 0) {
    return chess.inCheck() ? -MATE_SCORE + ply : 0;
  }

  moves.sort((a, b) => scoreMoveOrdering(b) - scoreMoveOrdering(a));

  let best = -Infinity;
  const maxQuiet = depth === 1 ? 10 : 14;
  let quietSearched = 0;

  for (const move of moves) {
    const isForcing = Boolean(move.captured || move.promotion || move.san.includes('+'));
    if (!isForcing) {
      if (quietSearched >= maxQuiet) continue;
      quietSearched++;
    }

    chess.move(move);
    const ext = ply <= 2 && chess.inCheck() && moves.length <= 3 ? 1 : 0;
    const score = -negamax(chess, depth - 1 + ext, -beta, -alpha, -colorSign, ply + 1, ctx, move);
    chess.undo();

    if (score > best) best = score;
    if (score > alpha) alpha = score;
    if (alpha >= beta) break;
    if (ctx.nodes >= ctx.maxNodes) break;
  }
  return best === -Infinity ? evaluateLeafWithExchange(chess, lastMove, colorSign) : best;
}

export interface EvaluatedCandidate {
  move: Move;
  uci: string;
  san: string;
  scoreWhiteCp: number;
  scoreMoverCp: number;
  isMate: boolean;
  mateIn: number | null;
}

/**
 * Evaluates all legal moves from a FEN in ~10-25ms:
 * Stage 1: Instant static + O(1) hanging-piece scan across all legal moves.
 * Stage 2: Focused alpha-beta search with forced check extension on top candidates + checks + captures + focusUci.
 */
export function evaluateLegalMoves(
  fen: string,
  depth = 2,
  maxNodes = 2200,
  focusUci?: string
): EvaluatedCandidate[] {
  const chess = new Chess(fen);
  const moves = chess.moves({ verbose: true });
  if (moves.length === 0) return [];

  const turn = chess.turn();
  const moverSign = turn === 'w' ? 1 : -1;

  const shallowScores: Array<{ move: Move; uci: string; score: number }> = [];
  for (const move of moves) {
    chess.move(move);
    let score: number;
    if (move.san.includes('#')) {
      score = MATE_SCORE - 1;
    } else if (chess.inCheck() && chess.isCheckmate()) {
      score = MATE_SCORE - 1;
    } else {
      score = evaluateLeafWithExchange(chess, move, moverSign);
    }
    chess.undo();
    shallowScores.push({ move, uci: moveToUci(move), score });
  }

  shallowScores.sort((a, b) => b.score - a.score);

  const deepSet = new Set<string>();
  const deepCount = depth >= 3 ? 10 : 8;
  for (let i = 0; i < Math.min(deepCount, shallowScores.length); i++) {
    deepSet.add(shallowScores[i].uci);
  }
  for (const item of shallowScores) {
    if (item.move.san.includes('+') || item.move.captured) deepSet.add(item.uci);
    if (focusUci && item.uci === focusUci) deepSet.add(item.uci);
  }

  const perMoveBudget = Math.max(280, Math.floor(maxNodes / Math.max(1, deepSet.size)));
  const results: EvaluatedCandidate[] = [];

  for (const item of shallowScores) {
    let moverScore = item.score;

    if (depth >= 2 && deepSet.has(item.uci) && Math.abs(moverScore) < MATE_SCORE - 10) {
      chess.move(item.move);
      const inCheck = chess.inCheck();
      if (inCheck && chess.isCheckmate()) {
        moverScore = MATE_SCORE - 1;
      } else {
        const ctx: SearchContext = { nodes: 0, maxNodes: perMoveBudget };
        const checkExt = inCheck ? 1 : 0;
        moverScore = -negamax(
          chess,
          depth - 1 + checkExt,
          -MATE_SCORE - 10,
          MATE_SCORE + 10,
          -moverSign,
          1,
          ctx,
          item.move
        );
      }
      chess.undo();
    }

    const isMate = Math.abs(moverScore) >= MATE_SCORE - 100;
    let mateIn: number | null = null;
    if (isMate) {
      const plies = Math.max(1, MATE_SCORE - Math.abs(moverScore));
      mateIn = Math.ceil(plies / 2) * (moverScore > 0 ? 1 : -1);
    }

    results.push({
      move: item.move,
      uci: item.uci,
      san: item.move.san,
      scoreMoverCp: moverScore,
      scoreWhiteCp: moverScore * moverSign,
      isMate,
      mateIn,
    });
  }

  results.sort((a, b) => b.scoreMoverCp - a.scoreMoverCp);
  return results;
}

export interface EffectiveBotStrength {
  targetElo: number;
  phase: GamePhase;
  searchDepth: number;
  noiseCp: number;
  bookProbability: number;
  blunderProb: number;
  mistakeProb: number;
  inaccuracyProb: number;
  tacticalFindProb: number;
  strategyToleranceCp: number;
}

/**
 * Computes phase-calibrated effective playing Elo and authentic human error distribution
 * from a bot's full player emulation profile and the user's Effort / Skill Comparison settings.
 */
export function computeEffectiveBotStrength(
  bot: ChessBot,
  effort: EffortSettings,
  playerElo: number,
  phase: GamePhase = 'middlegame'
): EffectiveBotStrength {
  const emulation = ensureBotEmulation(bot);
  const phaseNativeElo =
    phase === 'opening'
      ? emulation.openingElo
      : phase === 'endgame'
      ? emulation.endgameElo
      : emulation.middlegameElo;
  const phaseDelta = clamp(phaseNativeElo - bot.elo, -220, 220);

  const effortScalar = clamp(effort.effortLevel, 0, 100) / 100;
  let targetElo: number;

  if (effort.emulateExactLevel) {
    // Anchor directly to the emulated player's authentic phase playing level:
    // Effort 0% = worst day (-280), 65% = exact authentic level, 100% = peak form (+140)
    if (effortScalar <= 0.65) {
      const t = effortScalar / 0.65;
      targetElo = Math.round(phaseNativeElo - 280 * (1 - t));
    } else {
      const t = (effortScalar - 0.65) / 0.35;
      targetElo = Math.round(phaseNativeElo + 140 * t);
    }
    targetElo = clamp(targetElo, 450, 2850);
  } else {
    let baseElo = bot.elo;
    switch (effort.compareMode) {
      case 'worst':
        baseElo = Math.min(bot.elo - 420, Math.max(550, playerElo - 380));
        break;
      case 'below':
        baseElo = Math.max(600, playerElo - 220);
        break;
      case 'matched':
        baseElo = playerElo;
        break;
      case 'above':
        baseElo = Math.min(2650, playerElo + 220);
        break;
      case 'best':
        baseElo = Math.max(bot.elo, playerElo + 140);
        break;
    }

    const phaseAdjustedBase = clamp(baseElo + Math.round(phaseDelta * 0.65), 480, 2800);
    const minFloor = Math.max(480, phaseAdjustedBase - 360);
    const maxCeiling = Math.min(2850, phaseAdjustedBase + 160);
    targetElo = Math.round(minFloor + (maxCeiling - minFloor) * effortScalar);
  }

  const eloBaseline = baselineErrorProfileForElo(targetElo);

  // Blend the player's measured error rates with the target Elo's baseline curve
  // In Exact Player Level mode, weight the player's measured error fingerprint heavily (0.7)
  const measuredWeight = effort.emulateExactLevel ? 0.72 : 0.42;
  const effortErrorMult = effort.emulateExactLevel
    ? clamp(1.45 - effortScalar * 0.75, 0.55, 1.65)
    : clamp(1.55 - effortScalar * 0.95, 0.45, 1.7);

  const blunderPct =
    (emulation.blunderRate * measuredWeight + eloBaseline.blunderRate * (1 - measuredWeight)) *
    effortErrorMult;
  const mistakePct =
    (emulation.mistakeRate * measuredWeight + eloBaseline.mistakeRate * (1 - measuredWeight)) *
    effortErrorMult;
  const inaccuracyPct =
    (emulation.inaccuracyRate * measuredWeight + eloBaseline.inaccuracyRate * (1 - measuredWeight)) *
    effortErrorMult;

  const blunderProb = clamp(blunderPct / 100, 0.005, 0.34);
  const mistakeProb = clamp(mistakePct / 100, 0.02, 0.30);
  const inaccuracyProb = clamp(inaccuracyPct / 100, 0.05, 0.28);

  const tacticalBlend =
    emulation.tacticalFindRate * measuredWeight + eloBaseline.tacticalFindRate * (1 - measuredWeight);
  const tacticalFindProb = clamp(
    (tacticalBlend / 100) * (0.78 + 0.32 * effortScalar),
    0.22,
    0.98
  );

  const searchDepth = targetElo >= 1700 && effortScalar >= 0.45 ? 3 : targetElo >= 1050 ? 2 : 2;
  const noiseCp = clamp(
    Math.round((2450 - targetElo) * 0.08 * (1.2 - effortScalar * 0.4)),
    6,
    180
  );
  // How wide a centipawn band around the best move the player's strategy can freely steer inside
  const strategyToleranceCp = clamp(Math.round(24 + (2300 - targetElo) * 0.032), 20, 88);

  const bookProbability = clamp(
    (bot.style.openingDepth / 100) * (0.55 + 0.45 * effortScalar),
    0.15,
    0.96
  );

  return {
    targetElo,
    phase,
    searchDepth,
    noiseCp,
    bookProbability,
    blunderProb,
    mistakeProb,
    inaccuracyProb,
    tacticalFindProb,
    strategyToleranceCp,
  };
}

interface StrategicScoringResult {
  biasCp: number;
  primaryReason: string | null;
}

/**
 * Evaluates how strongly a candidate move aligns with the emulated player's deep strategic DNA:
 * castling wing, queen trade appetite, piece exchange habits, bishop/knight preference,
 * flank pawn storms, king safety, sacrifices, and phase tendencies.
 */
function scoreMoveStrategicAlignment(
  chess: Chess,
  cand: EvaluatedCandidate,
  bot: ChessBot,
  phase: GamePhase
): StrategicScoringResult {
  const em = ensureBotEmulation(bot);
  const move = cand.move;
  const isCheck = cand.san.includes('+');
  const isCapture = Boolean(move.captured);
  const isKingsideCastle = cand.san === 'O-O';
  const isQueensideCastle = cand.san === 'O-O-O';
  const isCenterTarget = ['d4', 'd5', 'e4', 'e5', 'c4', 'c5'].includes(move.to);
  const toFile = move.to[0];
  const toRank = Number(move.to[1]);
  const isWingFile = toFile === 'a' || toFile === 'b' || toFile === 'g' || toFile === 'h';

  let bias = 0;
  let strongestSignal = 0;
  let primaryReason: string | null = null;

  const track = (delta: number, reason: string) => {
    bias += delta;
    if (Math.abs(delta) > strongestSignal && delta > 10) {
      strongestSignal = Math.abs(delta);
      primaryReason = reason;
    }
  };

  // 1. Castling strategy
  if (isKingsideCastle) {
    if (em.castlingPreference === 'kingside') {
      track(34, 'Kingside castle matching player habit');
    } else if (em.castlingPreference === 'queenside') {
      track(-18, '');
    } else if (em.castlingPreference === 'delayed') {
      track(-24, '');
    } else {
      track(16, 'Flexible castling safety');
    }
  } else if (isQueensideCastle) {
    if (em.castlingPreference === 'queenside') {
      track(42, 'Queenside castle for sharp wing play');
    } else if (em.castlingPreference === 'kingside') {
      track(-16, '');
    } else if (em.castlingPreference === 'delayed') {
      track(-20, '');
    } else {
      track(14, 'Flexible queenside castling');
    }
  }

  // 2. Queen trade tendency (huge stylistic differentiator between attackers & grinders)
  if (move.piece === 'q' && move.captured === 'q') {
    const qDelta = (em.queenTradeTendency - 50) * 1.15;
    track(
      qDelta,
      em.queenTradeTendency >= 58 ? 'Queen trade steering to preferred endgame' : ''
    );
  }

  // 3. Exchange appetite (equal trades vs keeping tension)
  if (isCapture && move.captured && move.piece !== 'q') {
    const diff = Math.abs(PIECE_VALUES[move.piece] - PIECE_VALUES[move.captured]);
    if (diff <= 30) {
      const exDelta = (em.exchangeAppetite - 50) * 0.72;
      track(
        exDelta,
        em.exchangeAppetite >= 60 ? 'Simplifying trade matching exchange style' : ''
      );
    }
  }

  // 4. Bishop vs Knight affinity (-100 = knight lover, +100 = bishop lover)
  if (Math.abs(em.bishopVsKnightBias) >= 12) {
    if (move.piece === 'b') {
      const bDelta = em.bishopVsKnightBias * 0.34;
      // If trading a beloved bishop for a knight, penalize!
      if (move.captured === 'n' && em.bishopVsKnightBias > 15) {
        track(-em.bishopVsKnightBias * 0.48, '');
      } else {
        track(bDelta, em.bishopVsKnightBias > 20 ? 'Active bishop diagonal preference' : '');
      }
    } else if (move.piece === 'n') {
      const nDelta = -em.bishopVsKnightBias * 0.34;
      if (move.captured === 'b' && em.bishopVsKnightBias < -15) {
        track(em.bishopVsKnightBias * 0.48, '');
      } else {
        track(nDelta, em.bishopVsKnightBias < -20 ? 'Knight outpost preference' : '');
      }
    }
  }

  // 5. Wing pawn storms (pushing a/b/g/h pawns forward in middlegame) & king shelter safety
  if (move.piece === 'p' && phase === 'middlegame') {
    const isForwardPush =
      (move.color === 'w' && toRank >= 4) || (move.color === 'b' && toRank <= 5);
    if (isWingFile && isForwardPush) {
      const stormDelta = (em.pawnStormRate - 45) * 0.65;
      track(stormDelta, em.pawnStormRate >= 58 ? 'Flank pawn storm matching player style' : '');
    }
    if (em.kingSafetyPriority >= 62 && (toFile === 'f' || toFile === 'g' || toFile === 'h')) {
      const ownBackRank = move.color === 'w' ? '1' : '8';
      const kingOnKingside =
        chess.get(`g${ownBackRank}` as Move['from'])?.type === 'k' ||
        chess.get(`h${ownBackRank}` as Move['from'])?.type === 'k';
      if (kingOnKingside) {
        bias -= (em.kingSafetyPriority - 50) * 0.6;
      }
    }
  }

  // 6. Sacrificial & tactical boldness
  if (isCapture && move.captured && PIECE_VALUES[move.piece] > PIECE_VALUES[move.captured] + 100) {
    // Potential sacrifice onto a contested square
    const sacDelta = (em.sacrificeAppetite - 48) * 0.7;
    track(sacDelta, em.sacrificeAppetite >= 60 ? 'Initiative sacrifice matching bold style' : '');
  }

  // 7. Aggression, tactical, positional, endgame macro weights
  if (isCheck) {
    track((bot.style.aggression - 45) * 0.72, 'Forcing check matching aggressive tempo');
  }
  if (isCapture) {
    track((bot.style.tactical - 48) * 0.45, 'Tactical strike matching sharp style');
  }
  if (isCenterTarget && phase !== 'endgame') {
    track((bot.style.positional - 45) * 0.55, 'Central control matching positional style');
  }
  if (phase === 'endgame' && (move.piece === 'k' || move.piece === 'p')) {
    track((bot.style.endgame - 45) * 0.55, 'Endgame king/pawn activation');
  }
  if (move.piece === 'q' && phase === 'opening') {
    track((bot.style.riskTolerance - 55) * 0.45, 'Early queen initiative');
  }

  return {
    biasCp: clamp(Math.round(bias), -70, 75),
    primaryReason,
  };
}

export interface BotMoveDecision {
  move: Move;
  fromBook: boolean;
  effectiveElo: number;
  phase: GamePhase;
  reasoning: string;
}

/**
 * Picks a bot's move from FEN as a complete emulation of the source player's
 * phase playing level, human error distribution, opening repertoire, and strategic DNA.
 */
export function chooseBotMove(
  fen: string,
  bot: ChessBot,
  effort: EffortSettings,
  playerElo: number,
  rng: () => number = Math.random,
  sanHistory?: string[]
): BotMoveDecision | null {
  const chess = new Chess(fen);
  const legalMoves = chess.moves({ verbose: true });
  if (legalMoves.length === 0) return null;

  const phase = detectGamePhase(chess, sanHistory?.length);
  const strength = computeEffectiveBotStrength(bot, effort, playerElo, phase);
  const emulation = ensureBotEmulation(bot);

  // 1. Opening repertoire book lookup (weighted by real frequency)
  const fenKey = getFenBookKey(fen);
  const bookEntries = bot.openingBook.filter((entry) => entry.fenKey === fenKey);
  if (bookEntries.length > 0 && rng() <= strength.bookProbability) {
    const totalWeight = bookEntries.reduce((sum, e) => sum + Math.max(1, e.count), 0);
    let pick = rng() * totalWeight;
    for (const entry of bookEntries) {
      pick -= Math.max(1, entry.count);
      if (pick <= 0) {
        const matched = legalMoves.find((m) => m.san === entry.moveSan);
        if (matched) {
          const detectedOpening = sanHistory
            ? detectOpeningName([...sanHistory, matched.san])
            : null;
          return {
            move: matched,
            fromBook: true,
            effectiveElo: strength.targetElo,
            phase,
            reasoning: detectedOpening
              ? `Repertoire book · ${detectedOpening}`
              : `Trained opening book (${entry.count}x in sample)`,
          };
        }
      }
    }
  }

  // 2. Engine evaluation of candidate moves
  const candidates = evaluateLegalMoves(
    fen,
    strength.searchDepth,
    strength.searchDepth >= 3 ? 3200 : 1800
  );
  if (candidates.length === 0) return null;

  const bestScore = candidates[0].scoreMoverCp;

  // Forced mate-in-1 detection scaled by tactical find rate
  if (candidates[0].isMate && candidates[0].mateIn === 1) {
    const mateSpotChance = clamp(strength.tacticalFindProb + 0.16, 0.35, 0.99);
    if (rng() <= mateSpotChance) {
      return {
        move: candidates[0].move,
        fromBook: false,
        effectiveElo: strength.targetElo,
        phase,
        reasoning: `${phase[0].toUpperCase()}${phase.slice(1)} · Forced checkmate spotted`,
      };
    }
  }

  // Compute strategic alignment for every candidate
  const enriched = candidates.map((cand) => {
    const cpLoss = Math.max(0, bestScore - cand.scoreMoverCp);
    const strat = scoreMoveStrategicAlignment(chess, cand, bot, phase);
    return {
      cand,
      cpLoss,
      biasCp: strat.biasCp,
      reason: strat.primaryReason,
      strategicTotal: cand.scoreMoverCp + strat.biasCp + (rng() - rng()) * (strength.noiseCp * 0.35),
    };
  });

  // 3. Authentic human error-tier roll calibrated to phase Elo & measured error rates
  const phaseLabel = `${phase[0].toUpperCase()}${phase.slice(1)}`;
  const errRoll = rng();

  // Only inject natural errors if there are multiple moves
  if (enriched.length > 1) {
    // Tier A: Blunder band (170 - 480 cp loss)
    if (errRoll < strength.blunderProb) {
      const blunderPool = enriched.filter((e) => e.cpLoss >= 160 && e.cpLoss <= 520);
      if (blunderPool.length > 0) {
        blunderPool.sort((a, b) => b.biasCp - a.biasCp);
        const pick = blunderPool[Math.floor(rng() * Math.min(3, blunderPool.length))];
        return {
          move: pick.cand.move,
          fromBook: false,
          effectiveElo: strength.targetElo,
          phase,
          reasoning: `${phaseLabel} · Human-like oversight (~${strength.targetElo} level)`,
        };
      }
    }
    // Tier B: Mistake band (85 - 185 cp loss)
    else if (errRoll < strength.blunderProb + strength.mistakeProb) {
      const mistakePool = enriched.filter((e) => e.cpLoss >= 80 && e.cpLoss <= 195);
      if (mistakePool.length > 0) {
        mistakePool.sort((a, b) => b.biasCp - a.biasCp);
        const pick = mistakePool[Math.floor(rng() * Math.min(3, mistakePool.length))];
        return {
          move: pick.cand.move,
          fromBook: false,
          effectiveElo: strength.targetElo,
          phase,
          reasoning: `${phaseLabel} · Calibrated inaccuracy (~${strength.targetElo} level)`,
        };
      }
    }
    // Tier C: Inaccuracy band (35 - 95 cp loss)
    else if (errRoll < strength.blunderProb + strength.mistakeProb + strength.inaccuracyProb) {
      const inaccPool = enriched.filter((e) => e.cpLoss >= 32 && e.cpLoss <= 105);
      if (inaccPool.length > 0) {
        inaccPool.sort((a, b) => b.biasCp - a.biasCp);
        const pick = inaccPool[Math.floor(rng() * Math.min(2, inaccPool.length))];
        return {
          move: pick.cand.move,
          fromBook: false,
          effectiveElo: strength.targetElo,
          phase,
          reasoning: pick.reason
            ? `${phaseLabel} · ${pick.reason}`
            : `${phaseLabel} · Human-style practical choice`,
        };
      }
    }
  }

  // 4. Accurate & Strategically Aligned Play:
  // Check if position has a sharp only-move tactic (best beats 2nd best by >= 145cp)
  const isSharpTactic =
    enriched.length >= 2 && enriched[0].cand.scoreMoverCp - enriched[1].cand.scoreMoverCp >= 145;
  const missesSharpTactic = isSharpTactic && rng() > strength.tacticalFindProb;

  const candidatePool = missesSharpTactic
    ? enriched.slice(1, Math.min(5, enriched.length))
    : enriched.filter((e) => e.cpLoss <= strength.strategyToleranceCp);

  const activePool = candidatePool.length > 0 ? candidatePool : [enriched[0]];
  activePool.sort((a, b) => b.strategicTotal - a.strategicTotal);

  const chosen = activePool[0];
  const reasoning = chosen.reason
    ? `${phaseLabel} · ${chosen.reason}`
    : `${phaseLabel} · ${emulation.archetype} (~${strength.targetElo})`;

  return {
    move: chosen.cand.move,
    fromBook: false,
    effectiveElo: strength.targetElo,
    phase,
    reasoning,
  };
}
