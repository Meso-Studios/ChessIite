import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type PieceSymbol, type Square } from 'chess.js';
import {
  ArrowLeftRight,
  Flag,
  Lightbulb,
  Microscope,
  RotateCcw,
  Sparkles,
  Undo2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { ChessBot, EffortCompareMode, EffortSettings } from '../chess/types';
import {
  chooseBotMove,
  computeEffectiveBotStrength,
  detectGamePhase,
  evaluateLegalMoves,
} from '../chess/engine';
import { ensureBotEmulation } from '../chess/emulation';
import { adaptBotFromPlayerMove } from '../chess/trainer';
import { isSoundMuted, playMoveSound, setSoundMuted } from '../chess/sound';
import { ChessBoard, type BoardArrow } from './ChessBoard';
import { BotAvatar } from './BotAvatar';

interface PlayArenaViewProps {
  bots: ChessBot[];
  selectedBotId: string;
  onSelectBot: (botId: string) => void;
  playerName: string;
  playerPerformanceElo: number;
  effort: EffortSettings;
  onChangeEffort: (effort: EffortSettings) => void;
  onAdaptiveBotUpdate: (updatedBot: ChessBot) => void;
  onMatchFinished: (payload: {
    bot: ChessBot;
    playerColor: 'w' | 'b';
    result: 'win' | 'loss' | 'draw';
    termination: string;
    pgn: string;
    effortLevel: number;
    openAnalysisAfter: boolean;
  }) => void;
  onNavigateToBotLab: () => void;
}

const COMPARE_MODES: Array<{ id: EffortCompareMode; label: string; defaultEffort: number }> = [
  { id: 'worst', label: 'Worst', defaultEffort: 10 },
  { id: 'below', label: 'Below Me', defaultEffort: 35 },
  { id: 'matched', label: 'Matched', defaultEffort: 55 },
  { id: 'above', label: 'Above Me', defaultEffort: 80 },
  { id: 'best', label: 'Best', defaultEffort: 100 },
];

function formatPieceAffinity(bias: number): string {
  if (bias >= 25) return 'Bishop-leaning';
  if (bias <= -25) return 'Knight-leaning';
  return 'Balanced B/N';
}

function formatQueenTradeHabit(val: number): string {
  if (val >= 62) return 'Seeks Queen Trades';
  if (val <= 36) return 'Keeps Queens On';
  return 'Flexible Queens';
}

export const PlayArenaView: React.FC<PlayArenaViewProps> = ({
  bots,
  selectedBotId,
  onSelectBot,
  playerName,
  playerPerformanceElo,
  effort,
  onChangeEffort,
  onAdaptiveBotUpdate,
  onMatchFinished,
  onNavigateToBotLab,
}) => {
  const activeBot = useMemo(
    () => bots.find((b) => b.id === selectedBotId) ?? bots[0],
    [bots, selectedBotId]
  );

  const [game, setGame] = useState<Chess>(() => new Chess());
  const [fen, setFen] = useState<string>(() => new Chess().fen());
  const [playerColor, setPlayerColor] = useState<'w' | 'b'>('w');
  const [orientation, setOrientation] = useState<'w' | 'b'>('w');
  const [lastMove, setLastMove] = useState<{ from: Square; to: Square } | null>(null);
  const [hintArrow, setHintArrow] = useState<BoardArrow | null>(null);
  const [botThinking, setBotThinking] = useState(false);
  const [muted, setMuted] = useState(() => isSoundMuted());
  const [matchEnded, setMatchEnded] = useState<{
    result: 'win' | 'loss' | 'draw';
    termination: string;
  } | null>(null);
  const [lastAdaptationNote, setLastAdaptationNote] = useState<string>('');
  const [botMoveOriginNote, setBotMoveOriginNote] = useState<string>('');

  const matchRecordedRef = useRef(false);
  const activeBotRef = useRef(activeBot);
  activeBotRef.current = activeBot;

  const activeEmulation = useMemo(
    () => (activeBot ? ensureBotEmulation(activeBot) : null),
    [activeBot]
  );

  const currentPhase = useMemo(
    () => detectGamePhase(game, game.history().length),
    [fen, game]
  );

  const strengthPreview = useMemo(() => {
    if (!activeBot) return null;
    return computeEffectiveBotStrength(activeBot, effort, playerPerformanceElo, currentPhase);
  }, [activeBot, effort, playerPerformanceElo, currentPhase]);

  const movePairs = useMemo(() => {
    const history = game.history();
    const pairs: Array<{ num: number; white: string; black?: string }> = [];
    for (let i = 0; i < history.length; i += 2) {
      pairs.push({
        num: Math.floor(i / 2) + 1,
        white: history[i],
        black: history[i + 1],
      });
    }
    return pairs;
  }, [fen, game]);

  const startNewGame = (nextColor: 'w' | 'b' = playerColor) => {
    const fresh = new Chess();
    setGame(fresh);
    setFen(fresh.fen());
    setPlayerColor(nextColor);
    setOrientation(nextColor);
    setLastMove(null);
    setHintArrow(null);
    setBotThinking(false);
    setMatchEnded(null);
    setLastAdaptationNote('');
    setBotMoveOriginNote('');
    matchRecordedRef.current = false;
  };

  // Check game-over state whenever FEN changes
  const finalizeIfGameOver = (currentChess: Chess) => {
    if (!currentChess.isGameOver() || matchRecordedRef.current || !activeBotRef.current) return;

    matchRecordedRef.current = true;
    let result: 'win' | 'loss' | 'draw' = 'draw';
    let termination = 'Draw';

    if (currentChess.isCheckmate()) {
      const winnerColor = currentChess.turn() === 'w' ? 'b' : 'w';
      result = winnerColor === playerColor ? 'win' : 'loss';
      termination = 'Checkmate';
    } else if (currentChess.isStalemate()) {
      termination = 'Stalemate';
    } else if (currentChess.isThreefoldRepetition()) {
      termination = 'Repetition';
    } else if (currentChess.isInsufficientMaterial()) {
      termination = 'Insufficient Material';
    }

    setMatchEnded({ result, termination });
    playMoveSound(result === 'win' ? 'win' : 'check');

    onMatchFinished({
      bot: activeBotRef.current,
      playerColor,
      result,
      termination,
      pgn: currentChess.pgn(),
      effortLevel: effort.effortLevel,
      openAnalysisAfter: false,
    });
  };

  // Trigger bot reply automatically whenever it's the bot's turn
  useEffect(() => {
    if (!activeBot || matchEnded || game.isGameOver()) return;
    if (game.turn() === playerColor) return;

    setBotThinking(true);
    const timer = window.setTimeout(() => {
      const sanHistory = game.history();
      const chosen = chooseBotMove(
        game.fen(),
        activeBotRef.current,
        effort,
        playerPerformanceElo,
        Math.random,
        sanHistory
      );
      if (chosen) {
        const nextGame = new Chess();
        nextGame.loadPgn(game.pgn());
        const executed = nextGame.move(chosen.move);
        if (executed) {
          setGame(nextGame);
          setFen(nextGame.fen());
          setLastMove({ from: executed.from, to: executed.to });
          setHintArrow(null);
          setBotMoveOriginNote(`${executed.san} — ${chosen.reasoning}`);
          if (nextGame.inCheck()) playMoveSound('check');
          else if (executed.captured) playMoveSound('capture');
          else playMoveSound('move');
          finalizeIfGameOver(nextGame);
        }
      }
      setBotThinking(false);
    }, 340);

    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fen, playerColor, activeBot?.id, matchEnded]);

  const handlePlayerMove = (from: Square, to: Square, promotion?: PieceSymbol): boolean => {
    if (botThinking || matchEnded || !activeBot) return false;
    if (game.turn() !== playerColor) return false;

    const fenBefore = game.fen();
    const nextGame = new Chess();
    nextGame.loadPgn(game.pgn());
    let executed;
    try {
      executed = nextGame.move({ from, to, promotion: promotion ?? 'q' });
    } catch {
      return false;
    }
    if (!executed) return false;

    setGame(nextGame);
    setFen(nextGame.fen());
    setLastMove({ from: executed.from, to: executed.to });
    setHintArrow(null);

    if (nextGame.inCheck()) playMoveSound('check');
    else if (executed.captured) playMoveSound('capture');
    else playMoveSound('move');

    // Live Adaptive Emulation: update both playing level & strategic DNA immediately
    if (activeBot.trainingMethod === 'adaptive') {
      const historyAfter = nextGame.history();
      const { updatedBot, adaptationSummary } = adaptBotFromPlayerMove(activeBot, {
        fenBeforeMove: fenBefore,
        moveSan: executed.san,
        fromSquare: executed.from,
        toSquare: executed.to,
        piece: executed.piece,
        captured: executed.captured,
        isCapture: Boolean(executed.captured),
        ply: historyAfter.length,
        playerColor,
        sanHistoryAfterMove: historyAfter,
      });
      setLastAdaptationNote(adaptationSummary);
      onAdaptiveBotUpdate(updatedBot);
    }

    finalizeIfGameOver(nextGame);
    return true;
  };

  const handleUndo = () => {
    if (botThinking || game.history().length === 0) return;
    const nextGame = new Chess();
    nextGame.loadPgn(game.pgn());
    nextGame.undo();
    if (nextGame.turn() !== playerColor && nextGame.history().length > 0) {
      nextGame.undo();
    }
    setGame(nextGame);
    setFen(nextGame.fen());
    setLastMove(null);
    setHintArrow(null);
    setMatchEnded(null);
    matchRecordedRef.current = false;
  };

  const handleHint = () => {
    if (game.isGameOver() || botThinking) return;
    const candidates = evaluateLegalMoves(game.fen(), 2, 2200);
    if (candidates.length > 0) {
      setHintArrow({
        from: candidates[0].move.from,
        to: candidates[0].move.to,
        color: '#2563EB',
      });
    }
  };

  const handleResignAndAnalyze = (openAnalysis: boolean) => {
    if (!activeBot) return;
    const pgn = game.pgn();
    if (!matchRecordedRef.current && game.history().length >= 2) {
      matchRecordedRef.current = true;
      setMatchEnded({ result: 'loss', termination: 'Resignation' });
      onMatchFinished({
        bot: activeBot,
        playerColor,
        result: 'loss',
        termination: 'Resignation',
        pgn,
        effortLevel: effort.effortLevel,
        openAnalysisAfter: openAnalysis,
      });
    } else if (openAnalysis) {
      onMatchFinished({
        bot: activeBot,
        playerColor,
        result: matchEnded?.result ?? 'draw',
        termination: matchEnded?.termination ?? 'Review',
        pgn: pgn || '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5',
        effortLevel: effort.effortLevel,
        openAnalysisAfter: true,
      });
    }
  };

  if (!activeBot || !activeEmulation) {
    return (
      <section className="glass-panel rounded-3xl p-10 text-center max-w-2xl mx-auto">
        <h2 className="font-display text-2xl font-semibold text-slate-900">No trained bots yet</h2>
        <p className="mt-2 text-sm text-slate-600">
          Train your first custom chess bot from a Chess.com username or start an adaptive scratch bot.
        </p>
        <button
          type="button"
          onClick={onNavigateToBotLab}
          className="silver-button-primary mt-6 px-5 py-2.5 rounded-xl text-sm font-medium cursor-pointer"
        >
          Open Bot Lab
        </button>
      </section>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Primary Board Column (Focal Anchor) */}
      <div className="lg:col-span-7 flex flex-col gap-3">
        {/* Opponent (Bot) Strip */}
        <div className="glass-panel rounded-2xl px-4 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <BotAvatar avatarKey={activeBot.avatarKey} name={activeBot.name} size="sm" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="font-display text-base font-semibold text-slate-900 truncate">
                  {activeBot.name}
                </h2>
                <span className="font-mono text-sm font-semibold text-slate-800">
                  {activeBot.elo}
                </span>
              </div>
              <p className="text-xs text-slate-600 truncate">
                {activeEmulation.archetype}
                {' · '}
                {activeBot.trainingMethod === 'chesscom'
                  ? `Chess.com ${activeBot.sourceUsername || 'PGN'}`
                  : `Adaptive (${activeBot.adaptiveMovesLearned} moves)`}
              </p>
            </div>
          </div>

          <div className="text-right shrink-0">
            <div className="font-mono text-xs font-semibold text-slate-800">
              {botThinking
                ? 'Emulating...'
                : `~${strengthPreview?.targetElo ?? activeBot.elo} ${currentPhase.slice(0, 4)}`}
            </div>
            <div className="text-[11px] text-slate-500">
              {effort.emulateExactLevel ? 'Exact Player' : `Effort ${effort.effortLevel}%`}
            </div>
          </div>
        </div>

        {/* Interactive Silver-Glass Chessboard */}
        <ChessBoard
          fen={fen}
          orientation={orientation}
          interactive={!botThinking && !matchEnded}
          allowedColor={playerColor}
          lastMove={lastMove}
          arrow={hintArrow}
          onMove={handlePlayerMove}
        />

        {/* Player Strip & Outcome Banner */}
        <div className="glass-panel rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="font-display text-base font-semibold text-slate-900">
                {playerName}
              </span>
              <span className="font-mono text-sm font-semibold text-blue-700">
                {playerPerformanceElo} Perf. Elo
              </span>
            </div>
            <p className="text-xs text-slate-600 truncate">
              {matchEnded
                ? `Match finished: ${matchEnded.result.toUpperCase()} by ${matchEnded.termination}`
                : botMoveOriginNote ||
                  (game.turn() === playerColor ? 'Your turn to move' : `${activeBot.name} is emulating`)}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              aria-label={muted ? 'Unmute sound effects' : 'Mute sound effects'}
              onClick={() => {
                const next = !muted;
                setMuted(next);
                setSoundMuted(next);
              }}
              className="silver-button-secondary p-2 rounded-xl cursor-pointer"
            >
              {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <button
              type="button"
              aria-label="Flip board orientation"
              onClick={() => setOrientation((prev) => (prev === 'w' ? 'b' : 'w'))}
              className="silver-button-secondary p-2 rounded-xl cursor-pointer"
            >
              <ArrowLeftRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="Show best move hint"
              onClick={handleHint}
              className="silver-button-secondary px-3 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Lightbulb className="w-3.5 h-3.5" />
              Hint
            </button>
            <button
              type="button"
              aria-label="Undo last move"
              onClick={handleUndo}
              disabled={game.history().length === 0 || botThinking}
              className="silver-button-secondary px-3 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-45 cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" />
              Undo
            </button>
          </div>
        </div>
      </div>

      {/* Right Glass Command & Player Emulation Column */}
      <div className="lg:col-span-5 flex flex-col gap-5">
        {/* Opponent Bot Picker */}
        <section className="glass-panel rounded-2xl p-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="font-display text-base font-semibold text-slate-900">Select Chess Bot</h3>
            <button
              type="button"
              onClick={onNavigateToBotLab}
              className="text-xs font-semibold text-blue-700 hover:text-blue-900 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Train New Bot
            </button>
          </div>

          <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
            {bots.map((bot) => {
              const selected = bot.id === activeBot.id;
              const em = ensureBotEmulation(bot);
              return (
                <button
                  key={bot.id}
                  type="button"
                  onClick={() => {
                    onSelectBot(bot.id);
                    startNewGame(playerColor);
                  }}
                  className={`w-full text-left px-3 py-2.5 rounded-xl transition-all flex items-center justify-between gap-3 cursor-pointer ${
                    selected
                      ? 'bg-slate-900 text-white shadow-md'
                      : 'silver-inset text-slate-800 hover:bg-white/80'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <BotAvatar avatarKey={bot.avatarKey} name={bot.name} size="sm" />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate">{bot.name}</div>
                      <div className={`text-xs truncate ${selected ? 'text-slate-300' : 'text-slate-500'}`}>
                        {em.archetype}
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono text-sm font-semibold">{bot.elo}</div>
                    <div className={`font-mono text-[11px] ${selected ? 'text-slate-300' : 'text-slate-500'}`}>
                      {bot.gamesVsHumans} games
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Complete Player Emulation Dossier (Live Phase Level + Strategy Profile) */}
        <section className="glass-panel rounded-2xl p-5" data-testid="emulation-dossier-panel">
          <div className="flex items-baseline justify-between gap-2 mb-2">
            <h3 className="font-display text-base font-semibold text-slate-900 flex items-center gap-1.5">
              {activeBot.trainingMethod === 'adaptive' && (
                <Sparkles className="w-4 h-4 text-blue-600" />
              )}
              Player Emulation Profile
            </h3>
            <span className="font-mono text-xs text-slate-600">
              {activeEmulation.avgCentipawnLoss} ACPL · {activeEmulation.tacticalFindRate}% Tactics
            </span>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">
            {activeEmulation.strategySummary}
          </p>

          {/* Live Highlighted Phase Playing Levels */}
          <div className="mt-3.5 pt-3 border-t border-slate-300/60 grid grid-cols-3 gap-2 text-center">
            {(
              [
                ['opening', 'Opening', activeEmulation.openingElo],
                ['middlegame', 'Middlegame', activeEmulation.middlegameElo],
                ['endgame', 'Endgame', activeEmulation.endgameElo],
              ] as const
            ).map(([phaseId, label, phaseElo]) => {
              const isActivePhase = currentPhase === phaseId;
              return (
                <div
                  key={phaseId}
                  className={`rounded-xl py-2 px-1 transition-colors ${
                    isActivePhase ? 'bg-slate-900 text-white' : 'silver-inset text-slate-700'
                  }`}
                >
                  <div className={`text-[10px] ${isActivePhase ? 'text-slate-300' : 'text-slate-500'}`}>
                    {label}
                  </div>
                  <div className="font-mono text-sm font-semibold">{phaseElo}</div>
                </div>
              );
            })}
          </div>

          {/* Unboxed Strategic Signatures */}
          <div className="mt-3 pt-3 border-t border-slate-300/60 space-y-1 text-xs text-slate-600">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-medium text-slate-700">
              <span>{formatPieceAffinity(activeEmulation.bishopVsKnightBias)}</span>
              <span aria-hidden="true">·</span>
              <span>{formatQueenTradeHabit(activeEmulation.queenTradeTendency)}</span>
              <span aria-hidden="true">·</span>
              <span className="capitalize">{activeEmulation.castlingPreference} castle</span>
            </div>
            {(activeEmulation.whiteOpenings.length > 0 || activeEmulation.blackOpenings.length > 0) && (
              <p className="text-[11px] text-slate-500 truncate">
                Repertoire:{' '}
                {[...activeEmulation.whiteOpenings.slice(0, 2), ...activeEmulation.blackOpenings.slice(0, 2)].join(
                  ' · '
                )}
              </p>
            )}
          </div>

          {/* Live Adaptation Telemetry (when playing an adaptive scratch bot) */}
          {activeBot.trainingMethod === 'adaptive' && (
            <div
              className="mt-3 pt-3 border-t border-slate-300/60 text-xs"
              data-testid="adaptive-live-panel"
            >
              <div className="flex items-center justify-between text-slate-700 font-medium">
                <span>Live Adaptive Learning</span>
                <span className="font-mono text-slate-600">
                  {activeBot.adaptiveMovesLearned} moves absorbed
                </span>
              </div>
              <p className="text-[11px] text-slate-600 mt-1">
                {lastAdaptationNote
                  ? `Latest absorbed: ${lastAdaptationNote}`
                  : 'Play moves on the board — this bot mirrors your phase playing level, error habits, and opening repertoire in real time.'}
              </p>
            </div>
          )}
        </section>

        {/* Effort Level & Playing-Level Calibration */}
        <section className="glass-panel rounded-2xl p-5">
          <div className="flex items-baseline justify-between gap-2 mb-3">
            <h3 className="font-display text-base font-semibold text-slate-900">
              Level Calibration & Effort
            </h3>
            <span className="font-mono text-xs font-semibold text-slate-700">
              ~{strengthPreview?.targetElo ?? activeBot.elo} Elo
            </span>
          </div>

          {/* Exact Player Emulation vs Relative Skill Scaling Toggle */}
          <div
            className="grid grid-cols-2 gap-1 p-1 rounded-xl silver-inset mb-3"
            role="group"
            aria-label="Bot playing level mode"
          >
            <button
              type="button"
              onClick={() =>
                onChangeEffort({
                  ...effort,
                  emulateExactLevel: true,
                  effortLevel: 65,
                })
              }
              className={`py-1.5 px-2 rounded-lg text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                effort.emulateExactLevel
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Exact Player Level
            </button>
            <button
              type="button"
              onClick={() =>
                onChangeEffort({
                  ...effort,
                  emulateExactLevel: false,
                })
              }
              className={`py-1.5 px-2 rounded-lg text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                !effort.emulateExactLevel
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Relative to Me
            </button>
          </div>

          {/* Relative Comparison Mode Segmented Buttons (shown in Relative mode) */}
          {!effort.emulateExactLevel && (
            <div
              className="grid grid-cols-5 gap-1 p-1 rounded-xl silver-inset mb-3"
              role="group"
              aria-label="Compare bot skill to player"
            >
              {COMPARE_MODES.map((m) => {
                const active = effort.compareMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() =>
                      onChangeEffort({
                        compareMode: m.id,
                        effortLevel: m.defaultEffort,
                        emulateExactLevel: false,
                      })
                    }
                    className={`py-1.5 px-1 rounded-lg text-[11px] font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-slate-900 text-white shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex items-center justify-between text-xs font-medium text-slate-600 mb-1.5">
            <label htmlFor="effort-level-slider">
              {effort.emulateExactLevel
                ? 'Player Form (Worst Day to Peak Form)'
                : 'Effort Intensity (Worst 0% to Best 100%)'}
            </label>
            <span className="font-mono text-slate-800">{effort.effortLevel}%</span>
          </div>
          <input
            id="effort-level-slider"
            type="range"
            min={0}
            max={100}
            step={5}
            value={effort.effortLevel}
            onChange={(e) =>
              onChangeEffort({ ...effort, effortLevel: Number(e.target.value) })
            }
            className="w-full silver-slider"
          />
          <div className="flex justify-between text-[11px] text-slate-500 mt-1.5 font-mono">
            <span>{effort.emulateExactLevel ? 'Worst Day' : 'Worst'}</span>
            <span>
              {effort.emulateExactLevel
                ? `Authentic (${activeEmulation.middlegameElo})`
                : `Matched (${playerPerformanceElo})`}
            </span>
            <span>{effort.emulateExactLevel ? 'Peak Day' : 'Best'}</span>
          </div>

          {strengthPreview && (
            <div className="mt-2.5 text-[11px] font-mono text-slate-600 flex items-center justify-between">
              <span>
                Blunder {Math.round(strengthPreview.blunderProb * 100)}% · Mistake{' '}
                {Math.round(strengthPreview.mistakeProb * 100)}%
              </span>
              <span>Tactics {Math.round(strengthPreview.tacticalFindProb * 100)}%</span>
            </div>
          )}

          {/* Side selector & Primary Match Actions */}
          <div className="mt-4 pt-4 border-t border-slate-300/60 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 p-1 rounded-xl silver-inset">
              <button
                type="button"
                onClick={() => startNewGame('w')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  playerColor === 'w' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Play White
              </button>
              <button
                type="button"
                onClick={() => startNewGame('b')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  playerColor === 'b' ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-600'
                }`}
              >
                Play Black
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => startNewGame(playerColor)}
                className="silver-button-secondary px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                New Game
              </button>
              <button
                type="button"
                onClick={() => handleResignAndAnalyze(false)}
                disabled={Boolean(matchEnded) || game.history().length < 2}
                className="silver-button-secondary px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-45 cursor-pointer"
              >
                <Flag className="w-3.5 h-3.5" />
                Resign
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => handleResignAndAnalyze(true)}
            disabled={game.history().length < 2}
            className="silver-button-primary w-full mt-3 py-2.5 px-4 rounded-xl text-sm font-semibold flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-45 cursor-pointer"
          >
            <Microscope className="w-4 h-4" />
            Finish & Run Stockfish Analysis
          </button>
        </section>

        {/* Move Notation Ledger */}
        <section className="glass-panel rounded-2xl p-5">
          <div className="flex items-center justify-between mb-2">
            <h3 className="font-display text-sm font-semibold text-slate-900">Move Notation</h3>
            <span className="font-mono text-xs text-slate-500">
              {game.history().length} plies
            </span>
          </div>
          {movePairs.length === 0 ? (
            <p className="text-xs text-slate-500 py-2">
              Make your first move on the board to begin the rated match.
            </p>
          ) : (
            <div className="max-h-36 overflow-y-auto font-mono text-xs space-y-1 pr-1">
              {movePairs.map((pair) => (
                <div
                  key={pair.num}
                  className="grid grid-cols-12 items-center py-1 px-2 rounded-lg odd:bg-white/45"
                >
                  <span className="col-span-2 text-slate-400">{pair.num}.</span>
                  <span className="col-span-5 text-slate-900 font-medium">{pair.white}</span>
                  <span className="col-span-5 text-slate-700">{pair.black ?? ''}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
