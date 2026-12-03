import { Chess } from 'chess.js';
import type {
  AnalyzedMove,
  ClassificationCounts,
  GameAnalysisResult,
  GamePuzzle,
  MoveClassification,
  PuzzleTheme,
} from './types';
import {
  evaluateLegalMoves,
  getFenBookKey,
  getMaterialBalance,
  MATE_SCORE,
  moveToUci,
} from './engine';
import {
  calculateImpliedGameElo,
  clamp,
  cpToWinProbability,
  moveAccuracyFromWinProbLoss,
} from './ratings';

// Compact standard opening theory fingerprints (first 6 plies)
const COMMON_BOOK_FENS = new Set<string>([
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w',
  'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b',
  'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b',
  'rnbqkbnr/pppppppp/8/8/2P5/8/PP1PPPPP/RNBQKBNR b',
  'rnbqkbnr/pppppppp/8/8/8/5N2/PPPPPPPP/RNBQKB1R b',
  'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w',
  'rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w',
  'rnbqkbnr/pppp1ppp/4p3/8/4P3/8/PPPP1PPP/RNBQKBNR w',
  'rnbqkbnr/pp1ppppp/2p5/8/4P3/8/PPPP1PPP/RNBQKBNR w',
  'rnbqkbnr/ppp1pppp/8/3p4/3P4/8/PPP1PPPP/RNBQKBNR w',
  'rnbqkb1r/pppppppp/5n2/8/3P4/8/PPP1PPPP/RNBQKBNR w',
  'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b',
  'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w',
  'r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b',
  'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b',
  'rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b',
  'rnbqkbnr/ppp1pppp/8/3p4/2PP4/8/PP2PPPP/RNBQKBNR b',
]);

export function emptyClassificationCounts(): ClassificationCounts {
  return {
    brilliant: 0,
    great: 0,
    best: 0,
    excellent: 0,
    good: 0,
    book: 0,
    inaccuracy: 0,
    mistake: 0,
    blunder: 0,
    miss: 0,
  };
}

function normalizeEvalForDisplay(cp: number): number {
  if (Math.abs(cp) >= MATE_SCORE - 100) {
    return cp > 0 ? 1500 : -1500;
  }
  return clamp(cp, -1500, 1500);
}

