import type { AnalyzedGameRecord, ClassificationCounts } from './types';

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Convert centipawn score (mover POV) into win probability percentage (0-100).
 * Uses the standard Lichess/Chess.com logistic curve.
 */
export function cpToWinProbability(cp: number): number {
  const clamped = clamp(cp, -1500, 1500);
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

/**
 * Convert win probability drop into per-move CAPS2-style accuracy (0-100).
 */
export function moveAccuracyFromWinProbLoss(winProbLoss: number): number {
  const loss = Math.max(0, winProbLoss);
  const acc = 103.1668 * Math.exp(-0.04354 * loss) - 3.1669;
  return clamp(Number(acc.toFixed(1)), 0, 100);
}

/**
 * Standard Elo update for a Bot based on its match results against real humans.
 * Clamped to +/-64 per match to stay synchronized with Firestore security rules.
 */
export function calculateBotEloUpdate(
  botElo: number,
  humanElo: number,
  botScore: 0 | 0.5 | 1,
  gamesVsHumans: number
): { newElo: number; delta: number } {
  const expected = 1 / (1 + Math.pow(10, (humanElo - botElo) / 400));
  const kFactor = gamesVsHumans < 15 ? 36 : gamesVsHumans < 40 ? 24 : 16;
  const rawDelta = Math.round(kFactor * (botScore - expected));
  const delta = clamp(rawDelta, -64, 64);
  const newElo = clamp(Math.round(botElo + delta), 400, 3200);
  return { newElo, delta: newElo - Math.round(botElo) };
}

/**
 * Computes the implied single-game Performance Elo based purely on chess quality:
 * move accuracy, average centipawn loss, brilliant/great/best density, blunder control,
 * and contextual calibration against the opponent's strength.
 *
 * Notice this is NOT a +8/-8 point delta — it estimates what Elo rating that
 * game's demonstrated quality implies.
 */
export function calculateImpliedGameElo(params: {
  accuracy: number;
  avgCentipawnLoss: number;
  opponentElo: number;
  result: 'win' | 'loss' | 'draw';
  classifications: ClassificationCounts;
  moveCount: number;
}): number {
  const { accuracy, avgCentipawnLoss, opponentElo, result, classifications, moveCount } = params;

  // Base implied Elo from CAPS accuracy curve (50% -> ~850, 75% -> ~1500, 90% -> ~2150, 97% -> ~2650)
  const accBase = 480 + Math.pow(clamp(accuracy, 10, 100) / 100, 2.05) * 2320;

  // Precision calibration from average centipawn loss (0 cp -> +160, 40 cp -> +40, 120 cp -> -140)
  const acplFactor = clamp(150 - avgCentipawnLoss * 2.4, -280, 160);

  // Tactical excellence & blunder discipline modifier
  const effectiveMoves = Math.max(1, moveCount);
  const tacticalBonus =
    ((classifications.brilliant * 3.0 + classifications.great * 1.8 + classifications.best * 0.45) /
      effectiveMoves) *
    180;
  const errorPenalty =
    ((classifications.blunder * 2.6 + classifications.miss * 1.4 + classifications.mistake * 0.9) /
      effectiveMoves) *
    210;

  // Opponent difficulty anchor (playing 88% against a 2100 implies higher strength than against an 800)
  const resultPerformance =
    result === 'win' ? opponentElo + 220 : result === 'draw' ? opponentElo : opponentElo - 160;

  // 72% intrinsic move quality + 28% contextual opponent performance
  const rawImplied =
    (accBase + acplFactor + tacticalBonus - errorPenalty) * 0.72 + resultPerformance * 0.28;

  return clamp(Math.round(rawImplied), 400, 3100);
}

/**
 * Computes an Account's overall Performance Elo from their analyzed games WITHOUT
 * using a traditional incremental increase/decrease ladder.
 *
 * Better games carry higher weight (demonstrated skill ceiling) combined with
 * recency weighting, so playing stronger chess directly elevates your implied
 * Performance Elo to match the level your games actually demonstrate.
 */
export function calculateAccountPerformanceElo(games: Pick<AnalyzedGameRecord, 'impliedElo' | 'playerAccuracy'>[]): {
  performanceElo: number;
  peakPerformanceElo: number;
  averageAccuracy: number;
} {
  if (games.length === 0) {
    return {
      performanceElo: 1200,
      peakPerformanceElo: 1200,
      averageAccuracy: 0,
    };
  }

  // Games are assumed newest-first; analyze up to 25 most recent games
  const window = games.slice(0, 25);
  const peakPerformanceElo = Math.max(...window.map((g) => Math.round(g.impliedElo)));
  const averageAccuracy = Number(
    (window.reduce((sum, g) => sum + g.playerAccuracy, 0) / window.length).toFixed(1)
  );

  // Quality-weighted performance: better games relative to median receive stronger
  // skill-demonstration weight (top 40% games weighted 1.85x, remaining weighted 1.0x),
  // blended with gentle recency decay.
  const sortedByElo = [...window].sort((a, b) => b.impliedElo - a.impliedElo);
  const topCutoffIdx = Math.max(1, Math.ceil(sortedByElo.length * 0.4));
  const topThreshold = sortedByElo[topCutoffIdx - 1].impliedElo;

  let weightedSum = 0;
  let totalWeight = 0;

  window.forEach((game, idx) => {
    const recencyWeight = Math.pow(0.94, idx); // newest = 1.0
    const excellenceMultiplier = game.impliedElo >= topThreshold ? 1.85 : 0.85;
    const w = recencyWeight * excellenceMultiplier;
    weightedSum += game.impliedElo * w;
    totalWeight += w;
  });

  const performanceElo = clamp(Math.round(weightedSum / Math.max(0.001, totalWeight)), 400, 3100);

  return {
    performanceElo,
    peakPerformanceElo,
    averageAccuracy,
  };
}

/**
 * Calibrates a puzzle's difficulty Elo after a solver attempts it.
 * Clamped to +/-40 per attempt to stay synchronized with Firestore security rules.
 */
export function calculatePuzzleEloUpdate(
  puzzleElo: number,
  solverElo: number,
  solved: boolean
): { newElo: number; delta: number } {
  // From the puzzle's perspective: a failed solve is a "win" for the puzzle (harder),
  // a successful solve is a "loss" for the puzzle (easier).
  const expectedPuzzleWin = 1 / (1 + Math.pow(10, (solverElo - puzzleElo) / 400));
  const actualPuzzleScore = solved ? 0 : 1;
  const kFactor = 24;
  const delta = clamp(Math.round(kFactor * (actualPuzzleScore - expectedPuzzleWin)), -40, 40);
  const newElo = clamp(Math.round(puzzleElo + delta), 600, 3000);
  return { newElo, delta: newElo - Math.round(puzzleElo) };
}
