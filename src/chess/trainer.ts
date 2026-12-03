import { Chess } from 'chess.js';
import type {
  AvatarKey,
  BotEmulationProfile,
  BotStyle,
  CastlingPreference,
  ChessBot,
  GameAnalysisResult,
  GamePhase,
  OpeningBookEntry,
} from './types';
import {
  detectGamePhase,
  evaluateLegalMoves,
  getFenBookKey,
  moveToUci,
  PIECE_VALUES,
} from './engine';
import { clamp } from './ratings';
import {
  baselineErrorProfileForElo,
  buildStrategySummary,
  classifyEmulationArchetype,
  detectOpeningName,
  ensureBotEmulation,
  sanitizeEmulationProfile,
} from './emulation';

export interface ChessComGamePayload {
  pgn: string;
  whiteUsername: string;
  blackUsername: string;
  whiteRating: number;
  blackRating: number;
}

/**
 * Fetches recent public games for a Chess.com username using the official Chess.com Public API.
 */
export async function fetchChessComGames(
  username: string,
  maxGames = 24
): Promise<{ games: ChessComGamePayload[]; normalizedUsername: string }> {
  const clean = username.trim().toLowerCase();
  if (!clean || !/^[a-z0-9_\-]{2,32}$/i.test(clean)) {
    throw new Error('Enter a valid Chess.com username (letters, numbers, underscores, or hyphens).');
  }

  const archivesRes = await fetch(
    `https://api.chess.com/pub/player/${encodeURIComponent(clean)}/games/archives`
  );
  if (archivesRes.status === 404) {
    throw new Error(`Chess.com player "${username.trim()}" was not found.`);
  }
  if (!archivesRes.ok) {
    throw new Error(`Chess.com API returned HTTP ${archivesRes.status}. Try again or paste PGN games below.`);
  }

  const archivesData = (await archivesRes.json()) as { archives?: string[] };
  const archives = archivesData.archives ?? [];
  if (archives.length === 0) {
    throw new Error(`No public game archives found for "${username.trim()}".`);
  }

  const collected: ChessComGamePayload[] = [];
  for (let i = archives.length - 1; i >= Math.max(0, archives.length - 3); i--) {
    if (collected.length >= maxGames) break;
    const monthRes = await fetch(archives[i]);
    if (!monthRes.ok) continue;
    const monthData = (await monthRes.json()) as {
      games?: Array<{
        pgn?: string;
        rules?: string;
        white?: { username?: string; rating?: number };
        black?: { username?: string; rating?: number };
      }>;
    };
    const monthGames = (monthData.games ?? []).reverse();
    for (const g of monthGames) {
      if (collected.length >= maxGames) break;
      if (g.rules && g.rules !== 'chess') continue;
      if (!g.pgn) continue;
      collected.push({
        pgn: g.pgn,
        whiteUsername: (g.white?.username ?? '').toLowerCase(),
        blackUsername: (g.black?.username ?? '').toLowerCase(),
        whiteRating: g.white?.rating ?? 1200,
        blackRating: g.black?.rating ?? 1200,
      });
    }
  }

  if (collected.length === 0) {
    throw new Error(`No standard chess games with PGN found for "${username.trim()}".`);
  }

  return { games: collected, normalizedUsername: clean };
}

/**
 * Splits a multi-game PGN text block into individual PGN strings.
 */