export function classifySingleMove(params: {
  ply: number;
  fenBefore: string;
  san: string;
  uci: string;
  bestUci: string;
  bestEvalMoverCp: number;
  playedEvalMoverCp: number;
  secondBestEvalMoverCp: number | null;
  prevOppBlundered: boolean;
  materialDeltaForMover: number;
  isPieceSacrifice: boolean;
  isCheckmate: boolean;
}): { classification: MoveClassification; cpLoss: number; winProbLoss: number; note: string } {
  const {
    ply,
    fenBefore,
    san,
    uci,
    bestUci,
    bestEvalMoverCp,
    playedEvalMoverCp,
    secondBestEvalMoverCp,
    prevOppBlundered,
    isPieceSacrifice,
    isCheckmate,
  } = params;

  const bestNorm = normalizeEvalForDisplay(bestEvalMoverCp);
  const playedNorm = normalizeEvalForDisplay(playedEvalMoverCp);
  const cpLoss = Math.max(0, Math.round(bestNorm - playedNorm));

  const wpBest = cpToWinProbability(bestNorm);
  const wpPlayed = cpToWinProbability(playedNorm);
  const winProbLoss = Math.max(0, Number((wpBest - wpPlayed).toFixed(2)));

  // Book move detection for early opening theory
  if (ply <= 8 && COMMON_BOOK_FENS.has(getFenBookKey(fenBefore)) && cpLoss <= 35) {
    return {
      classification: 'book',
      cpLoss,
      winProbLoss: Math.min(winProbLoss, 2),
      note: `${san} follows established opening theory.`,
    };
  }

  // Forced checkmate played cleanly
  if (isCheckmate) {
    return {
      classification: isPieceSacrifice ? 'brilliant' : 'best',
      cpLoss: 0,
      winProbLoss: 0,
      note: isPieceSacrifice ? `${san} delivers a brilliant sacrificial checkmate!` : `${san} delivers checkmate.`,
    };
  }

  // Brilliant (!!): sound sacrifice that maintains/wins a strong position and is top choice
  if (
    isPieceSacrifice &&
    cpLoss <= 25 &&
    playedNorm >= 100 &&
    ply >= 8
  ) {
    return {
      classification: 'brilliant',
      cpLoss,
      winProbLoss,
      note: `${san} is a brilliant sacrifice that seizes decisive initiative.`,
    };
  }

  // Great (!): only move that wins or saves the position (large gap over 2nd best)
  if (
    uci === bestUci &&
    secondBestEvalMoverCp !== null &&
    bestNorm - normalizeEvalForDisplay(secondBestEvalMoverCp) >= 130 &&
    ply >= 6
  ) {
    return {
      classification: 'great',
      cpLoss: 0,
      winProbLoss: 0,
      note: `${san} is the only critical move keeping the advantage.`,
    };
  }

  // Miss: opponent just blundered and mover failed to punish a huge tactical gain
  if (prevOppBlundered && cpLoss >= 210 && bestNorm >= 180) {
    return {
      classification: 'miss',
      cpLoss,
      winProbLoss,
      note: `${san} misses an immediate tactical punishment.`,
    };
  }

  // Blunder: massive swing or missed forced mate
  if (cpLoss >= 280 || (bestEvalMoverCp >= MATE_SCORE - 100 && playedEvalMoverCp < 300)) {
    return {
      classification: 'blunder',
      cpLoss,
      winProbLoss,
      note: `${san} is a decisive blunder (${(cpLoss / 100).toFixed(1)} pawns lost).`,
    };
  }

  if (cpLoss >= 140) {
    return {
      classification: 'mistake',
      cpLoss,
      winProbLoss,
      note: `${san} is a mistake allowing counterplay.`,
    };
  }

  if (cpLoss >= 70) {
    return {
      classification: 'inaccuracy',
      cpLoss,
      winProbLoss,
      note: `${san} is slightly inaccurate.`,
    };
  }

  if (uci === bestUci || cpLoss <= 15) {
    return {
      classification: 'best',
      cpLoss,
      winProbLoss,
      note: `${san} is the engine's top move.`,
    };
  }

  if (cpLoss <= 38) {
    return {
      classification: 'excellent',
      cpLoss,
      winProbLoss,
      note: `${san} is an excellent continuation.`,
    };
  }

  return {
    classification: 'good',
    cpLoss,
    winProbLoss,
    note: `${san} is a solid practical move.`,
  };
}

/**
 * Full Stockfish-grade PGN analysis producing per-move evaluations, classifications,
 * CAPS2 accuracy %, ACPL, and implied playing Elo for both White and Black.
 */
