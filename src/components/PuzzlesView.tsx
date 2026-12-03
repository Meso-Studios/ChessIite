import React, { useEffect, useMemo, useState } from 'react';
import { Chess, type PieceSymbol, type Square } from 'chess.js';
import { CheckCircle2, Eye, Lightbulb, RotateCcw, SkipForward, XCircle } from 'lucide-react';
import type { GamePuzzle, PuzzleTheme } from '../chess/types';
import { playMoveSound } from '../chess/sound';
import { ChessBoard, type BoardArrow } from './ChessBoard';

interface PuzzlesViewProps {
  puzzles: GamePuzzle[];
  playerPerformanceElo: number;
  solvedPuzzleIds: string[];
  onPuzzleAttempted: (puzzle: GamePuzzle, solved: boolean) => Promise<void> | void;
}

const THEME_FILTERS: Array<{ id: 'all' | PuzzleTheme; label: string }> = [
  { id: 'all', label: 'All Themes' },
  { id: 'checkmate', label: 'Checkmate' },
  { id: 'brilliant', label: 'Brilliant' },
  { id: 'tactical_crush', label: 'Great Tactic' },
  { id: 'best_move', label: 'Best Move' },
];

const ELO_BANDS: Array<{ id: 'all' | 'under1200' | '1200_1600' | 'over1600'; label: string }> = [
  { id: 'all', label: 'Any Elo' },
  { id: 'under1200', label: '< 1200' },
  { id: '1200_1600', label: '1200–1600' },
  { id: 'over1600', label: '1600+' },
];

