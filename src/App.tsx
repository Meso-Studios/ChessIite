import React, { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { LogIn, LogOut } from 'lucide-react';
import { auth, signInWithGoogle, signOutAccount } from './firebase/client';
import {
  createBotInFirestore,
  deleteBotInFirestore,
  ensureUserDocuments,
  publishPuzzleInFirestore,
  recordBotHumanMatchResult,
  recordPuzzleAttemptInFirestore,
  saveAnalyzedGameInFirestore,
  subscribePublishedPuzzles,
  subscribePublicBots,
  subscribeUserGames,
  updateBotTrainingInFirestore,
  updateUserPerformanceProfile,
} from './firebase/repository';
import type {
  AnalyzedGameRecord,
  ChessBot,
  EffortSettings,
  GamePuzzle,
  UserPerformanceProfile,
} from './chess/types';
import { analyzeGamePgn, extractPuzzlesFromAnalysis } from './chess/analysis';
import { adaptBotFromCompletedGame } from './chess/trainer';
import {
  calculateAccountPerformanceElo,
  calculateBotEloUpdate,
  calculatePuzzleEloUpdate,
} from './chess/ratings';
import { SEED_ANALYZED_GAMES, SEED_BOTS, SEED_PUZZLES } from './chess/seedData';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PlayArenaView } from './components/PlayArenaView';
import { BotLabView } from './components/BotLabView';
import { AnalysisView } from './components/AnalysisView';
import { PuzzlesView } from './components/PuzzlesView';
import { RatingsProfileView } from './components/RatingsProfileView';

type ActiveView = 'arena' | 'bot-lab' | 'analysis' | 'puzzles' | 'ratings';

const NAV_ITEMS: Array<{ id: ActiveView; label: string }> = [
  { id: 'arena', label: 'Arena' },
  { id: 'bot-lab', label: 'Bot Lab' },
  { id: 'analysis', label: 'Analysis' },
  { id: 'puzzles', label: 'Puzzles' },
  { id: 'ratings', label: 'Ratings' },
];

function mergeById<T extends { id: string }>(remote: T[], seed: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of seed) map.set(item.id, item);
  for (const item of remote) map.set(item.id, item);
  return Array.from(map.values());
}

