import React, { useMemo, useState } from 'react';
import { Chess, type Square, type PieceSymbol } from 'chess.js';
import { ChessPiece } from './ChessPieces';
import type { MoveClassification } from '../chess/types';

export interface BoardArrow {
  from: Square;
  to: Square;
  color?: string;
}

export interface ClassificationBadgeInfo {
  square: Square;
  classification: MoveClassification;
}

interface ChessBoardProps {
  fen: string;
  orientation?: 'w' | 'b';
  interactive?: boolean;
  allowedColor?: 'w' | 'b' | 'both';
  lastMove?: { from: Square; to: Square } | null;
  arrow?: BoardArrow | null;
  evalCp?: number | null; // White POV centipawns, shows vertical eval bar when non-null
  mateIn?: number | null;
  badge?: ClassificationBadgeInfo | null;
  onMove?: (from: Square, to: Square, promotion?: PieceSymbol) => boolean;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'] as const;

const PIECE_NAMES: Record<PieceSymbol, string> = {
  p: 'Pawn',
  n: 'Knight',
  b: 'Bishop',
  r: 'Rook',
  q: 'Queen',
  k: 'King',
};

export const CLASSIFICATION_META: Record<
  MoveClassification,
  { symbol: string; label: string; bg: string; text: string }
> = {
  brilliant: { symbol: '!!', label: 'Brilliant', bg: '#0D9488', text: '#FFFFFF' },
  great: { symbol: '!', label: 'Great', bg: '#2563EB', text: '#FFFFFF' },
  best: { symbol: '★', label: 'Best', bg: '#16A34A', text: '#FFFFFF' },
  excellent: { symbol: '✓', label: 'Excellent', bg: '#4D7C0F', text: '#FFFFFF' },
  good: { symbol: '○', label: 'Good', bg: '#64748B', text: '#FFFFFF' },
  book: { symbol: 'B', label: 'Book', bg: '#854D0E', text: '#FFFFFF' },
  inaccuracy: { symbol: '?!', label: 'Inaccuracy', bg: '#CA8A04', text: '#FFFFFF' },
  mistake: { symbol: '?', label: 'Mistake', bg: '#EA580C', text: '#FFFFFF' },
  blunder: { symbol: '??', label: 'Blunder', bg: '#DC2626', text: '#FFFFFF' },
  miss: { symbol: '×', label: 'Miss', bg: '#BE123C', text: '#FFFFFF' },
};

function squareToCoords(sq: Square, orientation: 'w' | 'b'): { x: number; y: number } {
  const fileIdx = FILES.indexOf(sq[0] as (typeof FILES)[number]);
  const rankIdx = RANKS.indexOf(sq[1] as (typeof RANKS)[number]);
  const col = orientation === 'w' ? fileIdx : 7 - fileIdx;
  const row = orientation === 'w' ? rankIdx : 7 - rankIdx;
  return { x: col * 12.5 + 6.25, y: row * 12.5 + 6.25 };
}

export const ChessBoard: React.FC<ChessBoardProps> = ({
  fen,
  orientation = 'w',
  interactive = true,
  allowedColor = 'both',
  lastMove = null,
  arrow = null,
  evalCp = null,
  mateIn = null,
  badge = null,
  onMove,
}) => {
  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null);
  const [pendingPromotion, setPendingPromotion] = useState<{ from: Square; to: Square; color: 'w' | 'b' } | null>(null);

  const chess = useMemo(() => {
    try {
      return new Chess(fen);
    } catch {
      return new Chess();
    }
  }, [fen]);

  const legalTargets = useMemo(() => {
    if (!selectedSquare || !interactive) return new Map<Square, boolean>();
    const moves = chess.moves({ square: selectedSquare, verbose: true });
    const map = new Map<Square, boolean>();
    for (const m of moves) {
      map.set(m.to, Boolean(m.captured));
    }
    return map;
  }, [chess, selectedSquare, interactive]);

