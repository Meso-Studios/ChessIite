import React, { useMemo } from 'react';
import { Award, Microscope, Play, TrendingUp } from 'lucide-react';
import type { AnalyzedGameRecord, ChessBot, UserPerformanceProfile } from '../chess/types';
import { ensureBotEmulation } from '../chess/emulation';
import { BotAvatar } from './BotAvatar';

interface RatingsProfileViewProps {
  profile: UserPerformanceProfile;
  isSignedIn: boolean;
  onSignIn: () => void;
  games: AnalyzedGameRecord[];
  bots: ChessBot[];
  onReviewGame: (game: AnalyzedGameRecord) => void;
  onChallengeBot: (botId: string) => void;
}

export const RatingsProfileView: React.FC<RatingsProfileViewProps> = ({
  profile,
  isSignedIn,
  onSignIn,
  games,
  bots,
  onReviewGame,
  onChallengeBot,
}) => {
  const sortedBots = useMemo(
    () => [...bots].sort((a, b) => b.elo - a.elo),
    [bots]
  );

  // SVG trajectory points for game implied Elo history (oldest -> newest)
  const chartData = useMemo(() => {
    const ordered = [...games].reverse();
    if (ordered.length === 0) return null;
    const minElo = Math.max(400, Math.min(...ordered.map((g) => g.impliedElo), profile.performanceElo) - 150);
    const maxElo = Math.min(3100, Math.max(...ordered.map((g) => g.impliedElo), profile.performanceElo) + 150);
    const span = Math.max(200, maxElo - minElo);
    const w = 540;
    const h = 140;

    const points = ordered.map((g, idx) => {
      const x = ordered.length === 1 ? w / 2 : 24 + (idx / (ordered.length - 1)) * (w - 48);
      const y = h - 18 - ((g.impliedElo - minElo) / span) * (h - 36);
      return { x, y, elo: g.impliedElo, acc: g.playerAccuracy, botName: g.botName };
    });

    const perfLineY = h - 18 - ((profile.performanceElo - minElo) / span) * (h - 36);
    return { points, perfLineY, minElo, maxElo, w, h };
  }, [games, profile.performanceElo]);

  return (
    <div className="space-y-8">
      {/* Implied Performance Elo Hero Section */}
      <section className="glass-panel rounded-3xl p-6 md:p-8">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 pb-6 border-b border-slate-300/60">
          <div className="max-w-2xl">
            <h1 className="font-display text-2xl md:text-3xl font-semibold text-slate-900 tracking-tight">
              Implied Performance Elo — {profile.displayName}
            </h1>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              Unlike traditional win/loss ladders that increment +8 or -8 points per match, your account rating measures what Elo your actual chess quality implies — calculated directly from accuracy, average centipawn loss, and weighted toward your strongest demonstrated games.
            </p>
          </div>

          {!isSignedIn && (
            <button
              type="button"
              onClick={onSignIn}
              className="silver-button-primary px-5 py-2.5 rounded-xl text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer self-start"
            >
              Sign in with Google to Sync Cloud Profile
            </button>
          )}
        </div>

        {/* 4-Metric Tabular Strip */}
        <div className="mt-6 grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="silver-inset rounded-2xl p-4">
            <div className="text-xs font-medium text-slate-500">Demonstrated Performance Elo</div>
            <div className="font-mono text-3xl font-semibold text-slate-900 mt-1">
              {profile.performanceElo}
            </div>
            <div className="text-[11px] text-blue-700 font-medium mt-1">
              Quality & peak-game weighted
            </div>
          </div>

          <div className="silver-inset rounded-2xl p-4">
            <div className="text-xs font-medium text-slate-500">Peak Single-Game Elo</div>
            <div className="font-mono text-3xl font-semibold text-slate-900 mt-1">
              {profile.peakPerformanceElo}
            </div>
            <div className="text-[11px] text-slate-500 mt-1">
              Best demonstrated level
            </div>
          </div>

          <div className="silver-inset rounded-2xl p-4">
            <div className="text-xs font-medium text-slate-500">Average Move Accuracy</div>
            <div className="font-mono text-3xl font-semibold text-slate-900 mt-1">
              {profile.averageAccuracy.toFixed(1)}%
            </div>
            <div className="text-[11px] text-slate-500 mt-1 font-mono">
              Across {games.length} analyzed games
            </div>
          </div>

          <div className="silver-inset rounded-2xl p-4">
            <div className="text-xs font-medium text-slate-500">Community Puzzles Solved</div>
            <div className="font-mono text-3xl font-semibold text-slate-900 mt-1">
              {profile.puzzlesSolved}
            </div>
            <div className="text-[11px] text-slate-500 mt-1">
              Extracted from real games
            </div>
          </div>
        </div>

        {/* Performance Trajectory Chart */}
        {chartData && (
          <div className="mt-6">
            <div className="flex items-center justify-between mb-2">
              <h2 className="font-display text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                <TrendingUp className="w-4 h-4 text-slate-700" />
                Game-by-Game Implied Elo vs Account Performance Ceiling
              </h2>
              <span className="font-mono text-xs text-slate-500">
                Dashed line = Current Implied Performance Elo ({profile.performanceElo})
              </span>
            </div>
            <svg
              viewBox={`0 0 ${chartData.w} ${chartData.h}`}
              className="w-full h-36 rounded-2xl silver-inset"
              role="img"
              aria-label="Chart of single-game implied Elo scores compared to overall performance Elo"
            >
              <line
                x1="16"
                y1={chartData.perfLineY}
                x2={chartData.w - 16}
                y2={chartData.perfLineY}
                stroke="#2563EB"
                strokeDasharray="5 4"
                strokeWidth="1.5"
              />
              {chartData.points.length > 1 && (
                <polyline
                  fill="none"
                  stroke="#0F172A"
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                  points={chartData.points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
                />
              )}
              {chartData.points.map((pt, i) => (
                <g key={i}>
                  <circle cx={pt.x} cy={pt.y} r="4.5" fill="#FFFFFF" stroke="#0F172A" strokeWidth="2" />
                  <text
                    x={pt.x}
                    y={Math.max(14, pt.y - 10)}
                    textAnchor="middle"
                    fontSize="10"
                    fill="#334155"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {pt.elo}
                  </text>
                </g>
              ))}
            </svg>
          </div>
        )}
      </section>

      {/* Two-Column Lower Section: Analyzed Games + Bot Elo Leaderboard */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Account Analyzed Games */}
        <section className="lg:col-span-7 glass-panel rounded-2xl p-6">
          <div className="flex items-baseline justify-between mb-4">
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Analyzed Game Ledger
            </h2>
            <span className="font-mono text-xs text-slate-500">{games.length} records</span>
          </div>

          {games.length === 0 ? (
            <p className="text-sm text-slate-600 py-4">
              Finish a game in the Arena to calculate its Stockfish accuracy and implied Performance Elo.
            </p>
          ) : (
            <div className="space-y-2.5">
              {games.map((g) => (
                <div
                  key={g.id}
                  className="silver-inset rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                      <span className="truncate">vs {g.botName}</span>
                      <span className="font-mono text-xs text-slate-500">({g.botElo})</span>
                    </div>
                    <p className="text-xs text-slate-600 font-mono mt-0.5">
                      {g.result.toUpperCase()} · {g.termination} · Effort {g.effortLevel}% · {g.playerAccuracy.toFixed(1)}% Acc · {g.avgCentipawnLoss} ACPL
                    </p>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <div className="text-right">
                      <div className="font-mono text-base font-semibold text-blue-700">
                        {g.impliedElo}
                      </div>
                      <div className="text-[10px] text-slate-500">Implied Elo</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onReviewGame(g)}
                      className="silver-button-secondary px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <Microscope className="w-3.5 h-3.5" />
                      Review
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Bot Elo Leaderboard (Rated Against Real Humans) */}
        <section className="lg:col-span-5 glass-panel rounded-2xl p-6">
          <div className="flex items-baseline justify-between mb-4">
            <h2 className="font-display text-lg font-semibold text-slate-900 flex items-center gap-2">
              <Award className="w-4 h-4 text-slate-700" />
              Bot Elo Leaderboard
            </h2>
            <span className="text-xs text-slate-500">vs Real Humans</span>
          </div>

          <div className="space-y-2.5">
            {sortedBots.map((bot, idx) => (
              <div
                key={bot.id}
                className="silver-inset rounded-xl p-3 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="font-mono text-xs font-semibold text-slate-500 w-5 text-center">
                    #{idx + 1}
                  </span>
                  <BotAvatar avatarKey={bot.avatarKey} name={bot.name} size="sm" />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 truncate">{bot.name}</div>
                    <div className="text-xs text-slate-500 truncate">
                      {ensureBotEmulation(bot).archetype} ·{' '}
                      <span className="font-mono">
                        {bot.wins}W-{bot.draws}D-{bot.losses}L
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <span className="font-mono text-sm font-semibold text-slate-900">{bot.elo}</span>
                  <button
                    type="button"
                    aria-label={`Challenge ${bot.name}`}
                    onClick={() => onChallengeBot(bot.id)}
                    className="silver-button-primary p-2 rounded-lg cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};