export function analyzeGamePgn(
  pgn: string,
  options?: {
    depth?: number;
    whiteOpponentElo?: number;
    blackOpponentElo?: number;
  }
): GameAnalysisResult {
  const depth = options?.depth ?? 2;
  const loader = new Chess();
  loader.loadPgn(pgn);
  const history = loader.history({ verbose: true });

  const replay = new Chess();
  const analyzedMoves: AnalyzedMove[] = [];
  const whiteClassifications = emptyClassificationCounts();
  const blackClassifications = emptyClassificationCounts();

  let whiteAccSum = 0;
  let whiteMovesCount = 0;
  let whiteCpLossSum = 0;
  let blackAccSum = 0;
  let blackMovesCount = 0;
  let blackCpLossSum = 0;
  let prevMoveWasBlunder = false;

  for (let i = 0; i < history.length; i++) {
    const move = history[i];
    const ply = i + 1;
    const moveNumber = Math.floor(i / 2) + 1;
    const fenBefore = replay.fen();
    const color = move.color;
    const moverSign = color === 'w' ? 1 : -1;
    const uci = moveToUci(move);

    const matBefore = getMaterialBalance(replay);
    const candidates = evaluateLegalMoves(fenBefore, depth, depth >= 3 ? 3200 : 1800, uci);
    const bestCand = candidates[0];
    const secondCand = candidates.length > 1 ? candidates[1] : null;
    const playedCand = candidates.find((c) => c.uci === uci) ?? bestCand;

    replay.move(move);
    const fenAfter = replay.fen();
    const matAfter = getMaterialBalance(replay);

    // Detect tactical sacrifice: mover puts a non-pawn piece en prise (opponent can capture favorably)
    // or material stayed lower/equal after a sharp move while eval stayed strongly positive
    const moverMatDiff =
      color === 'w'
        ? (matAfter.white - matAfter.black) - (matBefore.white - matBefore.black)
        : (matAfter.black - matAfter.white) - (matBefore.black - matBefore.white);

    const oppReplies = replay.moves({ verbose: true });
    const movedPieceCanBeCaptured =
      move.piece !== 'p' &&
      oppReplies.some((r) => r.to === move.to && r.captured === move.piece);
    const isPieceSacrifice =
      (movedPieceCanBeCaptured && !move.captured) ||
      (movedPieceCanBeCaptured && move.captured === 'p') ||
      moverMatDiff <= -200;

    const bestEvalMoverCp = bestCand ? bestCand.scoreMoverCp : 0;
    const playedEvalMoverCp = playedCand ? playedCand.scoreMoverCp : 0;
    const secondBestEvalMoverCp = secondCand ? secondCand.scoreMoverCp : null;

    const { classification, cpLoss, winProbLoss, note } = classifySingleMove({
      ply,
      fenBefore,
      san: move.san,
      uci,
      bestUci: bestCand ? bestCand.uci : uci,
      bestEvalMoverCp,
      playedEvalMoverCp,
      secondBestEvalMoverCp,
      prevOppBlundered: prevMoveWasBlunder,
      materialDeltaForMover: moverMatDiff,
      isPieceSacrifice,
      isCheckmate: replay.isCheckmate(),
    });

    const moveAcc = moveAccuracyFromWinProbLoss(winProbLoss);

    if (color === 'w') {
      whiteClassifications[classification]++;
      whiteAccSum += moveAcc;
      whiteCpLossSum += cpLoss;
      whiteMovesCount++;
    } else {
      blackClassifications[classification]++;
      blackAccSum += moveAcc;
      blackCpLossSum += cpLoss;
      blackMovesCount++;
    }

    prevMoveWasBlunder = classification === 'blunder';

    analyzedMoves.push({
      ply,
      moveNumber,
      color,
      san: move.san,
      uci,
      fenBefore,
      fenAfter,
      bestMoveUci: bestCand ? bestCand.uci : uci,
      bestMoveSan: bestCand ? bestCand.san : move.san,
      evalBeforeCp: bestEvalMoverCp * moverSign,
      evalAfterCp: playedEvalMoverCp * moverSign,
      bestMoveEvalCp: bestEvalMoverCp * moverSign,
      secondBestEvalCp: secondBestEvalMoverCp !== null ? secondBestEvalMoverCp * moverSign : null,
      centipawnLoss: cpLoss,
      winProbLoss,
      classification,
      isMate: playedCand?.isMate ?? false,
      mateIn: playedCand?.mateIn ?? null,
      note,
    });
  }

  let result: '1-0' | '0-1' | '1/2-1/2' | '*' = '*';
  if (replay.isCheckmate()) {
    result = replay.turn() === 'w' ? '0-1' : '1-0';
  } else if (replay.isDraw() || replay.isStalemate()) {
    result = '1/2-1/2';
  } else if (pgn.includes('1-0')) {
    result = '1-0';
  } else if (pgn.includes('0-1')) {
    result = '0-1';
  } else if (pgn.includes('1/2-1/2')) {
    result = '1/2-1/2';
  }

  const whiteAccuracy = whiteMovesCount > 0 ? Number((whiteAccSum / whiteMovesCount).toFixed(1)) : 0;
  const blackAccuracy = blackMovesCount > 0 ? Number((blackAccSum / blackMovesCount).toFixed(1)) : 0;
  const whiteAvgCpLoss = whiteMovesCount > 0 ? Math.round(whiteCpLossSum / whiteMovesCount) : 0;
  const blackAvgCpLoss = blackMovesCount > 0 ? Math.round(blackCpLossSum / blackMovesCount) : 0;

  const whiteResult = result === '1-0' ? 'win' : result === '0-1' ? 'loss' : 'draw';
  const blackResult = result === '0-1' ? 'win' : result === '1-0' ? 'loss' : 'draw';

  const whiteImpliedElo = calculateImpliedGameElo({
    accuracy: whiteAccuracy,
    avgCentipawnLoss: whiteAvgCpLoss,
    opponentElo: options?.whiteOpponentElo ?? 1450,
    result: whiteResult,
    classifications: whiteClassifications,
    moveCount: whiteMovesCount,
  });

  const blackImpliedElo = calculateImpliedGameElo({
    accuracy: blackAccuracy,
    avgCentipawnLoss: blackAvgCpLoss,
    opponentElo: options?.blackOpponentElo ?? 1450,
    result: blackResult,
    classifications: blackClassifications,
    moveCount: blackMovesCount,
  });

  return {
    pgn: loader.pgn(),
    moves: analyzedMoves,
    whiteAccuracy,
    blackAccuracy,
    whiteAvgCpLoss,
    blackAvgCpLoss,
    whiteImpliedElo,
    blackImpliedElo,
    whiteClassifications,
    blackClassifications,
    result,
  };
}

