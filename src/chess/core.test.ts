import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { chooseBotMove, evaluateLegalMoves } from './engine';
import { analyzeGamePgn, extractPuzzlesFromAnalysis } from './analysis';
import {
  calculateAccountPerformanceElo,
  calculateBotEloUpdate,
  calculateImpliedGameElo,
  calculatePuzzleEloUpdate,
} from './ratings';
import {
  adaptBotFromPlayerMove,
  createBlankAdaptiveBot,
  parsePgnCollection,
  SAMPLE_TRAINING_PGN,
  trainBotFromGames,
} from './trainer';
import { SEED_PUZZLES } from './seedData';

test('engine detects forced checkmate in 1 immediately', () => {
  // Opera Game final position: Rd8#
  const fen = '1n2kb1r/p4ppp/4q3/4p1B1/4P3/8/PPP2PPP/2KR4 w k - 0 17';
  const moves = evaluateLegalMoves(fen, 2);
  assert.ok(moves.length > 0);
  assert.equal(moves[0].san, 'Rd8#');
  assert.equal(moves[0].isMate, true);
  assert.equal(moves[0].mateIn, 1);
});

test('all seed puzzles have legal FENs and exact legal solution moves', () => {
  for (const puz of SEED_PUZZLES) {
    const chess = new Chess(puz.fen);
    const from = puz.solutionUci.slice(0, 2);
    const to = puz.solutionUci.slice(2, 4);
    const promotion = puz.solutionUci.slice(4, 5) || undefined;
    const moved = chess.move({ from, to, promotion });
    assert.ok(moved, `Puzzle ${puz.id} solution ${puz.solutionUci} must be legal`);
    assert.equal(moved.san, puz.solutionSan, `Puzzle ${puz.id} SAN mismatch`);
  }
});

test('Stockfish-grade analysis computes accuracy, move classifications, implied Elo, and extracts puzzles', () => {
  // Clean White attack punishing Black's unforced blunder (3... Nf6??) with immediate checkmate
  const tacticalPgn =
    '1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0';
  const analysis = analyzeGamePgn(tacticalPgn, { depth: 2, whiteOpponentElo: 1450, blackOpponentElo: 1750 });

  assert.equal(analysis.moves.length, 7);
  assert.equal(analysis.result, '1-0');
  assert.ok(
    analysis.whiteAccuracy > analysis.blackAccuracy,
    `Winner accuracy (${analysis.whiteAccuracy}) should exceed loser accuracy (${analysis.blackAccuracy})`
  );
  assert.ok(
    analysis.whiteImpliedElo > analysis.blackImpliedElo,
    `Winner implied Elo (${analysis.whiteImpliedElo}) should exceed loser (${analysis.blackImpliedElo})`
  );
  assert.ok(analysis.blackClassifications.blunder >= 1, 'Should detect Black blunder allowing checkmate');
  assert.ok(analysis.whiteImpliedElo >= 1200 && analysis.whiteImpliedElo <= 3100);

  const puzzles = extractPuzzlesFromAnalysis(analysis, {
    sourceGameId: 'test_scholars',
    sourceUserId: 'u_1',
    sourcePlayerName: 'Tactician',
  });
  assert.ok(puzzles.length >= 1, 'Should extract at least the checkmate puzzle');
  assert.ok(
    puzzles.some((p) => p.theme === 'checkmate'),
    'Should detect checkmate puzzle'
  );
});

test('Chess.com PGN training builds opening book (<=40) and calibrated style from scratch', () => {
  const parsed = parsePgnCollection(SAMPLE_TRAINING_PGN);
  assert.equal(parsed.length, 2);

  const bot = trainBotFromGames({
    games: parsed,
    targetUsername: 'DemoPlayer',
    botName: 'Silver Club Clone',
    avatarKey: 'knight',
    ownerId: 'user_1',
    ownerName: 'Alex',
  });

  assert.equal(bot.trainingMethod, 'chesscom');
  assert.equal(bot.trainingGamesCount, 2);
  assert.ok(bot.openingBook.length > 0 && bot.openingBook.length <= 40);
  assert.ok(bot.elo >= 1400 && bot.elo <= 1800);

  // Bot should choose a legal move with effort level settings
  const chosen = chooseBotMove(
    new Chess().fen(),
    bot,
    { effortLevel: 90, compareMode: 'best' },
    1500,
    () => 0.2
  );
  assert.ok(chosen !== null);
  assert.ok(chosen.move.san.length >= 2);
});

