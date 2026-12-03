export type AvatarKey = 'knight' | 'queen' | 'king';

export type TrainingMethod = 'chesscom' | 'adaptive';

export type BotVisibility = 'public' | 'private';

export type CastlingPreference = 'kingside' | 'queenside' | 'flexible' | 'delayed';

export type GamePhase = 'opening' | 'middlegame' | 'endgame';

export interface BotStyle {
  aggression: number; // 0-100: checks, pawn storms, attacking captures
  tactical: number; // 0-100: sharp forcing sequences & captures
  positional: number; // 0-100: center control, piece development, structure
  endgame: number; // 0-100: precision in reduced material positions
  openingDepth: number; // 0-100: adherence to trained opening book
  riskTolerance: number; // 0-100: willingness to enter sharp imbalances
  blunderTendency: number; // 0-100: natural human-like oversight rate
}

export interface BotEmulationProfile {
  archetype: string; // Human-readable playing persona, e.g. "Tactical Wing Attacker"
  openingElo: number; // 400-3200: demonstrated strength in plies 1-16
  middlegameElo: number; // 400-3200: demonstrated strength in middlegame complexity
  endgameElo: number; // 400-3200: demonstrated strength in reduced material endgames
  avgCentipawnLoss: number; // 0-500: measured ACPL across player games
  blunderRate: number; // 0-100: % of moves losing >=200cp
  mistakeRate: number; // 0-100: % of moves losing 100-199cp
  inaccuracyRate: number; // 0-100: % of moves losing 50-99cp
  tacticalFindRate: number; // 0-100: % of sharp forcing tactics found
  exchangeAppetite: number; // 0-100: 0 keeps tension, 100 simplifies pieces quickly
  queenTradeTendency: number; // 0-100: 0 keeps queens for attack, 100 seeks queen trades
  bishopVsKnightBias: number; // -100 (strong knight preference) to +100 (strong bishop preference)
  pawnStormRate: number; // 0-100: flank pawn storms & space grabbing
  kingSafetyPriority: number; // 0-100: castling urgency & king shelter preservation
  sacrificeAppetite: number; // 0-100: willingness to sacrifice material for initiative
  castlingPreference: CastlingPreference;
  whiteOpenings: string[]; // up to 4 named White repertoire openings
  blackOpenings: string[]; // up to 4 named Black repertoire openings
  strategySummary: string; // concise scouting report of player strategy & level
}

export interface OpeningBookEntry {
  fenKey: string; // piece placement + active color (first 2 FEN tokens)
  moveSan: string;
  count: number;
}

export interface ChessBot {
  id: string;
  ownerId: string;
  ownerName: string;
  name: string;
  avatarKey: AvatarKey;
  trainingMethod: TrainingMethod;
  sourceUsername: string;
  visibility: BotVisibility;
  elo: number;
  gamesVsHumans: number;
  wins: number;
  draws: number;
  losses: number;
  trainingGamesCount: number;
  adaptiveMovesLearned: number;
  style: BotStyle;
  openingBook: OpeningBookEntry[];
  emulation?: BotEmulationProfile;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type EffortCompareMode = 'worst' | 'below' | 'matched' | 'above' | 'best';

export interface EffortSettings {
  effortLevel: number; // 0 (Worst / relaxed) to 100 (Best / full trained strength)
  compareMode: EffortCompareMode;
  emulateExactLevel?: boolean; // When true, anchors strength to the emulated player's true phase Elos
}

export type MoveClassification =
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'book'
  | 'inaccuracy'
  | 'mistake'
  | 'blunder'
  | 'miss';

export interface ClassificationCounts {
  brilliant: number;
  great: number;
  best: number;
  excellent: number;
  good: number;
  book: number;
  inaccuracy: number;
  mistake: number;
  blunder: number;
  miss: number;
}

export interface AnalyzedMove {
  ply: number;
  moveNumber: number;
  color: 'w' | 'b';
  san: string;
  uci: string;
  fenBefore: string;
  fenAfter: string;
  bestMoveUci: string;
  bestMoveSan: string;
  evalBeforeCp: number; // White POV
  evalAfterCp: number; // White POV
  bestMoveEvalCp: number; // White POV
  secondBestEvalCp: number | null; // White POV
  centipawnLoss: number;
  winProbLoss: number;
  classification: MoveClassification;
  isMate: boolean;
  mateIn: number | null;
  note: string;
}

export interface GameAnalysisResult {
  pgn: string;
  moves: AnalyzedMove[];
  whiteAccuracy: number;
  blackAccuracy: number;
  whiteAvgCpLoss: number;
  blackAvgCpLoss: number;
  whiteImpliedElo: number;
  blackImpliedElo: number;
  whiteClassifications: ClassificationCounts;
  blackClassifications: ClassificationCounts;
  result: '1-0' | '0-1' | '1/2-1/2' | '*';
}

export interface AnalyzedGameRecord {
  id: string;
  userId: string;
  botId: string;
  botName: string;
  botElo: number;
  effortLevel: number;
  playerColor: 'w' | 'b';
  result: 'win' | 'loss' | 'draw';
  termination: string;
  pgn: string;
  moveCount: number;
  playerAccuracy: number;
  botAccuracy: number;
  avgCentipawnLoss: number;
  impliedElo: number;
  classifications: ClassificationCounts;
  createdAt?: unknown;
  createdAtIso?: string;
}

export type PuzzleTheme = 'checkmate' | 'brilliant' | 'best_move' | 'tactical_crush';

export interface GamePuzzle {
  id: string;
  sourceGameId: string;
  sourceUserId: string;
  sourcePlayerName: string;
  fen: string;
  solutionUci: string;
  solutionSan: string;
  sideToMove: 'w' | 'b';
  theme: PuzzleTheme;
  classification: 'brilliant' | 'great' | 'best' | 'checkmate';
  difficultyElo: number;
  evalGainCp: number;
  attempts: number;
  solves: number;
  isPublished: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserPerformanceProfile {
  uid: string;
  displayName: string;
  chessComUsername: string;
  performanceElo: number;
  peakPerformanceElo: number;
  averageAccuracy: number;
  gamesPlayed: number;
  puzzlesSolved: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}
