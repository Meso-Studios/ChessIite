import type {
  BotEmulationProfile,
  BotStyle,
  CastlingPreference,
  ChessBot,
} from './types';
import { clamp } from './ratings';

interface OpeningPattern {
  name: string;
  moves: string[];
}

// Ordered from more specific to broader move prefixes
const OPENING_PATTERNS: OpeningPattern[] = [
  { name: 'Sicilian Najdorf', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6'] },
  { name: 'Sicilian Dragon', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'g6'] },
  { name: 'Sicilian Alapin', moves: ['e4', 'c5', 'c3'] },
  { name: 'Closed Sicilian', moves: ['e4', 'c5', 'Nc3'] },
  { name: 'Sicilian Defense', moves: ['e4', 'c5'] },
  { name: 'Ruy Lopez', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'] },
  { name: 'Italian Game', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'] },
  { name: 'Scotch Game', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'd4'] },
  { name: 'Four Knights Game', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Nc3', 'Nf6'] },
  { name: 'Petrov Defense', moves: ['e4', 'e5', 'Nf3', 'Nf6'] },
  { name: 'Philidor Defense', moves: ['e4', 'e5', 'Nf3', 'd6'] },
  { name: 'Vienna Game', moves: ['e4', 'e5', 'Nc3'] },
  { name: "King's Gambit", moves: ['e4', 'e5', 'f4'] },
  { name: 'Bishop Opening', moves: ['e4', 'e5', 'Bc4'] },
  { name: 'French Defense', moves: ['e4', 'e6'] },
  { name: 'Caro-Kann Defense', moves: ['e4', 'c6'] },
  { name: 'Scandinavian Defense', moves: ['e4', 'd5'] },
  { name: 'Pirc Defense', moves: ['e4', 'd6', 'd4', 'Nf6'] },
  { name: 'Modern Defense', moves: ['e4', 'g6'] },
  { name: 'Alekhine Defense', moves: ['e4', 'Nf6'] },
  { name: 'Nimzo-Indian Defense', moves: ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4'] },
  { name: "Queen's Indian Defense", moves: ['d4', 'Nf6', 'c4', 'e6', 'Nf3', 'b6'] },
  { name: 'Catalan Opening', moves: ['d4', 'Nf6', 'c4', 'e6', 'g3'] },
  { name: 'Grünfeld Defense', moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'd5'] },
  { name: "King's Indian Defense", moves: ['d4', 'Nf6', 'c4', 'g6'] },
  { name: 'Benoni Defense', moves: ['d4', 'Nf6', 'c4', 'c5'] },
  { name: "Queen's Gambit Accepted", moves: ['d4', 'd5', 'c4', 'dxc4'] },
  { name: 'Slav Defense', moves: ['d4', 'd5', 'c4', 'c6'] },
  { name: "Queen's Gambit Declined", moves: ['d4', 'd5', 'c4', 'e6'] },
  { name: "Queen's Gambit", moves: ['d4', 'd5', 'c4'] },
  { name: 'London System', moves: ['d4', 'd5', 'Bf4'] },
  { name: 'London System', moves: ['d4', 'Nf6', 'Bf4'] },
  { name: 'London System', moves: ['d4', 'd5', 'Nf3', 'Nf6', 'Bf4'] },
  { name: 'Trompowsky Attack', moves: ['d4', 'Nf6', 'Bg5'] },
  { name: 'Dutch Defense', moves: ['d4', 'f5'] },
  { name: 'English Opening', moves: ['c4'] },
  { name: 'Réti Opening', moves: ['Nf3', 'd5', 'c4'] },
  { name: "King's Indian Attack", moves: ['Nf3', 'd5', 'g3'] },
  { name: 'Réti Opening', moves: ['Nf3'] },
  { name: "Bird's Opening", moves: ['f4'] },
  { name: 'Open Game (1.e4)', moves: ['e4'] },
  { name: 'Closed Game (1.d4)', moves: ['d4'] },
];

/**
 * Matches a sequence of SAN moves against known chess opening lines.
 */
export function detectOpeningName(sans: string[]): string | null {
  if (sans.length === 0) return null;
  const clean = sans.map((s) => s.replace(/[+#!?]+$/g, ''));

  for (const pattern of OPENING_PATTERNS) {
    if (clean.length < pattern.moves.length) continue;
    let matched = true;
    for (let i = 0; i < pattern.moves.length; i++) {
      if (clean[i] !== pattern.moves[i]) {
        matched = false;
        break;
      }
    }
    if (matched) return pattern.name;
  }
  return null;
}

/**
 * Classifies a bot's player emulation archetype from its extracted strategic DNA and phase profile.
 */
export function classifyEmulationArchetype(
  style: BotStyle,
  emulation: Omit<BotEmulationProfile, 'archetype' | 'strategySummary'>
): string {
  if (emulation.sacrificeAppetite >= 66 && style.aggression >= 70) {
    return 'Sacrificial Tactical Attacker';
  }
  if (emulation.pawnStormRate >= 64 && style.aggression >= 68) {
    return 'Wing-Storm Attacking Tactician';
  }
  if (emulation.endgameElo >= emulation.openingElo + 90 && emulation.queenTradeTendency >= 58) {
    return 'Endgame Grinding Technician';
  }
  if (style.positional >= 78 && emulation.kingSafetyPriority >= 65 && emulation.blunderRate <= 6) {
    return 'Classical Positional Strategist';
  }
  if (emulation.queenTradeTendency >= 68 && emulation.exchangeAppetite >= 64) {
    return 'Simplifying Endgame Pragmatist';
  }
  if (style.tactical >= 78 && emulation.tacticalFindRate >= 72) {
    return 'Sharp Tactical Calculator';
  }
  if (emulation.bishopVsKnightBias <= -30 && style.tactical >= 60) {
    return 'Dynamic Knight Specialist';
  }
  if (emulation.bishopVsKnightBias >= 30 && style.positional >= 64) {
    return 'Open-Diagonal Bishop Strategist';
  }
  if (emulation.castlingPreference === 'queenside' && style.aggression >= 60) {
    return 'Opposite-Side Castle Aggressor';
  }
  if (emulation.kingSafetyPriority >= 72 && style.riskTolerance <= 46) {
    return 'Solid Defensive Counter-Puncher';
  }
  if (style.riskTolerance >= 70 && style.aggression >= 64) {
    return 'Double-Edged Gambiteer';
  }
  return 'Universal Club Strategist';
}

/**
 * Builds a concise, human-readable scouting report describing the emulated player's strategy and phase level.
 */
export function buildStrategySummary(
  emulation: Omit<BotEmulationProfile, 'strategySummary'>,
  style: BotStyle
): string {
  const parts: string[] = [];

  // Phase strength callout
  const phases = [
    { name: 'opening', elo: emulation.openingElo },
    { name: 'middlegame', elo: emulation.middlegameElo },
    { name: 'endgame', elo: emulation.endgameElo },
  ].sort((a, b) => b.elo - a.elo);

  if (phases[0].elo - phases[2].elo >= 75) {
    parts.push(`Strongest in the ${phases[0].name} (~${phases[0].elo}), looser in the ${phases[2].name} (~${phases[2].elo}).`);
  } else {
    parts.push(`Consistent ~${Math.round((emulation.openingElo + emulation.middlegameElo + emulation.endgameElo) / 3)} strength across all phases.`);
  }

  // Strategic habit
  if (emulation.queenTradeTendency <= 34 && style.aggression >= 62) {
    parts.push('Avoids early queen trades to keep attacking chances alive.');
  } else if (emulation.queenTradeTendency >= 65) {
    parts.push('Actively trades queens to steer toward structured endgames.');
  } else if (emulation.pawnStormRate >= 62) {
    parts.push('Pushes flank pawns aggressively to open attacking files.');
  } else if (emulation.kingSafetyPriority >= 70) {
    parts.push('Prioritizes king safety and solid pawn structure before counterattacking.');
  } else {
    parts.push('Balances piece activity with pragmatic material exchanges.');
  }

  // Piece / castling signature
  if (emulation.bishopVsKnightBias >= 28) {
    parts.push('Prefers keeping active bishops on open diagonals.');
  } else if (emulation.bishopVsKnightBias <= -28) {
    parts.push('Favors knight outposts and closed tactical battles.');
  } else if (emulation.castlingPreference === 'queenside') {
    parts.push('Often castles queenside for sharp opposite-wing races.');
  } else if (emulation.castlingPreference === 'delayed') {
    parts.push('Frequently delays castling to accelerate piece initiative.');
  }

  return parts.join(' ').slice(0, 220);
}

/**
 * Maps an Elo rating to baseline human error rates (ACPL, blunder %, mistake %, inaccuracy %, tactical find %).
 */
export function baselineErrorProfileForElo(elo: number): {
  avgCentipawnLoss: number;
  blunderRate: number;
  mistakeRate: number;
  inaccuracyRate: number;
  tacticalFindRate: number;
} {
  const e = clamp(elo, 500, 2700);
  const norm = (e - 500) / 2200; // 0 at 500 Elo, 1 at 2700 Elo
  return {
    avgCentipawnLoss: clamp(Math.round(135 - norm * 118), 10, 180),
    blunderRate: clamp(Math.round(24 - norm * 22.5), 1, 32),
    mistakeRate: clamp(Math.round(25 - norm * 20), 3, 30),
    inaccuracyRate: clamp(Math.round(24 - norm * 14), 6, 28),
    tacticalFindRate: clamp(Math.round(28 + norm * 68), 20, 97),
  };
}

/**
 * Strictly clamps and sanitizes a BotEmulationProfile so it always obeys Firestore rules bounds.
 */
export function sanitizeEmulationProfile(profile: BotEmulationProfile): BotEmulationProfile {
  const validCastling: CastlingPreference[] = ['kingside', 'queenside', 'flexible', 'delayed'];
  const castlingPreference: CastlingPreference = validCastling.includes(profile.castlingPreference)
    ? profile.castlingPreference
    : 'kingside';

  const cleanOpenings = (arr: string[]) =>
    arr
      .map((s) => s.trim().slice(0, 40))
      .filter((s) => s.length >= 1)
      .slice(0, 4);

  return {
    archetype: (profile.archetype || 'Universal Club Strategist').trim().slice(0, 48) || 'Universal Club Strategist',
    openingElo: clamp(Math.round(profile.openingElo), 400, 3200),
    middlegameElo: clamp(Math.round(profile.middlegameElo), 400, 3200),
    endgameElo: clamp(Math.round(profile.endgameElo), 400, 3200),
    avgCentipawnLoss: clamp(Math.round(profile.avgCentipawnLoss), 0, 500),
    blunderRate: clamp(Math.round(profile.blunderRate), 0, 100),
    mistakeRate: clamp(Math.round(profile.mistakeRate), 0, 100),
    inaccuracyRate: clamp(Math.round(profile.inaccuracyRate), 0, 100),
    tacticalFindRate: clamp(Math.round(profile.tacticalFindRate), 0, 100),
    exchangeAppetite: clamp(Math.round(profile.exchangeAppetite), 0, 100),
    queenTradeTendency: clamp(Math.round(profile.queenTradeTendency), 0, 100),
    bishopVsKnightBias: clamp(Math.round(profile.bishopVsKnightBias), -100, 100),
    pawnStormRate: clamp(Math.round(profile.pawnStormRate), 0, 100),
    kingSafetyPriority: clamp(Math.round(profile.kingSafetyPriority), 0, 100),
    sacrificeAppetite: clamp(Math.round(profile.sacrificeAppetite), 0, 100),
    castlingPreference,
    whiteOpenings: cleanOpenings(profile.whiteOpenings ?? []),
    blackOpenings: cleanOpenings(profile.blackOpenings ?? []),
    strategySummary: (profile.strategySummary || '').trim().slice(0, 220),
  };
}

/**
 * Deterministically hydrates a complete BotEmulationProfile for any bot (including legacy Firestore docs).
 */
export function ensureBotEmulation(bot: ChessBot): BotEmulationProfile {
  if (bot.emulation) {
    return sanitizeEmulationProfile(bot.emulation);
  }

  const baseErr = baselineErrorProfileForElo(bot.elo);
  const openingElo = clamp(Math.round(bot.elo + (bot.style.openingDepth - 55) * 2.2), 450, 3000);
  const middlegameElo = clamp(Math.round(bot.elo + (bot.style.tactical - 55) * 1.8), 450, 3000);
  const endgameElo = clamp(Math.round(bot.elo + (bot.style.endgame - 55) * 2.4), 450, 3000);

  const core: Omit<BotEmulationProfile, 'archetype' | 'strategySummary'> = {
    openingElo,
    middlegameElo,
    endgameElo,
    avgCentipawnLoss: baseErr.avgCentipawnLoss,
    blunderRate: clamp(Math.round((baseErr.blunderRate + bot.style.blunderTendency * 0.28) / 1.4), 1, 40),
    mistakeRate: baseErr.mistakeRate,
    inaccuracyRate: baseErr.inaccuracyRate,
    tacticalFindRate: clamp(Math.round(baseErr.tacticalFindRate * 0.7 + bot.style.tactical * 0.3), 15, 98),
    exchangeAppetite: clamp(Math.round(42 + (bot.style.positional - bot.style.aggression) * 0.35 + bot.style.endgame * 0.15), 15, 90),
    queenTradeTendency: clamp(Math.round(50 + (bot.style.endgame - bot.style.aggression) * 0.45), 10, 90),
    bishopVsKnightBias: clamp(Math.round((bot.style.positional - bot.style.tactical) * 0.8), -75, 75),
    pawnStormRate: clamp(Math.round(bot.style.aggression * 0.75 + bot.style.riskTolerance * 0.2), 10, 95),
    kingSafetyPriority: clamp(Math.round(bot.style.positional * 0.65 + (100 - bot.style.riskTolerance) * 0.3), 15, 95),
    sacrificeAppetite: clamp(Math.round(bot.style.riskTolerance * 0.6 + bot.style.aggression * 0.35), 5, 95),
    castlingPreference:
      bot.style.aggression >= 75 && bot.style.riskTolerance >= 68
        ? 'queenside'
        : bot.style.positional >= 60
        ? 'kingside'
        : 'flexible',
    whiteOpenings: bot.openingBook.some((b) => b.moveSan === 'd4')
      ? ["Queen's Gambit"]
      : bot.openingBook.some((b) => b.moveSan === 'e4')
      ? ['Italian Game']
      : [],
    blackOpenings: bot.openingBook.some((b) => b.moveSan === 'c5')
      ? ['Sicilian Defense']
      : bot.openingBook.some((b) => b.moveSan === 'e5')
      ? ['Classical 1...e5']
      : [],
  };

  const archetype = classifyEmulationArchetype(bot.style, core);
  const strategySummary = buildStrategySummary({ ...core, archetype }, bot.style);

  return sanitizeEmulationProfile({
    ...core,
    archetype,
    strategySummary,
  });
}