test('Adaptive scratch bot starts blank and adapts style + opening book on live moves', () => {
  const blank = createBlankAdaptiveBot({
    name: 'Adaptive Zero',
    avatarKey: 'king',
    ownerId: 'u_2',
    ownerName: 'Jordan',
  });

  assert.equal(blank.adaptiveMovesLearned, 0);
  assert.equal(blank.openingBook.length, 0);

  const chess = new Chess();
  const fenBefore = chess.fen();
  const m = chess.move('e4');
  assert.ok(m);

  const { updatedBot, adaptationSummary } = adaptBotFromPlayerMove(blank, {
    fenBeforeMove: fenBefore,
    moveSan: m.san,
    toSquare: m.to,
    piece: m.piece,
    isCapture: Boolean(m.captured),
    ply: 1,
  });

  assert.equal(updatedBot.adaptiveMovesLearned, 1);
  assert.equal(updatedBot.openingBook.length, 1);
  assert.equal(updatedBot.openingBook[0].moveSan, 'e4');
  assert.ok(updatedBot.style.positional > blank.style.positional);
  assert.ok(adaptationSummary.includes('Book: e4'));
});

test('Bot Elo updates properly against human results and respects Firestore +/-64 bound', () => {
  const upset = calculateBotEloUpdate(1000, 2200, 1, 2);
  assert.ok(upset.delta > 0 && upset.delta <= 64);
  assert.equal(upset.newElo, 1000 + upset.delta);

  const loss = calculateBotEloUpdate(1600, 1400, 0, 20);
  assert.ok(loss.delta < 0 && loss.delta >= -64);
});

test('Account Performance Elo reflects implied quality & better games rather than incremental +/- points', () => {
  const highQualityGame = calculateImpliedGameElo({
    accuracy: 94,
    avgCentipawnLoss: 14,
    opponentElo: 1850,
    result: 'win',
    classifications: {
      brilliant: 1,
      great: 2,
      best: 10,
      excellent: 4,
      good: 1,
      book: 2,
      inaccuracy: 0,
      mistake: 0,
      blunder: 0,
      miss: 0,
    },
    moveCount: 20,
  });

  const roughGame = calculateImpliedGameElo({
    accuracy: 58,
    avgCentipawnLoss: 110,
    opponentElo: 1200,
    result: 'loss',
    classifications: {
      brilliant: 0,
      great: 0,
      best: 3,
      excellent: 2,
      good: 3,
      book: 1,
      inaccuracy: 3,
      mistake: 2,
      blunder: 3,
      miss: 1,
    },
    moveCount: 18,
  });

  assert.ok(highQualityGame > roughGame + 600);

  const perf = calculateAccountPerformanceElo([
    { impliedElo: highQualityGame, playerAccuracy: 94 },
    { impliedElo: roughGame, playerAccuracy: 58 },
  ]);

  // Because better games carry stronger skill-demonstration weight (1.85x vs 0.85x),
  // Performance Elo sits significantly above the simple arithmetic mean
  const simpleMean = Math.round((highQualityGame + roughGame) / 2);
  assert.ok(perf.performanceElo > simpleMean, 'Better games should elevate implied Performance Elo above simple mean');
  assert.equal(perf.peakPerformanceElo, highQualityGame);
});

test('Puzzle Elo calibration adjusts difficulty within +/-40 Firestore bound', () => {
  const easier = calculatePuzzleEloUpdate(1500, 1500, true);
  assert.ok(easier.delta < 0 && easier.delta >= -40);
  const harder = calculatePuzzleEloUpdate(1500, 1500, false);
  assert.ok(harder.delta > 0 && harder.delta <= 40);
});

