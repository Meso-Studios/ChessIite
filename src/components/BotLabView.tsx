import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Download, Play, Plus, Trash2, Upload } from 'lucide-react';
import type { AvatarKey, ChessBot } from '../chess/types';
import {
  createBlankAdaptiveBot,
  fetchChessComGames,
  parsePgnCollection,
  SAMPLE_TRAINING_PGN,
  trainBotFromGames,
} from '../chess/trainer';
import { ensureBotEmulation } from '../chess/emulation';
import { BotAvatar } from './BotAvatar';

interface BotLabViewProps {
  bots: ChessBot[];
  currentUserId: string;
  currentUserName: string;
  onBotCreated: (bot: ChessBot, playImmediately: boolean) => Promise<void> | void;
  onPlayBot: (botId: string) => void;
  onDeleteBot: (botId: string) => Promise<void> | void;
}

const AVATAR_OPTIONS: Array<{ key: AvatarKey; label: string }> = [
  { key: 'knight', label: 'Silver Knight' },
  { key: 'queen', label: 'Crystal Queen' },
  { key: 'king', label: 'Titanium King' },
];

function formatPieceBias(bias: number): string {
  if (bias >= 25) return `Bishops +${bias}`;
  if (bias <= -25) return `Knights +${Math.abs(bias)}`;
  return 'Balanced B/N';
}

function formatCastlingLabel(pref: string): string {
  switch (pref) {
    case 'kingside':
      return 'Kingside (O-O)';
    case 'queenside':
      return 'Queenside (O-O-O)';
    case 'delayed':
      return 'Delayed Castle';
    default:
      return 'Flexible Castle';
  }
}