  const checkedKingSquare = useMemo(() => {
    if (!chess.inCheck()) return null;
    const turn = chess.turn();
    const board = chess.board();
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const sq = board[r][c];
        if (sq && sq.type === 'k' && sq.color === turn) {
          return sq.square;
        }
      }
    }
    return null;
  }, [chess]);

  const displayRanks = orientation === 'w' ? RANKS : [...RANKS].reverse();
  const displayFiles = orientation === 'w' ? FILES : [...FILES].reverse();

  const tryExecuteMove = (from: Square, to: Square) => {
    if (!onMove) return;
    const moves = chess.moves({ square: from, verbose: true }).filter((m) => m.to === to);
    if (moves.length === 0) return;

    const isPromotion = moves.some((m) => Boolean(m.promotion));
    if (isPromotion) {
      setPendingPromotion({ from, to, color: chess.turn() });
      setSelectedSquare(null);
      return;
    }

    onMove(from, to);
    setSelectedSquare(null);
  };

  const handleSquareClick = (sq: Square) => {
    if (!interactive || !onMove) return;
    const turn = chess.turn();
    if (allowedColor !== 'both' && turn !== allowedColor) return;

    const piece = chess.get(sq);

    if (selectedSquare && legalTargets.has(sq)) {
      tryExecuteMove(selectedSquare, sq);
      return;
    }

    if (piece && piece.color === turn) {
      setSelectedSquare(selectedSquare === sq ? null : sq);
    } else {
      setSelectedSquare(null);
    }
  };

  // Compute eval bar fill percentage (White portion 5%..95%)
  const whitePercent = useMemo(() => {
    if (evalCp === null) return 50;
    if (mateIn !== null) {
      return mateIn > 0 ? 96 : 4;
    }
    const clamped = Math.max(-1000, Math.min(1000, evalCp));
    const logistic = 1 / (1 + Math.exp(-0.004 * clamped));
    return Math.round(Math.max(4, Math.min(96, logistic * 100)));
  }, [evalCp, mateIn]);

  const evalLabel = useMemo(() => {
    if (evalCp === null) return '';
    if (mateIn !== null) return `M${Math.abs(mateIn)}`;
    const pawns = (evalCp / 100).toFixed(1);
    return evalCp > 0 ? `+${pawns}` : pawns;
  }, [evalCp, mateIn]);

  const arrowCoords = useMemo(() => {
    if (!arrow) return null;
    return {
      start: squareToCoords(arrow.from, orientation),
      end: squareToCoords(arrow.to, orientation),
      color: arrow.color ?? '#2563EB',
    };
  }, [arrow, orientation]);

  return (
    <div className="flex items-stretch gap-3 w-full max-w-[520px] mx-auto select-none">
      {/* Vertical Stockfish Evaluation Bar */}
      {evalCp !== null && (
        <div
          className="w-7 rounded-xl overflow-hidden border border-white/80 bg-slate-800 shadow-inner flex flex-col justify-between relative shrink-0"
          aria-label={`Engine evaluation ${evalLabel}`}
        >
          <div
            className="w-full bg-gradient-to-b from-slate-800 to-slate-900 transition-all duration-300"
            style={{ height: `${orientation === 'w' ? 100 - whitePercent : whitePercent}%` }}
          />
          <div
            className="w-full bg-gradient-to-b from-white to-slate-100 transition-all duration-300 flex-1"
          />
          <span
            className={`absolute left-0 right-0 text-center font-mono text-[10px] font-semibold px-0.5 ${
              (orientation === 'w' ? whitePercent >= 50 : whitePercent < 50)
                ? 'bottom-1.5 text-slate-900'
                : 'top-1.5 text-slate-100'
            }`}
          >
            {evalLabel}
          </span>
        </div>
      )}

      {/* Main Frosted Silver-Glass Chessboard Frame */}
      <div className="relative flex-1 aspect-square p-2 rounded-2xl glass-panel">
        <div
          className="relative w-full h-full grid grid-cols-8 grid-rows-8 rounded-xl overflow-hidden border border-slate-400/50 shadow-inner"
          data-testid="chess-board-grid"
        >
          {displayRanks.map((rank, rIdx) =>
            displayFiles.map((file, fIdx) => {
              const sq = `${file}${rank}` as Square;
              const isLight = (FILES.indexOf(file) + RANKS.indexOf(rank)) % 2 === 0;
              const piece = chess.get(sq);
              const isSelected = selectedSquare === sq;
              const isLegalTarget = legalTargets.has(sq);
              const isCaptureTarget = legalTargets.get(sq) === true;
              const isLastFrom = lastMove?.from === sq;
              const isLastTo = lastMove?.to === sq;
              const isCheckedKing = checkedKingSquare === sq;
              const sqBadge = badge?.square === sq ? CLASSIFICATION_META[badge.classification] : null;

              let bgClass = isLight
                ? 'bg-[#EEF2F6]'
                : 'bg-[#94A3B8]';
              if (isLastFrom || isLastTo) {
                bgClass = isLight ? 'bg-[#DBEAFE]' : 'bg-[#7DA2D1]';
              }
              if (isSelected) {
                bgClass = 'bg-[#BFDBFE]';
              }
              if (isCheckedKing) {
                bgClass = 'bg-[#FCA5A5]';
              }

              const ariaLabel = piece
                ? `Square ${sq}, ${piece.color === 'w' ? 'White' : 'Black'} ${PIECE_NAMES[piece.type]}`
                : `Square ${sq}, empty`;

              return (
                <button
                  key={sq}
                  type="button"
                  data-square={sq}
                  aria-label={ariaLabel}
                  onClick={() => handleSquareClick(sq)}
                  onDragOver={(e) => {
                    if (interactive) e.preventDefault();
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const fromSq = e.dataTransfer.getData('text/plain') as Square;
                    if (fromSq && fromSq !== sq) {
                      tryExecuteMove(fromSq, sq);
                    }
                  }}
                  className={`relative w-full h-full flex items-center justify-center transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600 ${bgClass} ${
                    interactive ? 'cursor-pointer' : 'cursor-default'
                  }`}
                >
                  {/* Rank coordinate label */}
                  {fIdx === 0 && (
                    <span
                      aria-hidden="true"
                      className={`absolute top-0.5 left-1 font-mono text-[10px] font-semibold leading-none ${
                        isLight ? 'text-slate-500' : 'text-slate-100'
                      }`}
                    >
                      {rank}
                    </span>
                  )}

                  {/* File coordinate label */}
                  {rIdx === 7 && (
                    <span
                      aria-hidden="true"
                      className={`absolute bottom-0.5 right-1 font-mono text-[10px] font-semibold leading-none ${
                        isLight ? 'text-slate-500' : 'text-slate-100'
                      }`}
                    >
                      {file}
                    </span>
                  )}

                  {/* Legal destination dot / capture ring */}
                  {isLegalTarget && !isCaptureTarget && (
                    <span
                      aria-hidden="true"
                      className="w-3 h-3 rounded-full bg-slate-900/25 pointer-events-none"
                    />
                  )}
                  {isLegalTarget && isCaptureTarget && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-1 rounded-full border-[4px] border-slate-900/30 pointer-events-none"
                    />
                  )}

                  {/* Piece SVG */}
                  {piece && (
                    <div
                      draggable={interactive}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/plain', sq);
                        setSelectedSquare(sq);
                      }}
                      className="w-[86%] h-[86%] z-10 pointer-events-none"
                    >
                      <ChessPiece type={piece.type} color={piece.color} />
                    </div>
                  )}

                  {/* Move Classification Corner Marker */}
                  {sqBadge && (
                    <span
                      aria-label={`Move rated ${sqBadge.label}`}
                      className="absolute -top-0.5 -right-0.5 z-20 w-5 h-5 rounded-full flex items-center justify-center font-mono text-[10px] font-bold shadow-md border border-white"
                      style={{ backgroundColor: sqBadge.bg, color: sqBadge.text }}
                    >
                      {sqBadge.symbol}
                    </span>
                  )}
                </button>
              );
            })
          )}

          {/* Engine Best-Move / Hint SVG Arrow Overlay */}
          {arrowCoords && (
            <svg
              viewBox="0 0 100 100"
              className="absolute inset-0 w-full h-full pointer-events-none z-20"
              aria-hidden="true"
            >
              <defs>
                <marker
                  id="board-arrow-head"
                  markerWidth="4"
                  markerHeight="4"
                  refX="2.4"
                  refY="2"
                  orient="auto"
                >
                  <path d="M0,0 L4,2 L0,4 Z" fill={arrowCoords.color} fillOpacity="0.88" />
                </marker>
              </defs>
              <line
                x1={arrowCoords.start.x}
                y1={arrowCoords.start.y}
                x2={arrowCoords.end.x}
                y2={arrowCoords.end.y}
                stroke={arrowCoords.color}
                strokeOpacity="0.82"
                strokeWidth="2.1"
                strokeLinecap="round"
                markerEnd="url(#board-arrow-head)"
              />
            </svg>
          )}
        </div>

        {/* Pawn Promotion Picker */}
        {pendingPromotion && (
          <div className="absolute inset-0 z-30 bg-slate-900/35 backdrop-blur-sm rounded-2xl flex items-center justify-center p-4">
            <div className="glass-panel rounded-2xl p-4 flex flex-col items-center gap-3">
              <p className="text-sm font-semibold text-slate-900">Promote pawn to</p>
              <div className="flex items-center gap-2">
                {(['q', 'r', 'b', 'n'] as PieceSymbol[]).map((promo) => (
                  <button
                    key={promo}
                    type="button"
                    aria-label={`Promote to ${PIECE_NAMES[promo]}`}
                    onClick={() => {
                      if (onMove) onMove(pendingPromotion.from, pendingPromotion.to, promo);
                      setPendingPromotion(null);
                    }}
                    className="w-14 h-14 p-2 rounded-xl silver-button-secondary cursor-pointer"
                  >
                    <ChessPiece type={promo} color={pendingPromotion.color} />
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setPendingPromotion(null)}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