export function parsePgnCollection(rawText: string): ChessComGamePayload[] {
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  const chunks = trimmed.includes('[Event ')
    ? trimmed
        .split(/(?=\[Event\s+")/)
        .map((c) => c.trim())
        .filter(Boolean)
    : [trimmed];

  const results: ChessComGamePayload[] = [];
  for (const chunk of chunks) {
    const whiteMatch = chunk.match(/\[White\s+"([^"]+)"\]/);
    const blackMatch = chunk.match(/\[Black\s+"([^"]+)"\]/);
    const whiteEloMatch = chunk.match(/\[WhiteElo\s+"(\d+)"\]/);
    const blackEloMatch = chunk.match(/\[BlackElo\s+"(\d+)"\]/);
    results.push({
      pgn: chunk,
      whiteUsername: (whiteMatch?.[1] ?? '').toLowerCase(),
      blackUsername: (blackMatch?.[1] ?? '').toLowerCase(),
      whiteRating: whiteEloMatch ? Number(whiteEloMatch[1]) : 1350,
      blackRating: blackEloMatch ? Number(blackEloMatch[1]) : 1350,
    });
  }
  return results;
}

function cpLossToImpliedPhaseElo(avgCpLoss: number): number {
  // Smooth mapping: 12 ACPL -> ~2350, 28 ACPL -> ~1850, 55 ACPL -> ~1380, 100 ACPL -> ~920
  const raw = 2580 - 385 * Math.log(1 + Math.max(0, avgCpLoss) / 14);
  return clamp(Math.round(raw), 550, 2750);
}

interface SampledPosition {
  fenBefore: string;
  playedUci: string;
  phase: GamePhase;
}

/**
 * Trains a brand-new chess bot from scratch using imported Chess.com games or PGNs.
 * Performs both full-corpus strategic DNA extraction (repertoire by color, castling habits,
 * piece affinity, queen trade/exchange appetite, pawn storms, sacrifices, king safety)
 * AND engine-sampled move evaluation to measure authentic phase-specific playing levels & error rates.
 */
export function trainBotFromGames(params: {
  games: ChessComGamePayload[];
  targetUsername: string;
  botName: string;
  avatarKey: AvatarKey;
  ownerId: string;
  ownerName: string;
  botId?: string;
}): ChessBot {
  const { games, targetUsername, botName, avatarKey, ownerId, ownerName } = params;
  const target = targetUsername.trim().toLowerCase();

  const bookFreq = new Map<string, { fenKey: string; moveSan: string; count: number }>();
  const whiteOpeningFreq = new Map<string, number>();
  const blackOpeningFreq = new Map<string, number>();

  let totalTargetMoves = 0;
  let checksCount = 0;
  let capturesCount = 0;
  let equalTradeCount = 0;
  let queenTradeCount = 0;
  let queenTradeChances = 0;
  let bishopMoves = 0;
  let knightMoves = 0;
  let wingPawnStormMoves = 0;
  let sacrificeMoves = 0;
  let shelterPawnMoves = 0;
  let centerControlMoves = 0;
  let kingsideCastles = 0;
  let queensideCastles = 0;
  let uncastledGames = 0;
  let endgameMoves = 0;
  let queenEarlyMoves = 0;
  let parsedGames = 0;
  let ratingSum = 0;
  let ratingCount = 0;

  const sampledOpening: SampledPosition[] = [];
  const sampledMid: SampledPosition[] = [];
  const sampledEnd: SampledPosition[] = [];

  for (const game of games) {
    const chess = new Chess();
    try {
      chess.loadPgn(game.pgn);
    } catch {
      continue;
    }

    const history = chess.history({ verbose: true });
    if (history.length < 4) continue;
    parsedGames++;

    const trackWhite = !target || game.whiteUsername === target || game.blackUsername !== target;
    const trackBlack = !target || game.blackUsername === target;

    if (target && game.whiteUsername === target && game.whiteRating > 400) {
      ratingSum += game.whiteRating;
      ratingCount++;
    } else if (target && game.blackUsername === target && game.blackRating > 400) {
      ratingSum += game.blackRating;
      ratingCount++;
    } else if (!target) {
      ratingSum += Math.round((game.whiteRating + game.blackRating) / 2);
      ratingCount++;
    }

    // Detect opening name from game's SAN prefix
    const allSans = history.map((h) => h.san);
    const openingName = detectOpeningName(allSans.slice(0, 12));
    if (openingName) {
      if (trackWhite && !target) {
        whiteOpeningFreq.set(openingName, (whiteOpeningFreq.get(openingName) ?? 0) + 1);
      } else if (target && game.whiteUsername === target) {
        whiteOpeningFreq.set(openingName, (whiteOpeningFreq.get(openingName) ?? 0) + 1);
      }
      if (target && game.blackUsername === target) {
        blackOpeningFreq.set(openingName, (blackOpeningFreq.get(openingName) ?? 0) + 1);
      } else if (!target) {
        blackOpeningFreq.set(openingName, (blackOpeningFreq.get(openingName) ?? 0) + 1);
      }
    }

    const replay = new Chess();
    let targetCastledInGame = false;

    for (let i = 0; i < history.length; i++) {
      const m = history[i];
      const isTracked = (m.color === 'w' && trackWhite) || (m.color === 'b' && trackBlack);
      const fenBefore = replay.fen();
      const fenKey = getFenBookKey(fenBefore);
      const phase = detectGamePhase(replay, i);

      if (isTracked) {
        totalTargetMoves++;
        if (m.san.includes('+') || m.san.includes('#')) checksCount++;
        if (m.captured) {
          capturesCount++;
          const diff = Math.abs(PIECE_VALUES[m.piece] - PIECE_VALUES[m.captured]);
          if (diff <= 30) equalTradeCount++;
          if (m.piece === 'q' && m.captured === 'q') queenTradeCount++;
          if (PIECE_VALUES[m.piece] > PIECE_VALUES[m.captured] + 100) {
            sacrificeMoves++;
          }
        }
        if (m.piece === 'q' && i >= 6 && i <= 36) queenTradeChances++;
        if (m.piece === 'b') bishopMoves++;
        if (m.piece === 'n') knightMoves++;
        if (m.san === 'O-O') {
          kingsideCastles++;
          targetCastledInGame = true;
        } else if (m.san === 'O-O-O') {
          queensideCastles++;
          targetCastledInGame = true;
        }

        if (['d4', 'd5', 'e4', 'e5', 'c4', 'c5'].includes(m.to)) centerControlMoves++;
        if (i < 14 && m.piece === 'q') queenEarlyMoves++;
        if (phase === 'endgame') endgameMoves++;

        // Wing pawn pushes & king shelter moves in middlegame
        const toFile = m.to[0];
        const toRank = Number(m.to[1]);
        if (m.piece === 'p') {
          if (toFile === 'a' || toFile === 'b' || toFile === 'g' || toFile === 'h') {
            const advanced = (m.color === 'w' && toRank >= 4) || (m.color === 'b' && toRank <= 5);
            if (advanced) wingPawnStormMoves++;
          }
          if (targetCastledInGame && (toFile === 'f' || toFile === 'g' || toFile === 'h')) {
            shelterPawnMoves++;
          }
        }

        // Record opening book for first 16 plies (8 full moves)
        if (i < 16) {
          const mapKey = `${fenKey}|${m.san}`;
          const prev = bookFreq.get(mapKey);
          if (prev) {
            prev.count += 1;
          } else {
            bookFreq.set(mapKey, { fenKey, moveSan: m.san, count: 1 });
          }
        }

        // Collect evenly spaced positions across phases for real engine level measurement
        const samplePos: SampledPosition = {
          fenBefore,
          playedUci: moveToUci(m),
          phase,
        };
        if (phase === 'opening' && i >= 4 && i % 4 === 0 && sampledOpening.length < 12) {
          sampledOpening.push(samplePos);
        } else if (phase === 'middlegame' && i % 4 === 0 && sampledMid.length < 16) {
          sampledMid.push(samplePos);
        } else if (phase === 'endgame' && i % 3 === 0 && sampledEnd.length < 10) {
          sampledEnd.push(samplePos);
        }
      }

      replay.move(m);
    }

    if (!targetCastledInGame && history.length >= 20) {
      uncastledGames++;
    }
  }

  if (parsedGames === 0) {
    throw new Error('Could not parse any valid chess games from the provided source.');
  }

  // Evaluate sampled positions to measure true phase ACPL, blunder/mistake/inaccuracy rates & tactical find rate
  const phaseCpLosses: Record<GamePhase, number[]> = {
    opening: [],
    middlegame: [],
    endgame: [],
  };
  let evalBlunders = 0;
  let evalMistakes = 0;
  let evalInaccuracies = 0;
  let totalSampled = 0;
  let sharpTacticChances = 0;
  let sharpTacticsFound = 0;

  const allSamples = [...sampledOpening, ...sampledMid, ...sampledEnd];
  for (const sample of allSamples) {
    const cands = evaluateLegalMoves(sample.fenBefore, 2, 900, sample.playedUci);
    if (cands.length === 0) continue;

    const best = cands[0];
    const played = cands.find((c) => c.uci === sample.playedUci);
    if (!played) continue;

    const cpLoss = clamp(Math.max(0, best.scoreMoverCp - played.scoreMoverCp), 0, 600);
    phaseCpLosses[sample.phase].push(cpLoss);
    totalSampled++;

    if (cpLoss >= 200) evalBlunders++;
    else if (cpLoss >= 100) evalMistakes++;
    else if (cpLoss >= 50) evalInaccuracies++;

    // Sharp tactical moment: best move exceeds 2nd best by >= 145cp
    if (cands.length >= 2 && best.scoreMoverCp - cands[1].scoreMoverCp >= 145) {
      sharpTacticChances++;
      if (cpLoss <= 40) sharpTacticsFound++;
    }
  }

  const mean = (arr: number[]) =>
    arr.length > 0 ? arr.reduce((s, v) => s + v, 0) / arr.length : null;

  const allCpLosses = [
    ...phaseCpLosses.opening,
    ...phaseCpLosses.middlegame,
    ...phaseCpLosses.endgame,
  ];
  const measuredAcpl = mean(allCpLosses);
  const measuredElo = measuredAcpl !== null ? cpLossToImpliedPhaseElo(measuredAcpl) : 1350;

  // Blend Chess.com header rating (if available) with measured game strength
  const headerElo = ratingCount > 0 ? clamp(Math.round(ratingSum / ratingCount), 500, 2700) : null;
  const estimatedBaseElo =
    headerElo !== null
      ? clamp(Math.round(headerElo * 0.78 + measuredElo * 0.22), 500, 2750)
      : measuredElo;

  const baseErr = baselineErrorProfileForElo(estimatedBaseElo);

  // Phase-specific playing levels
  const computePhaseElo = (phase: GamePhase): number => {
    const phaseMean = mean(phaseCpLosses[phase]);
    if (phaseMean === null) return estimatedBaseElo;
    const rawPhaseElo = cpLossToImpliedPhaseElo(phaseMean);
    // Anchor around estimatedBaseElo while letting genuine phase strengths/weaknesses shine (+/-260)
    const anchored = estimatedBaseElo + clamp(Math.round((rawPhaseElo - measuredElo) * 0.72), -260, 260);
    return clamp(anchored, 450, 2850);
  };

  const openingElo = computePhaseElo('opening');
  const middlegameElo = computePhaseElo('middlegame');
  const endgameElo = computePhaseElo('endgame');

  const avgCentipawnLoss =
    measuredAcpl !== null
      ? clamp(Math.round(measuredAcpl * 0.65 + baseErr.avgCentipawnLoss * 0.35), 8, 220)
      : baseErr.avgCentipawnLoss;

  const blunderRate =
    totalSampled >= 6
      ? clamp(Math.round(((evalBlunders / totalSampled) * 100) * 0.6 + baseErr.blunderRate * 0.4), 1, 40)
      : baseErr.blunderRate;
  const mistakeRate =
    totalSampled >= 6
      ? clamp(Math.round(((evalMistakes / totalSampled) * 100) * 0.6 + baseErr.mistakeRate * 0.4), 2, 35)
      : baseErr.mistakeRate;
  const inaccuracyRate =
    totalSampled >= 6
      ? clamp(Math.round(((evalInaccuracies / totalSampled) * 100) * 0.6 + baseErr.inaccuracyRate * 0.4), 5, 32)
      : baseErr.inaccuracyRate;
  const tacticalFindRate =
    sharpTacticChances >= 2
      ? clamp(
          Math.round(((sharpTacticsFound / sharpTacticChances) * 100) * 0.55 + baseErr.tacticalFindRate * 0.45),
          18,
          98
        )
      : baseErr.tacticalFindRate;

  // Strategic metrics derived from full corpus
  const denom = Math.max(1, totalTargetMoves);
  const checkRate = checksCount / denom;
  const captureRate = capturesCount / denom;
  const centerRate = centerControlMoves / denom;
  const totalCastles = kingsideCastles + queensideCastles;
  const castleRate = totalCastles / Math.max(1, parsedGames);
  const endgameRate = endgameMoves / denom;
  const riskRate = queenEarlyMoves / Math.max(1, parsedGames);

  const exchangeAppetite = clamp(
    Math.round(28 + (equalTradeCount / denom) * 320 + captureRate * 95),
    12,
    94
  );
  const queenTradeTendency = clamp(
    Math.round(
      queenTradeChances > 0
        ? 24 + (queenTradeCount / Math.max(1, parsedGames)) * 68 - riskRate * 14
        : 45 + (endgameElo - openingElo) / 14
    ),
    10,
    92
  );
  const minorTotal = Math.max(1, bishopMoves + knightMoves);
  const bishopVsKnightBias = clamp(
    Math.round(((bishopMoves - knightMoves) / minorTotal) * 145),
    -85,
    85
  );
  const pawnStormRate = clamp(
    Math.round(22 + (wingPawnStormMoves / denom) * 420 + checkRate * 120),
    10,
    95
  );
  const kingSafetyPriority = clamp(
    Math.round(45 + castleRate * 34 - (shelterPawnMoves / Math.max(1, parsedGames)) * 12 - (uncastledGames / parsedGames) * 28),
    15,
    95
  );
  const sacrificeAppetite = clamp(
    Math.round(20 + (sacrificeMoves / Math.max(1, parsedGames)) * 28 + checkRate * 160),
    8,
    94
  );

  let castlingPreference: CastlingPreference = 'flexible';
  if (uncastledGames / parsedGames >= 0.45) {
    castlingPreference = 'delayed';
  } else if (queensideCastles >= 2 && queensideCastles >= kingsideCastles * 0.7) {
    castlingPreference = 'queenside';
  } else if (kingsideCastles >= queensideCastles * 2 && kingsideCastles >= 1) {
    castlingPreference = 'kingside';
  }

  const topOpenings = (map: Map<string, number>) =>
    Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([name]) => name);

  const whiteOpenings = topOpenings(whiteOpeningFreq);
  const blackOpenings = topOpenings(blackOpeningFreq);

  const style: BotStyle = {
    aggression: clamp(Math.round(32 + checkRate * 340 + pawnStormRate * 0.25 + riskRate * 12), 15, 98),
    tactical: clamp(Math.round(28 + captureRate * 185 + tacticalFindRate * 0.35 + checkRate * 100), 18, 98),
    positional: clamp(Math.round(34 + centerRate * 180 + kingSafetyPriority * 0.32), 20, 96),
    endgame: clamp(Math.round(35 + endgameRate * 150 + (endgameElo - 900) / 36), 20, 97),
    openingDepth: clamp(Math.round(28 + Math.min(40, bookFreq.size) * 1.7), 24, 96),
    riskTolerance: clamp(Math.round(24 + riskRate * 22 + sacrificeAppetite * 0.45 + pawnStormRate * 0.2), 14, 96),
    blunderTendency: clamp(Math.round(blunderRate * 2.4 + mistakeRate * 0.8), 6, 90),
  };

  const emulationCore: Omit<BotEmulationProfile, 'archetype' | 'strategySummary'> = {
    openingElo,
    middlegameElo,
    endgameElo,
    avgCentipawnLoss,
    blunderRate,
    mistakeRate,
    inaccuracyRate,
    tacticalFindRate,
    exchangeAppetite,
    queenTradeTendency,
    bishopVsKnightBias,
    pawnStormRate,
    kingSafetyPriority,
    sacrificeAppetite,
    castlingPreference,
    whiteOpenings,
    blackOpenings,
  };

  const archetype = classifyEmulationArchetype(style, emulationCore);
  const strategySummary = buildStrategySummary({ ...emulationCore, archetype }, style);
  const emulation = sanitizeEmulationProfile({
    ...emulationCore,
    archetype,
    strategySummary,
  });

  // Keep top 40 most frequent opening book lines (strictly <= 40 to match Firestore rules)
  const openingBook: OpeningBookEntry[] = Array.from(bookFreq.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 40);

  const id =
    params.botId ??
    `bot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

  return {
    id,
    ownerId,
    ownerName: ownerName.slice(0, 60),
    name: botName.trim().slice(0, 48),
    avatarKey,
    trainingMethod: 'chesscom',
    sourceUsername: targetUsername.trim().slice(0, 40),
    visibility: 'public',
    elo: estimatedBaseElo,
    gamesVsHumans: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    trainingGamesCount: parsedGames,
    adaptiveMovesLearned: totalTargetMoves,
    style,
    openingBook,
    emulation,
  };
}

/**
 * Creates a completely fresh, untrained adaptive chess bot from scratch.
 * Starts neutral (all traits 50, empty opening book, blank emulation profile) and learns
 * both your playing level and strategic habits move-by-move as you play against it.
 */
export function createBlankAdaptiveBot(params: {
  name: string;
  avatarKey: AvatarKey;
  ownerId: string;
  ownerName: string;
  botId?: string;
}): ChessBot {
  const cleanName = params.name.trim();
  if (cleanName.length < 2) {
    throw new Error('Bot name must be at least 2 characters.');
  }

  const baseErr = baselineErrorProfileForElo(1100);
  const emulation = sanitizeEmulationProfile({
    archetype: 'Unshaped Blank Mirror',
    openingElo: 1100,
    middlegameElo: 1100,
    endgameElo: 1100,
    avgCentipawnLoss: baseErr.avgCentipawnLoss,
    blunderRate: baseErr.blunderRate,
    mistakeRate: baseErr.mistakeRate,
    inaccuracyRate: baseErr.inaccuracyRate,
    tacticalFindRate: baseErr.tacticalFindRate,
    exchangeAppetite: 50,
    queenTradeTendency: 50,
    bishopVsKnightBias: 0,
    pawnStormRate: 45,
    kingSafetyPriority: 55,
    sacrificeAppetite: 40,
    castlingPreference: 'flexible',
    whiteOpenings: [],
    blackOpenings: [],
    strategySummary:
      'Blank slate with zero learned habits yet. Play games against it to imprint your exact playing level, repertoire, and strategic tendencies.',
  });

  return {
    id:
      params.botId ??
      `bot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    ownerId: params.ownerId,
    ownerName: params.ownerName.slice(0, 60),
    name: cleanName.slice(0, 48),
    avatarKey: params.avatarKey,
    trainingMethod: 'adaptive',
    sourceUsername: '',
    visibility: 'public',
    elo: 1100,
    gamesVsHumans: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    trainingGamesCount: 0,
    adaptiveMovesLearned: 0,
    style: {
      aggression: 50,
      tactical: 50,
      positional: 50,
      endgame: 50,
      openingDepth: 20,
      riskTolerance: 50,
      blunderTendency: 52,
    },
    openingBook: [],
    emulation,
  };
}

/**
 * Updates an adaptive bot's style weights, playing-level emulation (phase Elos & error profile),
 * strategic DNA, and opening book in real time based on a single move played by the human trainer.
 */
export function adaptBotFromPlayerMove(
  bot: ChessBot,
  params: {
    fenBeforeMove: string;
    moveSan: string;
    fromSquare?: string;
    toSquare: string;
    piece: string;
    captured?: string;
    isCapture: boolean;
    ply: number;
    playerColor?: 'w' | 'b';
    sanHistoryAfterMove?: string[];
  }
): { updatedBot: ChessBot; adaptationSummary: string } {
  const {
    fenBeforeMove,
    moveSan,
    fromSquare,
    toSquare,
    piece,
    captured,
    isCapture,
    ply,
    playerColor,
    sanHistoryAfterMove,
  } = params;

  const lr = Math.max(1.2, 6 / Math.sqrt(bot.adaptiveMovesLearned + 4));
  const em = ensureBotEmulation(bot);
  const nextEm: BotEmulationProfile = {
    ...em,
    whiteOpenings: [...em.whiteOpenings],
    blackOpenings: [...em.blackOpenings],
  };

  const chessBefore = new Chess(fenBeforeMove);
  const phase = detectGamePhase(chessBefore, Math.max(0, ply - 1));

  // Measure real move quality in ~8ms so the adaptive bot learns the human's true playing level!
  const playedUci = fromSquare ? `${fromSquare}${toSquare}` : undefined;
  const cands = evaluateLegalMoves(fenBeforeMove, 2, 750, playedUci);
  let moveCpLoss = 25;
  if (cands.length > 0) {
    const matched = cands.find((c) => c.san === moveSan || (playedUci && c.uci.startsWith(playedUci)));
    if (matched) {
      moveCpLoss = clamp(Math.max(0, cands[0].scoreMoverCp - matched.scoreMoverCp), 0, 500);
    }
  }

  const observedMoveElo = cpLossToImpliedPhaseElo(moveCpLoss);
  const eloAlpha = clamp(0.18 / Math.sqrt(1 + bot.adaptiveMovesLearned / 18), 0.04, 0.22);

  if (phase === 'opening') {
    nextEm.openingElo = clamp(Math.round(nextEm.openingElo * (1 - eloAlpha) + observedMoveElo * eloAlpha), 450, 2850);
  } else if (phase === 'endgame') {
    nextEm.endgameElo = clamp(Math.round(nextEm.endgameElo * (1 - eloAlpha) + observedMoveElo * eloAlpha), 450, 2850);
  } else {
    nextEm.middlegameElo = clamp(Math.round(nextEm.middlegameElo * (1 - eloAlpha) + observedMoveElo * eloAlpha), 450, 2850);
  }

  nextEm.avgCentipawnLoss = clamp(
    Math.round(nextEm.avgCentipawnLoss * (1 - eloAlpha) + moveCpLoss * eloAlpha),
    8,
    240
  );

  // Adapt error rates smoothly based on observed move accuracy
  const isBlunder = moveCpLoss >= 200;
  const isMistake = moveCpLoss >= 100 && moveCpLoss < 200;
  const isInacc = moveCpLoss >= 50 && moveCpLoss < 100;
  nextEm.blunderRate = clamp(Math.round(nextEm.blunderRate * (1 - eloAlpha) + (isBlunder ? 85 : 0) * eloAlpha), 1, 45);
  nextEm.mistakeRate = clamp(Math.round(nextEm.mistakeRate * (1 - eloAlpha) + (isMistake ? 80 : 0) * eloAlpha), 2, 40);
  nextEm.inaccuracyRate = clamp(Math.round(nextEm.inaccuracyRate * (1 - eloAlpha) + (isInacc ? 75 : 0) * eloAlpha), 4, 38);

  if (cands.length >= 2 && cands[0].scoreMoverCp - cands[1].scoreMoverCp >= 145) {
    const foundTactic = moveCpLoss <= 40;
    nextEm.tacticalFindRate = clamp(
      Math.round(nextEm.tacticalFindRate * (1 - eloAlpha * 1.4) + (foundTactic ? 100 : 15) * (eloAlpha * 1.4)),
      15,
      98
    );
  }

  const isCheck = moveSan.includes('+') || moveSan.includes('#');
  const isKingsideCastle = moveSan === 'O-O';
  const isQueensideCastle = moveSan === 'O-O-O';
  const isCastle = isKingsideCastle || isQueensideCastle;
  const isCenter = ['d4', 'd5', 'e4', 'e5', 'c4', 'c5'].includes(toSquare);
  const isQueenSortie = piece === 'q' && ply <= 16;
  const toFile = toSquare[0];
  const isWingPawn = piece === 'p' && (toFile === 'a' || toFile === 'b' || toFile === 'g' || toFile === 'h');

  const nextStyle: BotStyle = { ...bot.style };
  const signals: string[] = [];

  if (isCheck) {
    nextStyle.aggression = clamp(Math.round(nextStyle.aggression + lr * 2.2), 10, 98);
    nextStyle.tactical = clamp(Math.round(nextStyle.tactical + lr * 1.4), 10, 98);
    signals.push('Aggression +');
  }
  if (isCapture) {
    nextStyle.tactical = clamp(Math.round(nextStyle.tactical + lr * 1.8), 10, 98);
    nextStyle.riskTolerance = clamp(Math.round(nextStyle.riskTolerance + lr * 1.1), 10, 98);
    nextEm.exchangeAppetite = clamp(Math.round(nextEm.exchangeAppetite + lr * 1.6), 10, 95);
    if (piece === 'q' && captured === 'q') {
      nextEm.queenTradeTendency = clamp(Math.round(nextEm.queenTradeTendency + lr * 4.5), 10, 95);
      signals.push('Queen Trade +');
    } else if (
      captured &&
      PIECE_VALUES[piece as keyof typeof PIECE_VALUES] >
        PIECE_VALUES[captured as keyof typeof PIECE_VALUES] + 100
    ) {
      nextEm.sacrificeAppetite = clamp(Math.round(nextEm.sacrificeAppetite + lr * 3.2), 8, 95);
      signals.push('Sacrifice +');
    } else {
      signals.push('Tactics +');
    }
  } else {
    nextEm.exchangeAppetite = clamp(Math.round(nextEm.exchangeAppetite - lr * 0.25), 10, 95);
  }

  if (piece === 'b') {
    nextEm.bishopVsKnightBias = clamp(Math.round(nextEm.bishopVsKnightBias + lr * 1.5), -90, 90);
  } else if (piece === 'n') {
    nextEm.bishopVsKnightBias = clamp(Math.round(nextEm.bishopVsKnightBias - lr * 1.5), -90, 90);
  }

  if (isKingsideCastle) {
    nextEm.castlingPreference = 'kingside';
    nextEm.kingSafetyPriority = clamp(Math.round(nextEm.kingSafetyPriority + lr * 2.4), 15, 95);
    signals.push('O-O Safety');
  } else if (isQueensideCastle) {
    nextEm.castlingPreference = 'queenside';
    nextStyle.aggression = clamp(Math.round(nextStyle.aggression + lr * 1.4), 10, 98);
    signals.push('O-O-O Wing');
  }

  if (isWingPawn && phase === 'middlegame') {
    nextEm.pawnStormRate = clamp(Math.round(nextEm.pawnStormRate + lr * 2.5), 10, 95);
    signals.push('Pawn Storm +');
  }

  if (isCenter || isCastle) {
    nextStyle.positional = clamp(Math.round(nextStyle.positional + lr * 1.7), 10, 98);
    signals.push('Positional +');
  }
  if (isQueenSortie) {
    nextStyle.riskTolerance = clamp(Math.round(nextStyle.riskTolerance + lr * 2.0), 10, 98);
    nextEm.queenTradeTendency = clamp(Math.round(nextEm.queenTradeTendency - lr * 1.6), 10, 95);
    signals.push('Early Queen Attack');
  }
  if (phase === 'endgame') {
    nextStyle.endgame = clamp(Math.round(nextStyle.endgame + lr * 1.6), 10, 98);
    signals.push('Endgame +');
  }
  if (signals.length === 0) {
    nextStyle.positional = clamp(Math.round(nextStyle.positional + lr * 0.8), 10, 98);
    nextStyle.aggression = clamp(Math.round(nextStyle.aggression - lr * 0.4), 10, 98);
    signals.push('Maneuver absorbed');
  }

  nextStyle.blunderTendency = clamp(
    Math.round(nextEm.blunderRate * 2.4 + nextEm.mistakeRate * 0.8),
    8,
    88
  );

  // Update bounded opening book for first 16 plies
  let nextBook = [...bot.openingBook];
  if (ply <= 16) {
    const fenKey = getFenBookKey(fenBeforeMove);
    const existingIdx = nextBook.findIndex(
      (e) => e.fenKey === fenKey && e.moveSan === moveSan
    );
    if (existingIdx >= 0) {
      nextBook[existingIdx] = {
        ...nextBook[existingIdx],
        count: Math.min(9999, nextBook[existingIdx].count + 1),
      };
    } else {
      nextBook.push({ fenKey, moveSan, count: 1 });
    }
    nextBook.sort((a, b) => b.count - a.count);
    nextBook = nextBook.slice(0, 40);
    nextStyle.openingDepth = clamp(Math.round(22 + nextBook.length * 1.85), 20, 96);
    signals.push(`Book: ${moveSan}`);
  }

  // Record named opening into player's repertoire if detected
  if (sanHistoryAfterMove && sanHistoryAfterMove.length >= 2 && sanHistoryAfterMove.length <= 12) {
    const detected = detectOpeningName(sanHistoryAfterMove);
    if (detected) {
      const targetList = playerColor === 'b' ? nextEm.blackOpenings : nextEm.whiteOpenings;
      if (!targetList.includes(detected)) {
        targetList.unshift(detected);
        if (targetList.length > 4) targetList.pop();
      }
    }
  }

  // Refresh archetype & scouting summary once bot has learned at least 3 moves
  const learnedCount = bot.adaptiveMovesLearned + 1;
  if (learnedCount >= 3) {
    nextEm.archetype = classifyEmulationArchetype(nextStyle, nextEm);
    nextEm.strategySummary = buildStrategySummary(nextEm, nextStyle);
  }

  const sanitizedEm = sanitizeEmulationProfile(nextEm);
  signals.push(`~${observedMoveElo} ${phase}`);

  return {
    updatedBot: {
      ...bot,
      adaptiveMovesLearned: learnedCount,
      style: nextStyle,
      openingBook: nextBook,
      emulation: sanitizedEm,
    },
    adaptationSummary: signals.slice(0, 3).join(' · '),
  };
}

/**
 * Calibrates an adaptive bot's phase Elos & error profile after a full Stockfish-analyzed game
 * so the bot locks onto the human trainer's true demonstrated level.
 */
export function adaptBotFromCompletedGame(
  bot: ChessBot,
  analysis: GameAnalysisResult,
  playerColor: 'w' | 'b'
): ChessBot {
  if (bot.trainingMethod !== 'adaptive') return bot;

  const em = ensureBotEmulation(bot);
  const playerMoves = analysis.moves.filter((m) => m.color === playerColor);
  if (playerMoves.length < 3) return bot;

  const gameImpliedElo =
    playerColor === 'w' ? analysis.whiteImpliedElo : analysis.blackImpliedElo;
  const gameAcpl =
    playerColor === 'w' ? analysis.whiteAvgCpLoss : analysis.blackAvgCpLoss;
  const cls =
    playerColor === 'w' ? analysis.whiteClassifications : analysis.blackClassifications;

  const totalMoves = Math.max(1, playerMoves.length);
  const gameBlunderPct = ((cls.blunder + cls.miss) / totalMoves) * 100;
  const gameMistakePct = (cls.mistake / totalMoves) * 100;
  const gameInaccPct = (cls.inaccuracy / totalMoves) * 100;

  const weight = clamp(0.38 / Math.sqrt(1 + bot.trainingGamesCount * 0.35), 0.14, 0.38);

  const nextEm: BotEmulationProfile = {
    ...em,
    openingElo: clamp(Math.round(em.openingElo * (1 - weight) + gameImpliedElo * weight), 450, 2850),
    middlegameElo: clamp(Math.round(em.middlegameElo * (1 - weight) + gameImpliedElo * weight), 450, 2850),
    endgameElo: clamp(Math.round(em.endgameElo * (1 - weight) + gameImpliedElo * weight), 450, 2850),
    avgCentipawnLoss: clamp(Math.round(em.avgCentipawnLoss * (1 - weight) + gameAcpl * weight), 8, 240),
    blunderRate: clamp(Math.round(em.blunderRate * (1 - weight) + gameBlunderPct * weight), 1, 45),
    mistakeRate: clamp(Math.round(em.mistakeRate * (1 - weight) + gameMistakePct * weight), 2, 40),
    inaccuracyRate: clamp(Math.round(em.inaccuracyRate * (1 - weight) + gameInaccPct * weight), 4, 38),
  };

  nextEm.archetype = classifyEmulationArchetype(bot.style, nextEm);
  nextEm.strategySummary = buildStrategySummary(nextEm, bot.style);

  return {
    ...bot,
    emulation: sanitizeEmulationProfile(nextEm),
  };
}

/**
 * Sample classical PGN pack for instant testing when users want to try PGN training without typing one manually.
 */
export const SAMPLE_TRAINING_PGN = `[Event "Argentum Club Rapid"]
[White "DemoPlayer"]
[Black "ClubOpponent"]
[WhiteElo "1620"]
[BlackElo "1590"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d4 exd4 6. cxd4 Bb4+ 7. Nc3 Nxe4 8. O-O Bxc3 9. bxc3 d5 10. Ba3 dxc4 11. Re1 f5 12. Nd2 Kf7 13. Nxe4 fxe4 14. Rxe4 Bf5 15. Qf3 g6 16. g4 Qd5 17. Rae1 Kg7 18. gxf5 Qxf5 19. Rf4 Qg5+ 20. Kh1 1-0

[Event "Argentum Club Blitz"]
[White "ClubOpponent"]
[Black "DemoPlayer"]
[WhiteElo "1580"]
[BlackElo "1635"]
[Result "0-1"]

1. d4 Nf6 2. c4 e6 3. Nc3 Bb4 4. e3 O-O 5. Bd3 d5 6. Nf3 c5 7. O-O Nc6 8. a3 Bxc3 9. bxc3 dxc4 10. Bxc4 Qc7 11. Qe2 e5 12. Bb2 Bg4 13. h3 Bh5 14. g4 Bg6 15. Nh4 Rad8 16. Nxg6 hxg6 17. Rfd1 Rfe8 0-1`;