export const BotLabView: React.FC<BotLabViewProps> = ({
  bots,
  currentUserId,
  currentUserName,
  onBotCreated,
  onPlayBot,
  onDeleteBot,
}) => {
  const [methodTab, setMethodTab] = useState<'chesscom' | 'adaptive'>('chesscom');
  const [expandedBotIds, setExpandedBotIds] = useState<Record<string, boolean>>({});

  // Method 1: Chess.com Username / PGN state
  const [chessComUsername, setChessComUsername] = useState('');
  const [chessComBotName, setChessComBotName] = useState('');
  const [chessComAvatar, setChessComAvatar] = useState<AvatarKey>('knight');
  const [showPgnBox, setShowPgnBox] = useState(false);
  const [customPgn, setCustomPgn] = useState('');
  const [isImporting, setIsImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);

  // Method 2: Adaptive Scratch Bot state
  const [adaptiveName, setAdaptiveName] = useState('');
  const [adaptiveAvatar, setAdaptiveAvatar] = useState<AvatarKey>('king');
  const [adaptiveError, setAdaptiveError] = useState<string | null>(null);

  const toggleExpand = (botId: string) => {
    setExpandedBotIds((prev) => ({ ...prev, [botId]: !prev[botId] }));
  };

  const handleChessComImport = async (e: React.FormEvent) => {
    e.preventDefault();
    setImportError(null);
    setImportSuccess(null);

    const hasPgn = showPgnBox && customPgn.trim().length > 0;
    const username = chessComUsername.trim();

    if (!hasPgn && !username) {
      setImportError('Please enter a Chess.com username (or open PGN import to paste games).');
      return;
    }

    const derivedBotName = (
      chessComBotName.trim() || (username ? `${username} Emulation` : 'PGN Player Clone')
    ).slice(0, 48);
    if (derivedBotName.length < 2) {
      setImportError('Bot name must be at least 2 characters.');
      return;
    }

    setIsImporting(true);
    try {
      let games;
      let targetUser = username;

      if (hasPgn) {
        games = parsePgnCollection(customPgn);
        if (games.length === 0) {
          throw new Error('Could not parse any PGN games from the pasted text.');
        }
      } else {
        const fetched = await fetchChessComGames(username, 20);
        games = fetched.games;
        targetUser = fetched.normalizedUsername;
      }

      const trainedBot = trainBotFromGames({
        games,
        targetUsername: targetUser,
        botName: derivedBotName,
        avatarKey: chessComAvatar,
        ownerId: currentUserId,
        ownerName: currentUserName,
      });

      const em = ensureBotEmulation(trainedBot);
      await onBotCreated(trainedBot, false);
      setExpandedBotIds((prev) => ({ ...prev, [trainedBot.id]: true }));
      setImportSuccess(
        `Emulated "${trainedBot.name}" as ${em.archetype} from ${trainedBot.trainingGamesCount} games · Phase levels: Open ${em.openingElo} / Mid ${em.middlegameElo} / End ${em.endgameElo} (${em.avgCentipawnLoss} ACPL, ${em.blunderRate}% blunder rate, ${trainedBot.openingBook.length} book lines).`
      );
      setChessComUsername('');
      setChessComBotName('');
      setCustomPgn('');
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to train bot from games.');
    } finally {
      setIsImporting(false);
    }
  };

  const handleCreateAdaptiveBot = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdaptiveError(null);
    const trimmed = adaptiveName.trim();
    if (trimmed.length < 2) {
      setAdaptiveError('Enter a bot name of at least 2 characters.');
      return;
    }

    try {
      const blankBot = createBlankAdaptiveBot({
        name: trimmed,
        avatarKey: adaptiveAvatar,
        ownerId: currentUserId,
        ownerName: currentUserName,
      });
      await onBotCreated(blankBot, true);
      setAdaptiveName('');
    } catch (err) {
      setAdaptiveError(err instanceof Error ? err.message : 'Could not create adaptive bot.');
    }
  };

  return (
    <div className="space-y-8">
      {/* Dual-Method Complete Player Emulation Studio */}
      <section className="glass-panel rounded-3xl p-6 md:p-8">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-slate-300/60">
          <div>
            <h1 className="font-display text-2xl md:text-3xl font-semibold text-slate-900 tracking-tight">
              Train a Complete Player Emulation
            </h1>
            <p className="mt-1.5 text-sm text-slate-600 max-w-2xl">
              Every bot starts from scratch with zero preset openings. Import real Chess.com games or train live by playing to replicate a player&apos;s exact phase playing levels, error profile, opening repertoires, piece preferences, and strategic habits.
            </p>
          </div>

          {/* Method Switcher */}
          <div className="inline-flex p-1 rounded-xl silver-inset shrink-0">
            <button
              type="button"
              onClick={() => setMethodTab('chesscom')}
              className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                methodTab === 'chesscom'
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              1. Chess.com Import
            </button>
            <button
              type="button"
              onClick={() => setMethodTab('adaptive')}
              className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                methodTab === 'adaptive'
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              2. Live Adaptive Play
            </button>
          </div>
        </div>

        {/* Method 1 Form: Chess.com Username / PGN */}
        {methodTab === 'chesscom' ? (
          <form onSubmit={handleChessComImport} className="mt-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="chesscom-username" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Chess.com Username
                  </label>
                  <input
                    id="chesscom-username"
                    type="text"
                    value={chessComUsername}
                    onChange={(e) => setChessComUsername(e.target.value)}
                    placeholder="e.g. hikaru, gothamchess"
                    className="w-full px-3.5 py-2.5 rounded-xl silver-inset text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label htmlFor="chesscom-bot-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Custom Bot Name (Optional)
                  </label>
                  <input
                    id="chesscom-bot-name"
                    type="text"
                    value={chessComBotName}
                    onChange={(e) => setChessComBotName(e.target.value)}
                    placeholder="Defaults to username"
                    maxLength={48}
                    className="w-full px-3.5 py-2.5 rounded-xl silver-inset text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>

              {/* Optional PGN Paste Toggle */}
              <div>
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setShowPgnBox((prev) => !prev)}
                    className="text-xs font-semibold text-slate-700 hover:text-slate-900 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {showPgnBox ? 'Hide PGN Paste Input' : 'Or Train Directly from PGN Games'}
                  </button>
                  {showPgnBox && (
                    <button
                      type="button"
                      onClick={() => {
                        setCustomPgn(SAMPLE_TRAINING_PGN);
                        if (!chessComBotName) setChessComBotName('Club Rapid Clone');
                      }}
                      className="text-xs font-semibold text-blue-700 hover:text-blue-900 cursor-pointer"
                    >
                      Load Sample PGN Pack
                    </button>
                  )}
                </div>

                {showPgnBox && (
                  <textarea
                    aria-label="PGN games to train bot from"
                    rows={5}
                    value={customPgn}
                    onChange={(e) => setCustomPgn(e.target.value)}
                    placeholder="Paste one or more Chess.com PGN games here..."
                    className="mt-2 w-full px-3.5 py-2.5 rounded-xl silver-inset font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                )}
              </div>

              {importError && (
                <p role="alert" className="text-xs font-medium text-red-700 bg-red-50/90 border border-red-200 rounded-xl px-3.5 py-2.5">
                  {importError}
                </p>
              )}

              {importSuccess && (
                <p role="status" className="text-xs font-medium text-emerald-800 bg-emerald-50/90 border border-emerald-200 rounded-xl px-3.5 py-2.5 leading-relaxed">
                  {importSuccess}
                </p>
              )}

              <button
                type="submit"
                disabled={isImporting}
                className="silver-button-primary px-5 py-2.5 rounded-xl text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-50 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                {isImporting ? 'Analyzing Level & Strategy...' : 'Import & Emulate Player'}
              </button>
            </div>

            {/* Piece Sculpt Selector */}
            <div className="lg:col-span-5">
              <span className="block text-xs font-semibold text-slate-700 mb-2">
                Sculpted Bot Piece Portrait
              </span>
              <div className="grid grid-cols-3 gap-3">
                {AVATAR_OPTIONS.map((opt) => {
                  const selected = chessComAvatar === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setChessComAvatar(opt.key)}
                      className={`p-3 rounded-2xl flex flex-col items-center gap-2 transition-all cursor-pointer ${
                        selected
                          ? 'bg-slate-900 text-white shadow-md'
                          : 'silver-inset text-slate-700 hover:bg-white/80'
                      }`}
                    >
                      <BotAvatar avatarKey={opt.key} name={opt.label} size="md" />
                      <span className="text-[11px] font-semibold whitespace-nowrap">{opt.label}</span>
                    </button>
                  );
                })}
              </div>
              <p className="mt-3 text-xs text-slate-500 leading-relaxed">
                Evaluates sampled opening, middlegame, and endgame positions to measure true phase Elos, ACPL, blunder frequency, tactical accuracy, White/Black repertoires, castling wing, queen-trade appetite, and bishop/knight preferences.
              </p>
            </div>
          </form>
        ) : (
          /* Method 2 Form: Live Adaptive Scratch Trainer */
          <form onSubmit={handleCreateAdaptiveBot} className="mt-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 space-y-4">
              <div>
                <label htmlFor="adaptive-bot-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  New Adaptive Bot Name
                </label>
                <input
                  id="adaptive-bot-name"
                  type="text"
                  value={adaptiveName}
                  onChange={(e) => setAdaptiveName(e.target.value)}
                  placeholder="e.g. Glass Mirror v1"
                  maxLength={48}
                  className="w-full px-3.5 py-2.5 rounded-xl silver-inset text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="silver-inset rounded-2xl p-4 text-xs text-slate-600 space-y-1.5 leading-relaxed">
                <p className="font-semibold text-slate-800">How Live Playing-Level & Strategy Adaptation Works</p>
                <p>
                  Starts completely blank (0 learned moves, empty opening book, neutral 50/50 traits). Every move you play is evaluated live to mirror your phase playing Elo, blunder rate, named openings, castling preference, piece affinity, queen-trade habits, and attacking tempo.
                </p>
              </div>

              {adaptiveError && (
                <p role="alert" className="text-xs font-medium text-red-700 bg-red-50/90 border border-red-200 rounded-xl px-3.5 py-2.5">
                  {adaptiveError}
                </p>
              )}

              <button
                type="submit"
                className="silver-button-primary px-5 py-2.5 rounded-xl text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Create & Start Adaptive Match
              </button>
            </div>

            <div className="lg:col-span-5">
              <span className="block text-xs font-semibold text-slate-700 mb-2">
                Sculpted Bot Piece Portrait
              </span>
              <div className="grid grid-cols-3 gap-3">
                {AVATAR_OPTIONS.map((opt) => {
                  const selected = adaptiveAvatar === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setAdaptiveAvatar(opt.key)}
                      className={`p-3 rounded-2xl flex flex-col items-center gap-2 transition-all cursor-pointer ${
                        selected
                          ? 'bg-slate-900 text-white shadow-md'
                          : 'silver-inset text-slate-700 hover:bg-white/80'
                      }`}
                    >
                      <BotAvatar avatarKey={opt.key} name={opt.label} size="md" />
                      <span className="text-[11px] font-semibold whitespace-nowrap">{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </form>
        )}
      </section>

      {/* Trained Bot Roster with Full Emulation Dossiers */}
      <section>
        <div className="flex items-baseline justify-between mb-4">
          <h2 className="font-display text-xl font-semibold text-slate-900">
            Trained Player Emulations & Human-Match Ratings
          </h2>
          <span className="text-xs text-slate-600 font-mono">{bots.length} bots active</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 items-start">
          {bots.map((bot) => {
            const isOwner = bot.ownerId === currentUserId;
            const em = ensureBotEmulation(bot);
            const expanded = Boolean(expandedBotIds[bot.id]);

            return (
              <article key={bot.id} className="glass-panel rounded-2xl p-5 flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <BotAvatar avatarKey={bot.avatarKey} name={bot.name} size="md" />
                      <div className="min-w-0">
                        <h3 className="font-display text-base font-semibold text-slate-900 truncate">
                          {bot.name}
                        </h3>
                        <p className="text-xs font-medium text-blue-800 truncate">
                          {em.archetype}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate mt-0.5">
                          {bot.trainingMethod === 'chesscom'
                            ? `Chess.com · ${bot.sourceUsername || 'PGN'}`
                            : 'Adaptive Scratch'}
                          {' · '}by {bot.ownerName}
                        </p>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="font-mono text-lg font-semibold text-slate-900">{bot.elo}</div>
                      <div className="text-[11px] text-slate-500">Bot Elo</div>
                    </div>
                  </div>

                  {/* Phase Playing Levels Strip (unboxed tabular figures) */}
                  <div className="mt-4 pt-3 border-t border-slate-300/60 grid grid-cols-3 gap-2 text-center">
                    <div>
                      <div className="text-[11px] text-slate-500">Opening</div>
                      <div className="font-mono text-sm font-semibold text-slate-900">{em.openingElo}</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Middlegame</div>
                      <div className="font-mono text-sm font-semibold text-slate-900">{em.middlegameElo}</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Endgame</div>
                      <div className="font-mono text-sm font-semibold text-slate-900">{em.endgameElo}</div>
                    </div>
                  </div>

                  {/* Clean unboxed human-match + error profile row */}
                  <div className="mt-3 pt-3 border-t border-slate-300/60 flex items-center justify-between text-xs text-slate-600 font-mono">
                    <span>
                      {bot.wins}W · {bot.draws}D · {bot.losses}L
                    </span>
                    <span>
                      {em.avgCentipawnLoss} ACPL · {em.blunderRate}% Blnd
                    </span>
                  </div>

                  {/* Named Opening Repertoire (clean inline text, zero pills) */}
                  {(em.whiteOpenings.length > 0 || em.blackOpenings.length > 0) && (
                    <div className="mt-3 pt-3 border-t border-slate-300/60 space-y-1 text-xs">
                      {em.whiteOpenings.length > 0 && (
                        <div className="text-slate-700 truncate">
                          <span className="text-slate-500 font-medium">White: </span>
                          {em.whiteOpenings.slice(0, 2).join(' · ')}
                        </div>
                      )}
                      {em.blackOpenings.length > 0 && (
                        <div className="text-slate-700 truncate">
                          <span className="text-slate-500 font-medium">Black: </span>
                          {em.blackOpenings.slice(0, 2).join(' · ')}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Core Style Meters */}
                  <div className="mt-3.5 space-y-1.5 text-xs">
                    {(
                      [
                        ['Aggression', bot.style.aggression],
                        ['Tactical', bot.style.tactical],
                        ['Positional', bot.style.positional],
                        ['Endgame', bot.style.endgame],
                      ] as const
                    ).map(([label, val]) => (
                      <div key={label} className="flex items-center gap-2.5">
                        <span className="w-20 text-slate-600">{label}</span>
                        <div className="flex-1 h-1.5 rounded-full bg-slate-300/70 overflow-hidden">
                          <div className="h-full bg-slate-800" style={{ width: `${val}%` }} />
                        </div>
                        <span className="w-7 text-right font-mono text-slate-700 font-medium">{val}</span>
                      </div>
                    ))}
                  </div>

                  {/* Expandable Complete Strategic DNA & Error Breakdown */}
                  {expanded && (
                    <div className="mt-4 pt-3.5 border-t border-slate-300/60 space-y-3 text-xs">
                      <p className="text-slate-600 leading-relaxed">{em.strategySummary}</p>

                      <div className="silver-inset rounded-xl p-3 space-y-1.5 font-mono text-[11px] text-slate-700">
                        <div className="flex justify-between">
                          <span className="text-slate-500">Error Profile</span>
                          <span>
                            {em.blunderRate}% Blnd · {em.mistakeRate}% Mstk · {em.inaccuracyRate}% Inacc
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">Tactical Find Rate</span>
                          <span>{em.tacticalFindRate}%</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">Castling Habit</span>
                          <span>{formatCastlingLabel(em.castlingPreference)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">Piece Affinity</span>
                          <span>{formatPieceBias(em.bishopVsKnightBias)}</span>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        {(
                          [
                            ['Queen Trades', em.queenTradeTendency],
                            ['Exchanges', em.exchangeAppetite],
                            ['Pawn Storms', em.pawnStormRate],
                            ['King Safety', em.kingSafetyPriority],
                            ['Sacrifices', em.sacrificeAppetite],
                          ] as const
                        ).map(([label, val]) => (
                          <div key={label} className="flex items-center gap-2.5">
                            <span className="w-24 text-slate-600">{label}</span>
                            <div className="flex-1 h-1.5 rounded-full bg-slate-300/70 overflow-hidden">
                              <div className="h-full bg-blue-700/85" style={{ width: `${val}%` }} />
                            </div>
                            <span className="w-7 text-right font-mono text-slate-700 font-medium">{val}</span>
                          </div>
                        ))}
                      </div>

                      <div className="text-[11px] text-slate-500 font-mono">
                        {bot.openingBook.length} book positions · {bot.adaptiveMovesLearned} moves analyzed
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => onPlayBot(bot.id)}
                    className="silver-button-primary flex-1 py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Play Bot
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleExpand(bot.id)}
                    className="silver-button-secondary py-2 px-3 rounded-xl text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {expanded ? 'Hide DNA' : 'Strategy DNA'}
                    {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>
                  {isOwner && (
                    <button
                      type="button"
                      aria-label={`Delete ${bot.name}`}
                      onClick={() => onDeleteBot(bot.id)}
                      className="silver-button-secondary p-2 rounded-xl text-slate-600 hover:text-red-700 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
};