export const PuzzlesView: React.FC<PuzzlesViewProps> = ({
  puzzles,
  solvedPuzzleIds,
  onPuzzleAttempted,
}) => {
  const [themeFilter, setThemeFilter] = useState<'all' | PuzzleTheme>('all');
  const [eloBand, setEloBand] = useState<'all' | 'under1200' | '1200_1600' | 'over1600'>('all');
  const [selectedId, setSelectedId] = useState<string>(puzzles[0]?.id ?? '');

  const filteredPuzzles = useMemo(() => {
    return puzzles.filter((p) => {
      if (themeFilter !== 'all' && p.theme !== themeFilter) return false;
      if (eloBand === 'under1200' && p.difficultyElo >= 1200) return false;
      if (eloBand === '1200_1600' && (p.difficultyElo < 1200 || p.difficultyElo > 1600)) return false;
      if (eloBand === 'over1600' && p.difficultyElo <= 1600) return false;
      return true;
    });
  }, [puzzles, themeFilter, eloBand]);

  const activePuzzle = useMemo(
    () => filteredPuzzles.find((p) => p.id === selectedId) ?? filteredPuzzles[0] ?? null,
    [filteredPuzzles, selectedId]
  );

  const [displayFen, setDisplayFen] = useState<string>(() => activePuzzle?.fen ?? new Chess().fen());
  const [status, setStatus] = useState<'solving' | 'solved' | 'wrong'>('solving');
  const [feedback, setFeedback] = useState<string>('');
  const [hintArrow, setHintArrow] = useState<BoardArrow | null>(null);
  const [lastMove, setLastMove] = useState<{ from: Square; to: Square } | null>(null);
  const [attemptedThisPuzzle, setAttemptedThisPuzzle] = useState(false);

  useEffect(() => {
    if (!activePuzzle) return;
    setDisplayFen(activePuzzle.fen);
    setStatus('solving');
    setFeedback('');
    setHintArrow(null);
    setLastMove(null);
    setAttemptedThisPuzzle(false);
  }, [activePuzzle?.id]);

  const handlePuzzleMove = (from: Square, to: Square, promotion?: PieceSymbol): boolean => {
    if (!activePuzzle || status === 'solved') return false;

    const chess = new Chess(activePuzzle.fen);
    let moved;
    try {
      moved = chess.move({ from, to, promotion: promotion ?? 'q' });
    } catch {
      return false;
    }
    if (!moved) return false;

    const playedUci = `${from}${to}${moved.promotion ?? ''}`;
    const isCorrect =
      playedUci === activePuzzle.solutionUci ||
      moved.san === activePuzzle.solutionSan ||
      (activePuzzle.theme === 'checkmate' && chess.isCheckmate());

    if (isCorrect) {
      setDisplayFen(chess.fen());
      setLastMove({ from, to });
      setHintArrow(null);
      setStatus('solved');
      setFeedback(`Correct! ${moved.san} finds the winning line (+${(activePuzzle.evalGainCp / 100).toFixed(1)} swing).`);
      playMoveSound('solve');
      if (!attemptedThisPuzzle) {
        setAttemptedThisPuzzle(true);
        onPuzzleAttempted(activePuzzle, true);
      }
      return true;
    }

    setStatus('wrong');
    setFeedback(`${moved.san} is not the strongest move here. Try again or use a hint.`);
    playMoveSound('error');
    if (!attemptedThisPuzzle) {
      setAttemptedThisPuzzle(true);
      onPuzzleAttempted(activePuzzle, false);
    }
    return false;
  };

  const handleShowHint = () => {
    if (!activePuzzle) return;
    const from = activePuzzle.solutionUci.slice(0, 2) as Square;
    const to = activePuzzle.solutionUci.slice(2, 4) as Square;
    setHintArrow({ from, to, color: '#2563EB' });
    setFeedback(`Hint: Look closely at moving your piece from ${from.toUpperCase()}.`);
  };

  const handleShowSolution = () => {
    if (!activePuzzle) return;
    const chess = new Chess(activePuzzle.fen);
    const from = activePuzzle.solutionUci.slice(0, 2) as Square;
    const to = activePuzzle.solutionUci.slice(2, 4) as Square;
    const promo = (activePuzzle.solutionUci.slice(4, 5) as PieceSymbol) || undefined;
    const moved = chess.move({ from, to, promotion: promo });
    if (moved) {
      setDisplayFen(chess.fen());
      setLastMove({ from, to });
      setHintArrow({ from, to, color: '#16A34A' });
      setStatus('solved');
      setFeedback(`Solution revealed: ${activePuzzle.solutionSan}`);
    }
  };

  const handleNextPuzzle = () => {
    if (filteredPuzzles.length === 0 || !activePuzzle) return;
    const idx = filteredPuzzles.findIndex((p) => p.id === activePuzzle.id);
    const next = filteredPuzzles[(idx + 1) % filteredPuzzles.length];
    setSelectedId(next.id);
  };

  return (
    <div className="space-y-4">
      {/* Filter Header */}
      <section className="glass-panel rounded-2xl px-5 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-semibold text-slate-900 tracking-tight">
            Puzzles from Real User Games
          </h1>
          <p className="text-xs text-slate-600 mt-0.5">
            Harvested from checkmates, brilliant sacrifices, and best tactical moves across community games.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 rounded-xl silver-inset" role="group" aria-label="Filter puzzles by theme">
            {THEME_FILTERS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setThemeFilter(t.id)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  themeFilter === t.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 p-1 rounded-xl silver-inset" role="group" aria-label="Filter puzzles by difficulty Elo">
            {ELO_BANDS.map((band) => (
              <button
                key={band.id}
                type="button"
                onClick={() => setEloBand(band.id)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold font-mono whitespace-nowrap shrink-0 cursor-pointer ${
                  eloBand === band.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {band.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {!activePuzzle ? (
        <section className="glass-panel rounded-2xl p-10 text-center">
          <p className="text-sm font-medium text-slate-700">
            No puzzles match this filter combination. Reset filters or analyze a game to publish new puzzles.
          </p>
        </section>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Interactive Puzzle Board */}
          <div className="lg:col-span-7 flex flex-col gap-3">
            <div className="glass-panel rounded-2xl px-4 py-3 flex items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  {activePuzzle.sideToMove === 'w' ? 'White to move' : 'Black to move'} — Find the{' '}
                  {activePuzzle.theme === 'checkmate'
                    ? 'Checkmate'
                    : activePuzzle.theme === 'brilliant'
                    ? 'Brilliant Move'
                    : 'Best Move'}
                </h2>
                <p className="text-xs text-slate-600">
                  From {activePuzzle.sourcePlayerName}&apos;s game ·{' '}
                  <span className="font-mono">
                    {activePuzzle.solves}/{activePuzzle.attempts} solved
                  </span>
                </p>
              </div>
              <div className="text-right shrink-0">
                <div className="font-mono text-lg font-semibold text-slate-900">
                  {activePuzzle.difficultyElo}
                </div>
                <div className="text-[11px] text-slate-500">Difficulty Elo</div>
              </div>
            </div>

            <ChessBoard
              fen={displayFen}
              orientation={activePuzzle.sideToMove}
              interactive={status !== 'solved'}
              allowedColor={activePuzzle.sideToMove}
              lastMove={lastMove}
              arrow={hintArrow}
              onMove={handlePuzzleMove}
            />

            {/* Status & Controls Bar */}
            <div className="glass-panel rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                {status === 'solved' && (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                )}
                {status === 'wrong' && (
                  <XCircle className="w-5 h-5 text-red-600 shrink-0" />
                )}
                <p
                  role="status"
                  className={`text-xs font-medium ${
                    status === 'solved'
                      ? 'text-emerald-800'
                      : status === 'wrong'
                      ? 'text-red-700'
                      : 'text-slate-600'
                  }`}
                >
                  {feedback || 'Select a piece on the board to play the strongest continuation.'}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleShowHint}
                  disabled={status === 'solved'}
                  className="silver-button-secondary px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45 cursor-pointer"
                >
                  <Lightbulb className="w-3.5 h-3.5" />
                  Hint
                </button>
                <button
                  type="button"
                  onClick={handleShowSolution}
                  disabled={status === 'solved'}
                  className="silver-button-secondary px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45 cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" />
                  Solution
                </button>
                {status === 'wrong' && (
                  <button
                    type="button"
                    onClick={() => {
                      setDisplayFen(activePuzzle.fen);
                      setStatus('solving');
                      setFeedback('');
                    }}
                    className="silver-button-secondary px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Retry
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleNextPuzzle}
                  className="silver-button-primary px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  Next
                  <SkipForward className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Right Column: Elo-Rated Puzzle Queue */}
          <aside className="lg:col-span-5 glass-panel rounded-2xl p-5">
            <div className="flex items-baseline justify-between mb-3">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Community Puzzle Queue
              </h3>
              <span className="font-mono text-xs text-slate-500">
                {filteredPuzzles.length} puzzles
              </span>
            </div>

            <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
              {filteredPuzzles.map((p) => {
                const isCurrent = p.id === activePuzzle.id;
                const isSolved = solvedPuzzleIds.includes(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedId(p.id)}
                    className={`w-full text-left p-3 rounded-xl transition-all flex items-center justify-between gap-3 cursor-pointer ${
                      isCurrent
                        ? 'bg-slate-900 text-white shadow-md'
                        : 'silver-inset text-slate-800 hover:bg-white/80'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold capitalize">
                          {p.theme.replace('_', ' ')}
                        </span>
                        {isSolved && (
                          <span
                            className={`text-[11px] font-semibold ${
                              isCurrent ? 'text-emerald-300' : 'text-emerald-700'
                            }`}
                          >
                            · Solved
                          </span>
                        )}
                      </div>
                      <p className={`text-xs truncate ${isCurrent ? 'text-slate-300' : 'text-slate-500'}`}>
                        {p.sideToMove === 'w' ? 'White' : 'Black'} to play · From {p.sourcePlayerName}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono text-sm font-semibold">{p.difficultyElo}</div>
                      <div className={`text-[11px] font-mono ${isCurrent ? 'text-slate-300' : 'text-slate-500'}`}>
                        Elo
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
};