/**
 * Automatically extracts Elo-rated tactical puzzles from any analyzed game's
 * checkmates, brilliant sacrifices, and high-delta winning best/great moves.
 */
export function extractPuzzlesFromAnalysis(
  analysis: GameAnalysisResult,
  meta: {
    sourceGameId: string;
    sourceUserId: string;
    sourcePlayerName: string;
  }
): GamePuzzle[] {
  const puzzles: GamePuzzle[] = [];

  for (const m of analysis.moves) {
    if (m.ply < 6) continue;

    const moverSign = m.color === 'w' ? 1 : -1;
    const bestMoverCp = m.bestMoveEvalCp * moverSign;
    const secondMoverCp = m.secondBestEvalCp !== null ? m.secondBestEvalCp * moverSign : bestMoverCp - 200;
    const gapCp = Math.max(0, Math.round(normalizeEvalForDisplay(bestMoverCp) - normalizeEvalForDisplay(secondMoverCp)));

    const isCheckmate = m.san.includes('#');
    const isBrilliant = m.classification === 'brilliant';
    const isSharpBest =
      (m.classification === 'great' || m.classification === 'best') &&
      gapCp >= 180 &&
      bestMoverCp >= 150;

    if (!isCheckmate && !isBrilliant && !isSharpBest) continue;

    let theme: PuzzleTheme = 'best_move';
    let classification: GamePuzzle['classification'] = 'best';
    let difficultyElo = 1250;

    if (isCheckmate) {
      theme = 'checkmate';
      classification = 'checkmate';
      difficultyElo = m.ply > 30 ? 1150 : 980;
      if (m.san.includes('N') || m.san.includes('B')) difficultyElo += 180;
    } else if (isBrilliant) {
      theme = 'brilliant';
      classification = 'brilliant';
      difficultyElo = clamp(1750 + Math.round(gapCp * 0.45), 1650, 2450);
    } else if (m.classification === 'great') {
      theme = 'tactical_crush';
      classification = 'great';
      difficultyElo = clamp(1420 + Math.round(gapCp * 0.35), 1300, 2150);
    } else {
      theme = 'best_move';
      classification = 'best';
      difficultyElo = clamp(1280 + Math.round(gapCp * 0.3), 1150, 1950);
    }

    // Quiet non-capture tactical moves are harder to spot
    const isQuietMove = !m.bestMoveSan.includes('x') && !m.bestMoveSan.includes('+') && !isCheckmate;
    if (isQuietMove) difficultyElo = clamp(difficultyElo + 220, 800, 2600);

    puzzles.push({
      id: `puz_${meta.sourceGameId}_${m.ply}`.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 120),
      sourceGameId: meta.sourceGameId,
      sourceUserId: meta.sourceUserId,
      sourcePlayerName: meta.sourcePlayerName.slice(0, 60),
      fen: m.fenBefore,
      solutionUci: m.bestMoveUci,
      solutionSan: m.bestMoveSan,
      sideToMove: m.color,
      theme,
      classification,
      difficultyElo,
      evalGainCp: clamp(gapCp, 0, 9999),
      attempts: 0,
      solves: 0,
      isPublished: true,
    });
  }

  // Return top 4 highest-impact distinct puzzles per game
  return puzzles
    .sort((a, b) => (b.classification === 'checkmate' ? 1 : 0) - (a.classification === 'checkmate' ? 1 : 0) || b.evalGainCp - a.evalGainCp)
    .slice(0, 4);
}