test('Complete player emulation extracts phase Elos, error profile, named repertoires, and strategic DNA', async () => {
  const { detectOpeningName, ensureBotEmulation } = await import('./emulation');
  const { computeEffectiveBotStrength } = await import('./engine');
  const { SEED_BOTS } = await import('./seedData');

  // Verify opening recognition
  assert.equal(detectOpeningName(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']), 'Italian Game');
  assert.equal(detectOpeningName(['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4']), 'Nimzo-Indian Defense');
  assert.equal(detectOpeningName(['e4', 'c5']), 'Sicilian Defense');

  // Train from sample PGN pack and verify complete emulation extraction
  const parsed = parsePgnCollection(SAMPLE_TRAINING_PGN);
  const trained = trainBotFromGames({
    games: parsed,
    targetUsername: 'DemoPlayer',
    botName: 'Complete Clone',
    avatarKey: 'queen',
    ownerId: 'u_em',
    ownerName: 'Tester',
  });

  assert.ok(trained.emulation, 'Trained bot must have a full emulation profile');
  const em = ensureBotEmulation(trained);
  assert.ok(em.archetype.length >= 4);
  assert.ok(em.openingElo >= 600 && em.openingElo <= 2800);
  assert.ok(em.middlegameElo >= 600 && em.middlegameElo <= 2800);
  assert.ok(em.endgameElo >= 600 && em.endgameElo <= 2800);
  assert.ok(em.whiteOpenings.includes('Italian Game'), `Expected Italian Game in ${em.whiteOpenings}`);
  assert.ok(em.blackOpenings.includes('Nimzo-Indian Defense'), `Expected Nimzo-Indian in ${em.blackOpenings}`);
  assert.ok(em.strategySummary.length >= 20);

  // Exact Player Level mode honors distinct phase Elos (Sterling Positional is stronger in endgames than openings)
  const sterling = SEED_BOTS.find((b) => b.id === 'bot_seed_positional_glass')!;
  const openStrength = computeEffectiveBotStrength(
    sterling,
    { effortLevel: 65, compareMode: 'matched', emulateExactLevel: true },
    1200,
    'opening'
  );
  const endStrength = computeEffectiveBotStrength(
    sterling,
    { effortLevel: 65, compareMode: 'matched', emulateExactLevel: true },
    1200,
    'endgame'
  );
  assert.ok(
    endStrength.targetElo > openStrength.targetElo + 100,
    `Endgame Elo (${endStrength.targetElo}) should exceed opening Elo (${openStrength.targetElo}) in Exact Player Level mode`
  );

  // Verify chooseBotMove returns phase and strategic reasoning
  const decision = chooseBotMove(
    new Chess().fen(),
    trained,
    { effortLevel: 65, compareMode: 'matched', emulateExactLevel: true },
    1500,
    () => 0.1,
    []
  );
  assert.ok(decision !== null);
  assert.equal(decision.phase, 'opening');
  assert.ok(decision.reasoning.length > 0);
});

test('Adaptive bot learns both phase playing level and strategic habits live from player moves', () => {
  const blank = createBlankAdaptiveBot({
    name: 'Live Level Mirror',
    avatarKey: 'knight',
    ownerId: 'u_live',
    ownerName: 'Trainer',
  });

  // Play an Italian Game opening move sequence
  const game = new Chess();
  let currentBot = blank;
  const moves = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'];
  for (const san of moves) {
    const fenBefore = game.fen();
    const moved = game.move(san);
    assert.ok(moved);
    if (moved.color === 'w') {
      const res = adaptBotFromPlayerMove(currentBot, {
        fenBeforeMove: fenBefore,
        moveSan: moved.san,
        fromSquare: moved.from,
        toSquare: moved.to,
        piece: moved.piece,
        captured: moved.captured,
        isCapture: Boolean(moved.captured),
        ply: game.history().length,
        playerColor: 'w',
        sanHistoryAfterMove: game.history(),
      });
      currentBot = res.updatedBot;
    }
  }

  assert.equal(currentBot.adaptiveMovesLearned, 3);
  assert.ok(currentBot.emulation);
  assert.ok(
    currentBot.emulation.openingElo > blank.emulation!.openingElo,
    'Playing accurate opening moves should elevate the adaptive bot opening Elo'
  );
  assert.ok(
    currentBot.emulation.whiteOpenings.includes('Italian Game'),
    `Expected Italian Game to be recorded in adaptive White repertoire: ${currentBot.emulation.whiteOpenings}`
  );
  assert.notEqual(currentBot.emulation.archetype, 'Unshaped Blank Mirror');
});