function AppContent() {
  const [activeView, setActiveView] = useState<ActiveView>('arena');
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  // Domain state seeded with deterministic showcases so the entire app works immediately
  const [localBots, setLocalBots] = useState<ChessBot[]>(SEED_BOTS);
  const [remoteBots, setRemoteBots] = useState<ChessBot[]>([]);
  const [selectedBotId, setSelectedBotId] = useState<string>(SEED_BOTS[0].id);

  const [localGames, setLocalGames] = useState<AnalyzedGameRecord[]>(SEED_ANALYZED_GAMES);
  const [remoteGames, setRemoteGames] = useState<AnalyzedGameRecord[]>([]);

  const [localPuzzles, setLocalPuzzles] = useState<GamePuzzle[]>(SEED_PUZZLES);
  const [remotePuzzles, setRemotePuzzles] = useState<GamePuzzle[]>([]);
  const [solvedPuzzleIds, setSolvedPuzzleIds] = useState<string[]>([]);

  const [analysisTarget, setAnalysisTarget] = useState<{ pgn: string; gameId: string }>({
    pgn: SEED_ANALYZED_GAMES[0].pgn,
    gameId: SEED_ANALYZED_GAMES[0].id,
  });

  const [effort, setEffort] = useState<EffortSettings>({
    effortLevel: 65,
    compareMode: 'matched',
    emulateExactLevel: true,
  });

  const [remoteProfile, setRemoteProfile] = useState<UserPerformanceProfile | null>(null);

  const bots = useMemo(() => mergeById(remoteBots, localBots), [remoteBots, localBots]);
  const games = useMemo(() => {
    const merged = mergeById(remoteGames, localGames);
    return merged.sort((a, b) => (b.createdAtIso ?? '').localeCompare(a.createdAtIso ?? ''));
  }, [remoteGames, localGames]);
  const puzzles = useMemo(() => mergeById(remotePuzzles, localPuzzles), [remotePuzzles, localPuzzles]);

  // Dynamically derive Implied Performance Elo directly from analyzed games (non-incremental)
  const computedPerformance = useMemo(() => calculateAccountPerformanceElo(games), [games]);

  const activeProfile: UserPerformanceProfile = useMemo(() => {
    return {
      uid: user?.uid ?? 'local_guest',
      displayName: user?.displayName ?? remoteProfile?.displayName ?? 'Guest Tactician',
      chessComUsername: remoteProfile?.chessComUsername ?? '',
      performanceElo: computedPerformance.performanceElo,
      peakPerformanceElo: computedPerformance.peakPerformanceElo,
      averageAccuracy: computedPerformance.averageAccuracy,
      gamesPlayed: games.length,
      puzzlesSolved: Math.max(remoteProfile?.puzzlesSolved ?? 0, solvedPuzzleIds.length),
    };
  }, [user, remoteProfile, computedPerformance, games.length, solvedPuzzleIds.length]);

  // Listen to Firebase Auth state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        try {
          const prof = await ensureUserDocuments(nextUser);
          setRemoteProfile(prof);
        } catch (err) {
          console.error('Failed to ensure user profile documents:', err);
        }
      } else {
        setRemoteProfile(null);
        setRemoteBots([]);
        setRemoteGames([]);
        setRemotePuzzles([]);
      }
    });
    return () => unsub();
  }, []);

  // Attach Firestore real-time listeners ONLY when auth is ready and user is authenticated
  useEffect(() => {
    if (!authReady || !user) return;
    const unsubBots = subscribePublicBots((nextBots) => setRemoteBots(nextBots));
    const unsubGames = subscribeUserGames(user.uid, (nextGames) => setRemoteGames(nextGames));
    const unsubPuzzles = subscribePublishedPuzzles((nextPuzzles) => setRemotePuzzles(nextPuzzles));
    return () => {
      unsubBots();
      unsubGames();
      unsubPuzzles();
    };
  }, [authReady, user]);

  const handleSignIn = async () => {
    setAuthNotice(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthNotice(err instanceof Error ? err.message : 'Google sign-in was cancelled.');
    }
  };

  const handleSignOut = async () => {
    setAuthNotice(null);
    await signOutAccount();
  };

  const handleBotCreated = async (newBot: ChessBot, playImmediately: boolean) => {
    setLocalBots((prev) => [newBot, ...prev]);
    setSelectedBotId(newBot.id);
    if (playImmediately) {
      setActiveView('arena');
    }
    if (user) {
      try {
        await createBotInFirestore({
          ...newBot,
          ownerId: user.uid,
          ownerName: user.displayName || 'Chess Player',
        });
      } catch (err) {
        console.error('Firestore bot creation failed:', err);
      }
    }
  };

  const handleAdaptiveBotUpdate = async (updatedBot: ChessBot) => {
    setLocalBots((prev) => prev.map((b) => (b.id === updatedBot.id ? updatedBot : b)));
    if (user && updatedBot.ownerId === user.uid) {
      try {
        await updateBotTrainingInFirestore(updatedBot);
      } catch (err) {
        console.error('Firestore adaptive update failed:', err);
      }
    }
  };

  const handleDeleteBot = async (botId: string) => {
    setLocalBots((prev) => prev.filter((b) => b.id !== botId));
    if (selectedBotId === botId) {
      const remaining = bots.filter((b) => b.id !== botId);
      if (remaining[0]) setSelectedBotId(remaining[0].id);
    }
    if (user) {
      try {
        await deleteBotInFirestore(botId);
      } catch (err) {
        console.error('Firestore bot delete failed:', err);
      }
    }
  };

  const handlePublishPuzzles = async (extracted: GamePuzzle[]): Promise<number> => {
    const existingIds = new Set(puzzles.map((p) => p.id));
    const novel = extracted.filter((p) => !existingIds.has(p.id));
    if (novel.length === 0) return 0;

    setLocalPuzzles((prev) => [...novel, ...prev]);

    if (user) {
      for (const puz of novel) {
        try {
          await publishPuzzleInFirestore({
            ...puz,
            sourceUserId: user.uid,
            sourcePlayerName: user.displayName || activeProfile.displayName,
          });
        } catch (err) {
          console.error('Firestore puzzle publish failed:', err);
        }
      }
    }
    return novel.length;
  };

  const handleMatchFinished = async (payload: {
    bot: ChessBot;
    playerColor: 'w' | 'b';
    result: 'win' | 'loss' | 'draw';
    termination: string;
    pgn: string;
    effortLevel: number;
    openAnalysisAfter: boolean;
  }) => {
    const { bot, playerColor, result, termination, pgn, effortLevel, openAnalysisAfter } = payload;

    // 1. Run Stockfish-grade analysis to calculate accuracy, classifications & Implied Game Elo
    const analysis = analyzeGamePgn(pgn, {
      depth: 2,
      whiteOpponentElo: playerColor === 'w' ? bot.elo : activeProfile.performanceElo,
      blackOpponentElo: playerColor === 'b' ? bot.elo : activeProfile.performanceElo,
    });

    const playerAccuracy = playerColor === 'w' ? analysis.whiteAccuracy : analysis.blackAccuracy;
    const botAccuracy = playerColor === 'w' ? analysis.blackAccuracy : analysis.whiteAccuracy;
    const avgCentipawnLoss = playerColor === 'w' ? analysis.whiteAvgCpLoss : analysis.blackAvgCpLoss;
    const impliedElo = playerColor === 'w' ? analysis.whiteImpliedElo : analysis.blackImpliedElo;
    const classifications =
      playerColor === 'w' ? analysis.whiteClassifications : analysis.blackClassifications;

    const gameId = `game_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const record: AnalyzedGameRecord = {
      id: gameId,
      userId: user?.uid ?? 'local_guest',
      botId: bot.id,
      botName: bot.name,
      botElo: bot.elo,
      effortLevel,
      playerColor,
      result,
      termination,
      pgn: analysis.pgn,
      moveCount: Math.ceil(analysis.moves.length / 2),
      playerAccuracy,
      botAccuracy,
      avgCentipawnLoss,
      impliedElo,
      classifications,
      createdAtIso: new Date().toISOString(),
    };

    const nextGames = [record, ...games];
    setLocalGames((prev) => [record, ...prev]);
    setAnalysisTarget({ pgn: analysis.pgn, gameId });

    // 2. Update Bot Elo based on its match performance against this real human player
    const botScore: 0 | 0.5 | 1 = result === 'win' ? 0 : result === 'loss' ? 1 : 0.5;
    const { newElo } = calculateBotEloUpdate(
      bot.elo,
      activeProfile.performanceElo,
      botScore,
      bot.gamesVsHumans
    );
    const updatedBotStats = {
      elo: newElo,
      gamesVsHumans: bot.gamesVsHumans + 1,
      wins: bot.wins + (botScore === 1 ? 1 : 0),
      draws: bot.draws + (botScore === 0.5 ? 1 : 0),
      losses: bot.losses + (botScore === 0 ? 1 : 0),
    };

    const calibratedBot =
      bot.trainingMethod === 'adaptive'
        ? adaptBotFromCompletedGame(bot, analysis, playerColor)
        : bot;

    setLocalBots((prev) =>
      prev.map((b) =>
        b.id === bot.id
          ? {
              ...b,
              ...updatedBotStats,
              emulation: calibratedBot.emulation ?? b.emulation,
              trainingGamesCount: b.trainingMethod === 'adaptive' ? b.trainingGamesCount + 1 : b.trainingGamesCount,
            }
          : b
      )
    );

    // 3. Extract any checkmates or brilliant/best tactical puzzles from this match automatically
    const extracted = extractPuzzlesFromAnalysis(analysis, {
      sourceGameId: gameId,
      sourceUserId: user?.uid ?? 'local_guest',
      sourcePlayerName: activeProfile.displayName,
    });
    if (extracted.length > 0) {
      await handlePublishPuzzles(extracted);
    }

    // 4. Sync game, bot Elo, and recalculated Implied Performance Elo to Firebase when signed in
    if (user) {
      try {
        await saveAnalyzedGameInFirestore(record);
        const isRemoteBot = remoteBots.some((rb) => rb.id === bot.id);
        if (isRemoteBot) {
          await recordBotHumanMatchResult(bot.id, updatedBotStats);
          if (bot.trainingMethod === 'adaptive' && bot.ownerId === user.uid) {
            await updateBotTrainingInFirestore({
              ...calibratedBot,
              trainingGamesCount: bot.trainingGamesCount + 1,
            });
          }
        }
        const nextPerf = calculateAccountPerformanceElo(nextGames);
        await updateUserPerformanceProfile(user.uid, {
          performanceElo: nextPerf.performanceElo,
          peakPerformanceElo: nextPerf.peakPerformanceElo,
          averageAccuracy: nextPerf.averageAccuracy,
          gamesPlayed: nextGames.length,
          puzzlesSolved: activeProfile.puzzlesSolved,
        });
      } catch (err) {
        console.error('Firestore match sync failed:', err);
      }
    }

    if (openAnalysisAfter) {
      setActiveView('analysis');
    }
  };

  const handlePuzzleAttempted = async (puzzle: GamePuzzle, solved: boolean) => {
    if (solved && !solvedPuzzleIds.includes(puzzle.id)) {
      setSolvedPuzzleIds((prev) => [...prev, puzzle.id]);
    }
    const { newElo } = calculatePuzzleEloUpdate(
      puzzle.difficultyElo,
      activeProfile.performanceElo,
      solved
    );
    const nextStats = {
      difficultyElo: newElo,
      attempts: puzzle.attempts + 1,
      solves: puzzle.solves + (solved ? 1 : 0),
    };

    setLocalPuzzles((prev) =>
      prev.map((p) => (p.id === puzzle.id ? { ...p, ...nextStats } : p))
    );

    if (user) {
      const isRemotePuzzle = remotePuzzles.some((rp) => rp.id === puzzle.id);
      if (isRemotePuzzle) {
        try {
          await recordPuzzleAttemptInFirestore(puzzle.id, nextStats);
        } catch (err) {
          console.error('Firestore puzzle attempt update failed:', err);
        }
      }
      if (solved) {
        try {
          await updateUserPerformanceProfile(user.uid, {
            performanceElo: activeProfile.performanceElo,
            peakPerformanceElo: activeProfile.peakPerformanceElo,
            averageAccuracy: activeProfile.averageAccuracy,
            gamesPlayed: activeProfile.gamesPlayed,
            puzzlesSolved: activeProfile.puzzlesSolved + 1,
          });
        } catch (err) {
          console.error('Firestore puzzlesSolved update failed:', err);
        }
      }
    }
  };

  return (
    <div className="min-h-screen flex flex-col">
      {/* Strict 3-Zone Top Navigation Bar (Brand | 5 Nav Links | 1 Primary Action) */}
      <header className="glass-bar sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-element Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveView('arena')}
            className="font-display text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Argentum
          </button>

          {/* Zone 2: 5 Clean Single-Line Nav Links */}
          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-7 text-sm font-medium">
            {NAV_ITEMS.map((item) => {
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveView(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 cursor-pointer ${
                    active
                      ? 'text-slate-950 border-slate-900 font-semibold'
                      : 'text-slate-600 border-transparent hover:text-slate-900 hover:border-slate-400'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="shrink-0">
            {user ? (
              <button
                type="button"
                onClick={handleSignOut}
                className="silver-button-secondary px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span className="max-w-[110px] truncate">{activeProfile.displayName}</span>
                <LogOut className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSignIn}
                className="silver-button-primary px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" />
                Sign In
              </button>
            )}
          </div>
        </div>

        {/* Compact Mobile Navigation Row */}
        <nav
          aria-label="Mobile navigation"
          className="md:hidden px-4 pb-2.5 flex items-center justify-between gap-1 overflow-x-auto"
        >
          {NAV_ITEMS.map((item) => {
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveView(item.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  active ? 'bg-slate-900 text-white' : 'text-slate-600'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Content Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 md:py-8">
        {authNotice && (
          <div role="alert" className="mb-5 glass-panel rounded-xl px-4 py-2.5 text-xs text-slate-700 flex items-center justify-between">
            <span>{authNotice}</span>
            <button
              type="button"
              onClick={() => setAuthNotice(null)}
              className="font-semibold text-slate-900 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {activeView === 'arena' && (
          <PlayArenaView
            bots={bots}
            selectedBotId={selectedBotId}
            onSelectBot={setSelectedBotId}
            playerName={activeProfile.displayName}
            playerPerformanceElo={activeProfile.performanceElo}
            effort={effort}
            onChangeEffort={setEffort}
            onAdaptiveBotUpdate={handleAdaptiveBotUpdate}
            onMatchFinished={handleMatchFinished}
            onNavigateToBotLab={() => setActiveView('bot-lab')}
          />
        )}

        {activeView === 'bot-lab' && (
          <BotLabView
            bots={bots}
            currentUserId={activeProfile.uid}
            currentUserName={activeProfile.displayName}
            onBotCreated={handleBotCreated}
            onPlayBot={(botId) => {
              setSelectedBotId(botId);
              setActiveView('arena');
            }}
            onDeleteBot={handleDeleteBot}
          />
        )}

        {activeView === 'analysis' && (
          <AnalysisView
            initialPgn={analysisTarget.pgn}
            initialGameId={analysisTarget.gameId}
            playerName={activeProfile.displayName}
            userId={activeProfile.uid}
            onPublishPuzzles={handlePublishPuzzles}
          />
        )}

        {activeView === 'puzzles' && (
          <PuzzlesView
            puzzles={puzzles}
            playerPerformanceElo={activeProfile.performanceElo}
            solvedPuzzleIds={solvedPuzzleIds}
            onPuzzleAttempted={handlePuzzleAttempted}
          />
        )}

        {activeView === 'ratings' && (
          <RatingsProfileView
            profile={activeProfile}
            isSignedIn={Boolean(user)}
            onSignIn={handleSignIn}
            games={games}
            bots={bots}
            onReviewGame={(g) => {
              setAnalysisTarget({ pgn: g.pgn, gameId: g.id });
              setActiveView('analysis');
            }}
            onChallengeBot={(botId) => {
              setSelectedBotId(botId);
              setActiveView('arena');
            }}
          />
        )}
      </main>

      {/* Quiet Editorial Footer */}
      <footer className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 border-t border-slate-300/60 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
        <span>Argentum Chess — Custom Bot Training, Engine Review & Implied Performance Elo</span>
        <span className="font-mono">
          {bots.length} Trained Bots · {puzzles.length} Community Puzzles
        </span>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}
