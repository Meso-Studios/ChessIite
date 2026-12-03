# Argentum Chess — Firestore Security Specification (Phase 0)

## 1. Data Invariants & Relationship Mapping

1. **PII Isolation (Split Collection)**:
   - `/users/{userId}` stores ONLY non-PII public chess performance stats (`uid`, `displayName`, `chessComUsername`, `performanceElo`, `peakPerformanceElo`, `averageAccuracy`, `gamesPlayed`, `puzzlesSolved`, `createdAt`, `updatedAt`).
   - `/users/{userId}/private/{docId}` stores private account PII (`email`, `uid`, `createdAt`, `updatedAt`) and is strictly restricted to `isOwner(userId)` for both `get` and writes. Listing is denied.
2. **Bot Ownership & Public Human-Match Elo Calibration**:
   - A `ChessBot` at `/bots/{botId}` MUST have `ownerId == request.auth.uid` on creation and `ownerId` is immutable forever.
   - Public bots (`visibility == 'public'`) may be read and listed by verified signed-in users so anyone can challenge them. Private bots are visible only to `ownerId`.
   - Only `ownerId` may modify training weights (`style`, `openingBook`, `emulation`, `trainingGamesCount`, `adaptiveMovesLearned`, `name`, `visibility`).
   - Optional `emulation` map on `/bots/{botId}` enforces strict `hasAll`/`hasOnly` keys, numeric ranges for phase Elos (`400..3200`), ACPL (`0..500`), error rates (`0..100`), `bishopVsKnightBias` (`-100..100`), valid `castlingPreference` enum, bounded string lengths (`archetype` <= 48, `strategySummary` <= 220), and bounded opening lists (`<= 4` strings each, `<= 40` chars).
   - Any verified signed-in user completing a match against a public bot may submit a strictly bounded Elo update (`affectedKeys().hasOnly(['elo', 'gamesVsHumans', 'wins', 'draws', 'losses', 'updatedAt'])`), where `gamesVsHumans == existing().gamesVsHumans + 1`, win/draw/loss sum increments by exactly 1, and `|incoming().elo - existing().elo| <= 64`.
3. **Analyzed Games Privacy**:
   - `/games/{gameId}` documents belong strictly to `userId == request.auth.uid`. Reads, lists, creates, and deletes are restricted to the owning user. Games are immutable once written (terminal record).
4. **Community Puzzles from Real Games**:
   - `/puzzles/{puzzleId}` documents require `sourceUserId == request.auth.uid` on create and `isPublished == true`.
   - Verified signed-in users can read/list published puzzles (`resource.data.isPublished == true`).
   - Any verified signed-in user solving a puzzle can update ONLY `['difficultyElo', 'attempts', 'solves', 'updatedAt']` with `attempts == existing().attempts + 1`, `solves` incremented by 0 or 1, and `|incoming().difficultyElo - existing().difficultyElo| <= 40`.
5. **Temporal Integrity & Path Hardening**:
   - Every `createdAt` must equal `request.time` on `create` and remain unchanged on `update`.
   - Every `updatedAt` must equal `request.time` on `create` and `update`.
   - Every single-doc path variable (`userId`, `docId`, `botId`, `gameId`, `puzzleId`) must pass `isValidId()` (`^[a-zA-Z0-9_\-]+$`, max 128 chars).

## 2. The "Dirty Dozen" Adversarial Payloads

| # | Attack Vector | Target Path | Malicious Payload / Operation | Expected Result |
|---|--------------|-------------|-------------------------------|-----------------|
| 1 | **PII Theft (Non-Owner Read)** | `/users/victim/private/account` | `get` as `attacker` | `PERMISSION_DENIED` |
| 2 | **Unverified Email Write** | `/bots/bot_1` | `create` with `email_verified: false` | `PERMISSION_DENIED` |
| 3 | **Identity Spoofing** | `/bots/bot_2` | `create` with `ownerId: "victim"` while signed in as `attacker` | `PERMISSION_DENIED` |
| 4 | **Shadow / Ghost Field Injection** | `/users/attacker` | `create` with extra field `isAdmin: true` | `PERMISSION_DENIED` |
| 5 | **Bot Elo Manipulation** | `/bots/public_bot` | `update` jumping `elo` from `1200` to `3000` (+1800) | `PERMISSION_DENIED` |
| 6 | **Non-Owner Style / Emulation Hijack** | `/bots/public_bot` | `update` modifying `style`, `openingBook`, or `emulation` as non-owner | `PERMISSION_DENIED` |
| 7 | **ID Poisoning** | `/bots/../../admin$bad` | `create` with invalid path characters / >128 chars | `PERMISSION_DENIED` |
| 8 | **Timestamp Forgery** | `/games/game_1` | `create` with client-backdated `createdAt` (`!= request.time`) | `PERMISSION_DENIED` |
| 9 | **Immutable Field Tampering** | `/bots/my_bot` | `update` changing `ownerId` or `createdAt` | `PERMISSION_DENIED` |
| 10 | **Unbounded Array / DoW** | `/bots/my_bot` | `create` with `openingBook` of 100 entries (>40 max), `whiteOpenings` of 10 entries (>4 max), or 50KB `pgn` | `PERMISSION_DENIED` |
| 11 | **Private Game Scraping** | `/games` | `list` without `userId == auth.uid` filter (reading other users' games) | `PERMISSION_DENIED` |
| 12 | **Puzzle Rating Poisoning** | `/puzzles/puz_1` | `update` modifying `solutionUci` or jumping `difficultyElo` by +500 | `PERMISSION_DENIED` |
