import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './client';
import type {
  AnalyzedGameRecord,
  ChessBot,
  GamePuzzle,
  UserPerformanceProfile,
} from '../chess/types';
import { clamp } from '../chess/ratings';
import { ensureBotEmulation, sanitizeEmulationProfile } from '../chess/emulation';

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128) || 'id_default';
}

/**
 * Ensures both the public chess profile (/users/{uid}) and owner-only PII doc
 * (/users/{uid}/private/account) exist in Firestore for a signed-in Google user.
 */
export async function ensureUserDocuments(user: User): Promise<UserPerformanceProfile> {
  const uid = sanitizeId(user.uid);
  const publicRef = doc(db, 'users', uid);
  const privateRef = doc(db, 'users', uid, 'private', 'account');

  let profile: UserPerformanceProfile;

  try {
    const snap = await getDoc(publicRef);
    if (snap.exists()) {
      profile = snap.data() as UserPerformanceProfile;
    } else {
      const displayName = (user.displayName || 'Chess Player').trim().slice(0, 60) || 'Chess Player';
      const payload = {
        uid,
        displayName,
        chessComUsername: '',
        performanceElo: 1200,
        peakPerformanceElo: 1200,
        averageAccuracy: 0,
        gamesPlayed: 0,
        puzzlesSolved: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(publicRef, payload);
      profile = {
        uid,
        displayName,
        chessComUsername: '',
        performanceElo: 1200,
        peakPerformanceElo: 1200,
        averageAccuracy: 0,
        gamesPlayed: 0,
        puzzlesSolved: 0,
      };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }

  // Isolate PII (email) into owner-only private subcollection
  if (user.email) {
    try {
      const privSnap = await getDoc(privateRef);
      if (!privSnap.exists()) {
        await setDoc(privateRef, {
          uid,
          email: user.email.slice(0, 120),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${uid}/private/account`);
    }
  }

  return profile!;
}

export async function updateUserPerformanceProfile(
  uid: string,
  updates: {
    displayName?: string;
    chessComUsername?: string;
    performanceElo: number;
    peakPerformanceElo: number;
    averageAccuracy: number;
    gamesPlayed: number;
    puzzlesSolved: number;
  }
): Promise<void> {
  const safeUid = sanitizeId(uid);
  const ref = doc(db, 'users', safeUid);
  try {
    const payload: Record<string, unknown> = {
      performanceElo: clamp(Math.round(updates.performanceElo), 400, 3200),
      peakPerformanceElo: clamp(Math.round(updates.peakPerformanceElo), 400, 3200),
      averageAccuracy: clamp(Number(updates.averageAccuracy.toFixed(1)), 0, 100),
      gamesPlayed: Math.max(0, Math.round(updates.gamesPlayed)),
      puzzlesSolved: Math.max(0, Math.round(updates.puzzlesSolved)),
      updatedAt: serverTimestamp(),
    };
    if (updates.displayName !== undefined) {
      payload.displayName = updates.displayName.trim().slice(0, 60) || 'Chess Player';
    }
    if (updates.chessComUsername !== undefined) {
      payload.chessComUsername = updates.chessComUsername.trim().slice(0, 40);
    }
    await updateDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${safeUid}`);
  }
}

export function subscribePublicBots(
  onData: (bots: ChessBot[]) => void
): Unsubscribe {
  const q = query(collection(db, 'bots'), where('visibility', '==', 'public'));
  return onSnapshot(
    q,
    (snapshot) => {
      const bots = snapshot.docs.map((d) => {
        const raw = d.data() as ChessBot;
        return { ...raw, emulation: ensureBotEmulation(raw) };
      });
      onData(bots);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'bots');
    }
  );
}

export function subscribeUserGames(
  uid: string,
  onData: (games: AnalyzedGameRecord[]) => void
): Unsubscribe {
  const q = query(collection(db, 'games'), where('userId', '==', sanitizeId(uid)));
  return onSnapshot(
    q,
    (snapshot) => {
      const games = snapshot.docs.map((d) => {
        const data = d.data() as AnalyzedGameRecord;
        const ts = data.createdAt as { toDate?: () => Date } | undefined;
        return {
          ...data,
          createdAtIso: ts?.toDate ? ts.toDate().toISOString() : data.createdAtIso,
        };
      });
      games.sort((a, b) => (b.createdAtIso ?? '').localeCompare(a.createdAtIso ?? ''));
      onData(games);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'games');
    }
  );
}

export function subscribePublishedPuzzles(
  onData: (puzzles: GamePuzzle[]) => void
): Unsubscribe {
  const q = query(collection(db, 'puzzles'), where('isPublished', '==', true));
  return onSnapshot(
    q,
    (snapshot) => {
      const puzzles = snapshot.docs.map((d) => d.data() as GamePuzzle);
      onData(puzzles);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'puzzles');
    }
  );
}

export async function createBotInFirestore(bot: ChessBot): Promise<void> {
  const id = sanitizeId(bot.id);
  const ref = doc(db, 'bots', id);
  const sanitizedBook = bot.openingBook.slice(0, 40).map((entry) => ({
    fenKey: entry.fenKey.slice(0, 100),
    moveSan: entry.moveSan.slice(0, 16),
    count: Math.max(0, Math.min(10000, Math.round(entry.count))),
  }));

  try {
    await setDoc(ref, {
      id,
      ownerId: sanitizeId(bot.ownerId),
      ownerName: bot.ownerName.trim().slice(0, 60) || 'Player',
      name: bot.name.trim().slice(0, 48),
      avatarKey: bot.avatarKey,
      trainingMethod: bot.trainingMethod,
      sourceUsername: bot.sourceUsername.trim().slice(0, 40),
      visibility: bot.visibility,
      elo: clamp(Math.round(bot.elo), 400, 3200),
      gamesVsHumans: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      trainingGamesCount: Math.max(0, Math.min(50000, Math.round(bot.trainingGamesCount))),
      adaptiveMovesLearned: Math.max(0, Math.min(500000, Math.round(bot.adaptiveMovesLearned))),
      style: {
        aggression: clamp(Math.round(bot.style.aggression), 0, 100),
        tactical: clamp(Math.round(bot.style.tactical), 0, 100),
        positional: clamp(Math.round(bot.style.positional), 0, 100),
        endgame: clamp(Math.round(bot.style.endgame), 0, 100),
        openingDepth: clamp(Math.round(bot.style.openingDepth), 0, 100),
        riskTolerance: clamp(Math.round(bot.style.riskTolerance), 0, 100),
        blunderTendency: clamp(Math.round(bot.style.blunderTendency), 0, 100),
      },
      openingBook: sanitizedBook,
      emulation: sanitizeEmulationProfile(ensureBotEmulation(bot)),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `bots/${id}`);
  }
}

export async function updateBotTrainingInFirestore(bot: ChessBot): Promise<void> {
  const id = sanitizeId(bot.id);
  const ref = doc(db, 'bots', id);
  const sanitizedBook = bot.openingBook.slice(0, 40).map((entry) => ({
    fenKey: entry.fenKey.slice(0, 100),
    moveSan: entry.moveSan.slice(0, 16),
    count: Math.max(0, Math.min(10000, Math.round(entry.count))),
  }));

  try {
    await updateDoc(ref, {
      name: bot.name.trim().slice(0, 48),
      avatarKey: bot.avatarKey,
      visibility: bot.visibility,
      trainingGamesCount: Math.max(0, Math.min(50000, Math.round(bot.trainingGamesCount))),
      adaptiveMovesLearned: Math.max(0, Math.min(500000, Math.round(bot.adaptiveMovesLearned))),
      style: {
        aggression: clamp(Math.round(bot.style.aggression), 0, 100),
        tactical: clamp(Math.round(bot.style.tactical), 0, 100),
        positional: clamp(Math.round(bot.style.positional), 0, 100),
        endgame: clamp(Math.round(bot.style.endgame), 0, 100),
        openingDepth: clamp(Math.round(bot.style.openingDepth), 0, 100),
        riskTolerance: clamp(Math.round(bot.style.riskTolerance), 0, 100),
        blunderTendency: clamp(Math.round(bot.style.blunderTendency), 0, 100),
      },
      openingBook: sanitizedBook,
      emulation: sanitizeEmulationProfile(ensureBotEmulation(bot)),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `bots/${id}`);
  }
}

export async function recordBotHumanMatchResult(
  botId: string,
  nextStats: {
    elo: number;
    gamesVsHumans: number;
    wins: number;
    draws: number;
    losses: number;
  }
): Promise<void> {
  const id = sanitizeId(botId);
  const ref = doc(db, 'bots', id);
  try {
    await updateDoc(ref, {
      elo: clamp(Math.round(nextStats.elo), 400, 3200),
      gamesVsHumans: Math.max(0, Math.round(nextStats.gamesVsHumans)),
      wins: Math.max(0, Math.round(nextStats.wins)),
      draws: Math.max(0, Math.round(nextStats.draws)),
      losses: Math.max(0, Math.round(nextStats.losses)),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `bots/${id}`);
  }
}

export async function deleteBotInFirestore(botId: string): Promise<void> {
  const id = sanitizeId(botId);
  try {
    await deleteDoc(doc(db, 'bots', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `bots/${id}`);
  }
}

export async function saveAnalyzedGameInFirestore(game: AnalyzedGameRecord): Promise<void> {
  const id = sanitizeId(game.id);
  const ref = doc(db, 'games', id);
  try {
    await setDoc(ref, {
      id,
      userId: sanitizeId(game.userId),
      botId: sanitizeId(game.botId),
      botName: game.botName.trim().slice(0, 48) || 'Bot',
      botElo: clamp(Math.round(game.botElo), 400, 3200),
      effortLevel: clamp(Math.round(game.effortLevel), 0, 100),
      playerColor: game.playerColor,
      result: game.result,
      termination: game.termination.trim().slice(0, 40) || 'Finished',
      pgn: game.pgn.slice(0, 12000),
      moveCount: clamp(Math.round(game.moveCount), 0, 400),
      playerAccuracy: clamp(Number(game.playerAccuracy.toFixed(1)), 0, 100),
      botAccuracy: clamp(Number(game.botAccuracy.toFixed(1)), 0, 100),
      avgCentipawnLoss: clamp(Math.round(game.avgCentipawnLoss), 0, 2000),
      impliedElo: clamp(Math.round(game.impliedElo), 400, 3200),
      classifications: {
        brilliant: Math.max(0, Math.round(game.classifications.brilliant)),
        great: Math.max(0, Math.round(game.classifications.great)),
        best: Math.max(0, Math.round(game.classifications.best)),
        excellent: Math.max(0, Math.round(game.classifications.excellent)),
        good: Math.max(0, Math.round(game.classifications.good)),
        book: Math.max(0, Math.round(game.classifications.book)),
        inaccuracy: Math.max(0, Math.round(game.classifications.inaccuracy)),
        mistake: Math.max(0, Math.round(game.classifications.mistake)),
        blunder: Math.max(0, Math.round(game.classifications.blunder)),
        miss: Math.max(0, Math.round(game.classifications.miss)),
      },
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `games/${id}`);
  }
}

export async function publishPuzzleInFirestore(puzzle: GamePuzzle): Promise<void> {
  const id = sanitizeId(puzzle.id);
  const ref = doc(db, 'puzzles', id);
  try {
    await setDoc(ref, {
      id,
      sourceGameId: sanitizeId(puzzle.sourceGameId),
      sourceUserId: sanitizeId(puzzle.sourceUserId),
      sourcePlayerName: puzzle.sourcePlayerName.trim().slice(0, 60) || 'Player',
      fen: puzzle.fen.slice(0, 120),
      solutionUci: puzzle.solutionUci.slice(0, 10),
      solutionSan: puzzle.solutionSan.slice(0, 16),
      sideToMove: puzzle.sideToMove,
      theme: puzzle.theme,
      classification: puzzle.classification,
      difficultyElo: clamp(Math.round(puzzle.difficultyElo), 600, 3000),
      evalGainCp: clamp(Math.round(puzzle.evalGainCp), 0, 10000),
      attempts: 0,
      solves: 0,
      isPublished: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `puzzles/${id}`);
  }
}

export async function recordPuzzleAttemptInFirestore(
  puzzleId: string,
  nextStats: { difficultyElo: number; attempts: number; solves: number }
): Promise<void> {
  const id = sanitizeId(puzzleId);
  const ref = doc(db, 'puzzles', id);
  try {
    await updateDoc(ref, {
      difficultyElo: clamp(Math.round(nextStats.difficultyElo), 600, 3000),
      attempts: Math.max(1, Math.round(nextStats.attempts)),
      solves: Math.max(0, Math.round(nextStats.solves)),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `puzzles/${id}`);
  }
}
