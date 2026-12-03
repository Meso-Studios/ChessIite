import React, { useEffect, useMemo, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import {
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Microscope,
  Puzzle,
  Sparkles,
} from 'lucide-react';
import type { GameAnalysisResult, GamePuzzle, MoveClassification } from '../chess/types';
import { analyzeGamePgn, extractPuzzlesFromAnalysis } from '../chess/analysis';
import { ChessBoard, CLASSIFICATION_META } from './ChessBoard';

interface AnalysisViewProps {
  initialPgn: string;
  initialGameId: string;
  playerName: string;
  userId: string;
  onPublishPuzzles: (puzzles: GamePuzzle[]) => Promise<number> | number;
}

const CLASSIFICATION_ORDER: MoveClassification[] = [
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'book',
  'inaccuracy',
  'mistake',
  'blunder',
  'miss',
];

export const AnalysisView: React.FC<AnalysisViewProps> = ({
  initialPgn,
  initialGameId,
  playerName,
  userId,
  onPublishPuzzles,
}) => {
  const [pgnInput, setPgnInput] = useState(initialPgn);
  const [analysis, setAnalysis] = useState<GameAnalysisResult | null>(null);
  const [activePly, setActivePly] = useState<number>(0);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [puzzleStatus, setPuzzleStatus] = useState<string | null>(null);
  const [showPgnEditor, setShowPgnEditor] = useState(false);

  const runAnalysis = (pgnText: string) => {
    setError(null);
    setPuzzleStatus(null);
    setIsAnalyzing(true);
    // Defer slightly so loading state paints cleanly
    window.setTimeout(() => {
      try {
        const res = analyzeGamePgn(pgnText, { depth: 2, whiteOpponentElo: 1650, blackOpponentElo: 1650 });
        setAnalysis(res);
        setActivePly(res.moves.length);
      } catch {
        setError('Could not parse that PGN. Check that the move notation is valid standard algebraic notation.');
      } finally {
        setIsAnalyzing(false);
      }
    }, 30);
  };

  useEffect(() => {
    setPgnInput(initialPgn);
    runAnalysis(initialPgn);
  }, [initialPgn]);

  // Keyboard navigation (Left / Right arrows)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!analysis) return;
      if (document.activeElement?.tagName === 'TEXTAREA' || document.activeElement?.tagName === 'INPUT') return;
      if (e.key === 'ArrowLeft') setActivePly((p) => Math.max(0, p - 1));
      if (e.key === 'ArrowRight') setActivePly((p) => Math.min(analysis.moves.length, p + 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [analysis]);

  const currentMove = analysis && activePly > 0 ? analysis.moves[activePly - 1] : null;
  const currentFen = useMemo(() => {
    if (!analysis || activePly === 0) return new Chess().fen();
    return analysis.moves[activePly - 1]?.fenAfter ?? new Chess().fen();
  }, [analysis, activePly]);

  const evalGraphPoints = useMemo(() => {
    if (!analysis || analysis.moves.length === 0) return '';
    const w = 360;
    const h = 84;
    const mid = h / 2;
    const pts = analysis.moves.map((m, idx) => {
      const x = (idx / Math.max(1, analysis.moves.length - 1)) * w;
      const clamped = Math.max(-700, Math.min(700, m.evalAfterCp));
      const y = mid - (clamped / 700) * (mid - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    return pts.join(' ');
  }, [analysis]);

  const handleExtractPuzzles = async () => {
    if (!analysis) return;
    const extracted = extractPuzzlesFromAnalysis(analysis, {
      sourceGameId: initialGameId || `pgn_${Date.now().toString(36)}`,
      sourceUserId: userId,
      sourcePlayerName: playerName,
    });
    if (extracted.length === 0) {
      setPuzzleStatus('No forced checkmates or high-swing tactical puzzles found in this game.');
      return;
    }
    const added = await onPublishPuzzles(extracted);
    setPuzzleStatus(
      `Published ${added} Elo-rated tactical puzzle${added === 1 ? '' : 's'} (${extracted
        .map((p) => `${p.solutionSan} · ${p.difficultyElo}`)
        .join(', ')}) to the Puzzles library.`
    );
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Board + Eval Bar + Playback Controls */}
      <div className="lg:col-span-7 flex flex-col gap-4">
        <ChessBoard
          fen={currentFen}
          interactive={false}
          evalCp={currentMove ? currentMove.evalAfterCp : 20}
          mateIn={currentMove?.mateIn ?? null}
          lastMove={
            currentMove
              ? {
                  from: currentMove.uci.slice(0, 2) as Square,
                  to: currentMove.uci.slice(2, 4) as Square,
                }
              : null
          }
          arrow={
            currentMove && currentMove.bestMoveUci !== currentMove.uci
              ? {
                  from: currentMove.bestMoveUci.slice(0, 2) as Square,
                  to: currentMove.bestMoveUci.slice(2, 4) as Square,
                  color: '#16A34A',
                }
              : null
          }
          badge={
            currentMove
              ? {
                  square: currentMove.uci.slice(2, 4) as Square,
                  classification: currentMove.classification,
                }
              : null
          }
        />

        {/* Move Commentary & Navigation Strip */}
        <div className="glass-panel rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            {currentMove ? (
              <>
                <div className="flex items-center gap-2">
                  <span
                    className="inline-flex items-center justify-center px-2 py-0.5 rounded-md font-mono text-xs font-bold"
                    style={{
                      backgroundColor: CLASSIFICATION_META[currentMove.classification].bg,
                      color: CLASSIFICATION_META[currentMove.classification].text,
                    }}
                  >
                    {CLASSIFICATION_META[currentMove.classification].symbol}{' '}
                    {CLASSIFICATION_META[currentMove.classification].label}
                  </span>
                  <span className="font-mono text-sm font-semibold text-slate-900">
                    {currentMove.moveNumber}. {currentMove.color === 'b' ? '... ' : ''}
                    {currentMove.san}
                  </span>
                  {currentMove.bestMoveSan !== currentMove.san && (
                    <span className="text-xs text-slate-500 font-mono">
                      Best: {currentMove.bestMoveSan}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-600 mt-1">{currentMove.note}</p>
              </>
            ) : (
              <div>
                <p className="text-sm font-semibold text-slate-900">Starting Position</p>
                <p className="text-xs text-slate-600">
                  Step through moves using buttons or Left/Right arrow keys.
                </p>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              aria-label="Go to start of game"
              onClick={() => setActivePly(0)}
              className="silver-button-secondary p-2 rounded-xl cursor-pointer"
            >
              <ChevronFirst className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="Previous move"
              onClick={() => setActivePly((p) => Math.max(0, p - 1))}
              className="silver-button-secondary p-2 rounded-xl cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="Next move"
              onClick={() => setActivePly((p) => Math.min(analysis?.moves.length ?? 0, p + 1))}
              className="silver-button-secondary p-2 rounded-xl cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="Go to final move"
              onClick={() => setActivePly(analysis?.moves.length ?? 0)}
              className="silver-button-secondary p-2 rounded-xl cursor-pointer"
            >
              <ChevronLast className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Evaluation Curve SVG */}
        {analysis && analysis.moves.length > 1 && (
          <section className="glass-panel rounded-2xl p-4">
            <div className="flex items-center justify-between mb-2">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Stockfish Evaluation Graph
              </h3>
              <span className="font-mono text-xs text-slate-500">
                Ply {activePly} / {analysis.moves.length}
              </span>
            </div>
            <svg viewBox="0 0 360 84" className="w-full h-24 rounded-xl silver-inset overflow-hidden">
              <line x1="0" y1="42" x2="360" y2="42" stroke="#94A3B8" strokeDasharray="3 3" strokeWidth="1" />
              <polyline
                fill="none"
                stroke="#0F172A"
                strokeWidth="2"
                strokeLinejoin="round"
                points={evalGraphPoints}
              />
              {activePly > 0 && analysis.moves.length > 1 && (
                <line
                  x1={((activePly - 1) / (analysis.moves.length - 1)) * 360}
                  y1="0"
                  x2={((activePly - 1) / (analysis.moves.length - 1)) * 360}
                  y2="84"
                  stroke="#2563EB"
                  strokeWidth="1.5"
                />
              )}
            </svg>
          </section>
        )}
      </div>

      {/* Right Analysis Breakdown Panel */}
      <div className="lg:col-span-5 flex flex-col gap-5">
        {/* Accuracy & Implied Playing Level */}
        <section className="glass-panel rounded-2xl p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h2 className="font-display text-lg font-semibold text-slate-900 flex items-center gap-2">
              <Microscope className="w-4 h-4 text-slate-700" />
              Game Review Report
            </h2>
            <button
              type="button"
              onClick={() => setShowPgnEditor((prev) => !prev)}
              className="text-xs font-semibold text-blue-700 hover:text-blue-900 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {showPgnEditor ? 'Hide PGN' : 'Analyze Custom PGN'}
            </button>
          </div>

          {showPgnEditor && (
            <div className="mb-4 space-y-2 pb-4 border-b border-slate-300/60">
              <textarea
                aria-label="Custom PGN for Stockfish analysis"
                rows={4}
                value={pgnInput}
                onChange={(e) => setPgnInput(e.target.value)}
                className="w-full px-3 py-2 rounded-xl silver-inset font-mono text-xs text-slate-900"
              />
              <button
                type="button"
                onClick={() => runAnalysis(pgnInput)}
                disabled={isAnalyzing}
                className="silver-button-primary px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer"
              >
                {isAnalyzing ? 'Analyzing...' : 'Run Engine Review'}
              </button>
            </div>
          )}

          {error && (
            <p role="alert" className="mb-4 text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl p-3">
              {error}
            </p>
          )}

          {isAnalyzing || !analysis ? (
            <p className="text-sm text-slate-600 py-6 text-center">
              Evaluating positions and classifying every move...
            </p>
          ) : (
            <>
              {/* Accuracy + Playing Level Two-Column Readout */}
              <div className="grid grid-cols-2 gap-3 mb-5">
                <div className="silver-inset rounded-2xl p-4">
                  <div className="text-xs font-medium text-slate-500">White Accuracy</div>
                  <div className="font-mono text-2xl font-semibold text-slate-900 mt-1">
                    {analysis.whiteAccuracy.toFixed(1)}%
                  </div>
                  <div className="mt-2 pt-2 border-t border-slate-300/60 text-xs text-slate-600 font-mono">
                    Playing Level: <strong className="text-slate-900">{analysis.whiteImpliedElo}</strong>
                    <br />
                    ACPL: {analysis.whiteAvgCpLoss} cp
                  </div>
                </div>

                <div className="silver-inset rounded-2xl p-4">
                  <div className="text-xs font-medium text-slate-500">Black Accuracy</div>
                  <div className="font-mono text-2xl font-semibold text-slate-900 mt-1">
                    {analysis.blackAccuracy.toFixed(1)}%
                  </div>
                  <div className="mt-2 pt-2 border-t border-slate-300/60 text-xs text-slate-600 font-mono">
                    Playing Level: <strong className="text-slate-900">{analysis.blackImpliedElo}</strong>
                    <br />
                    ACPL: {analysis.blackAvgCpLoss} cp
                  </div>
                </div>
              </div>

              {/* Complete Move Classification Breakdown Table */}
              <div className="space-y-1.5 text-xs">
                <div className="grid grid-cols-12 px-2 pb-1 text-slate-500 font-semibold border-b border-slate-300/60">
                  <span className="col-span-6">Move Classification</span>
                  <span className="col-span-3 text-right">White</span>
                  <span className="col-span-3 text-right">Black</span>
                </div>
                {CLASSIFICATION_ORDER.map((cls) => {
                  const meta = CLASSIFICATION_META[cls];
                  const wCount = analysis.whiteClassifications[cls];
                  const bCount = analysis.blackClassifications[cls];
                  return (
                    <div
                      key={cls}
                      className="grid grid-cols-12 items-center px-2 py-1.5 rounded-lg odd:bg-white/40"
                    >
                      <div className="col-span-6 flex items-center gap-2">
                        <span
                          className="w-6 h-5 rounded flex items-center justify-center font-mono text-[10px] font-bold shrink-0"
                          style={{ backgroundColor: meta.bg, color: meta.text }}
                        >
                          {meta.symbol}
                        </span>
                        <span className="font-medium text-slate-800">{meta.label}</span>
                      </div>
                      <span className="col-span-3 text-right font-mono font-semibold text-slate-900">
                        {wCount}
                      </span>
                      <span className="col-span-3 text-right font-mono font-semibold text-slate-700">
                        {bCount}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Extract Tactical Puzzles CTA */}
              <div className="mt-5 pt-4 border-t border-slate-300/60">
                <button
                  type="button"
                  onClick={handleExtractPuzzles}
                  className="silver-button-primary w-full py-2.5 px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
                >
                  <Puzzle className="w-4 h-4" />
                  Extract Best Moves & Checkmates to Puzzles
                </button>
                {puzzleStatus && (
                  <p role="status" className="mt-2.5 text-xs text-slate-700 bg-white/70 border border-slate-300/60 rounded-xl px-3 py-2 flex items-start gap-2">
                    <Sparkles className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" />
                    <span>{puzzleStatus}</span>
                  </p>
                )}
              </div>
            </>
          )}
        </section>

        {/* Interactive Clickable Move List */}
        {analysis && (
          <section className="glass-panel rounded-2xl p-5">
            <h3 className="font-display text-sm font-semibold text-slate-900 mb-3">
              Move-by-Move Breakdown
            </h3>
            <div className="max-h-56 overflow-y-auto space-y-1 pr-1">
              {analysis.moves.map((m) => {
                const isSelected = activePly === m.ply;
                const meta = CLASSIFICATION_META[m.classification];
                return (
                  <button
                    key={m.ply}
                    type="button"
                    onClick={() => setActivePly(m.ply)}
                    className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                      isSelected ? 'bg-slate-900 text-white' : 'hover:bg-white/70 text-slate-800'
                    }`}
                  >
                    <span className="font-mono font-medium">
                      {m.moveNumber}.{m.color === 'b' ? '..' : ''} {m.san}
                    </span>
                    <span className="flex items-center gap-2 font-mono">
                      <span
                        className="px-1.5 py-0.5 rounded text-[10px] font-bold"
                        style={{ backgroundColor: meta.bg, color: meta.text }}
                      >
                        {meta.symbol} {meta.label}
                      </span>
                      <span className={isSelected ? 'text-slate-300' : 'text-slate-500'}>
                        {m.mateIn !== null
                          ? `M${Math.abs(m.mateIn)}`
                          : `${m.evalAfterCp >= 0 ? '+' : ''}${(m.evalAfterCp / 100).toFixed(1)}`}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </div>
  );
};
