/**
 * Firestore Security Rules — Dirty Dozen Adversarial Verification Spec
 *
 * Verifies that all 12 adversarial attack vectors in security_spec.md are
 * explicitly blocked by firestore.rules.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const draftPath = path.resolve(process.cwd(), 'DRAFT_firestore.rules');
const activeRules = fs.existsSync(rulesPath)
  ? fs.readFileSync(rulesPath, 'utf8')
  : fs.readFileSync(draftPath, 'utf8');

test('Dirty Dozen #1: PII collection strictly isolates reads to owner', () => {
  assert.match(activeRules, /match \/private\/\{docId\}/);
  assert.match(activeRules, /allow get:\s*if isSignedIn\(\) && isValidId\(userId\) && isValidId\(docId\) && isOwner\(userId\)/);
  assert.match(activeRules, /match \/private\/\{docId\}[\s\S]*?allow list:\s*if false;/);
});

test('Dirty Dozen #2: All write operations mandate email_verified == true', () => {
  assert.match(activeRules, /function isVerifiedUser\(\)\s*\{\s*return isSignedIn\(\) && request\.auth\.token\.email_verified == true;/);
  assert.doesNotMatch(activeRules, /allow create:\s*if isSignedIn\(\)/);
});

test('Dirty Dozen #3 & #9: Identity spoofing and immutable owner/createdAt fields are blocked', () => {
  assert.match(activeRules, /incoming\(\)\.ownerId == request\.auth\.uid/);
  assert.match(activeRules, /incoming\(\)\.ownerId == existing\(\)\.ownerId/);
  assert.match(activeRules, /incoming\(\)\.createdAt == existing\(\)\.createdAt/);
});

test('Dirty Dozen #4: Shadow field injection blocked via strict hasAll + hasOnly', () => {
  assert.match(activeRules, /data\.keys\(\)\.hasAll\(\[[\s\S]*?\]\)\s*&& data\.keys\(\)\.hasOnly\(\[/);
});

test('Dirty Dozen #5 & #6: Bot Elo updates are strictly bounded (<=64) and separated from owner style edits', () => {
  assert.match(activeRules, /absDiff\(incoming\(\)\.elo, existing\(\)\.elo\) <= 64/);
  assert.match(activeRules, /incoming\(\)\.gamesVsHumans == existing\(\)\.gamesVsHumans \+ 1/);
  assert.match(activeRules, /existing\(\)\.ownerId == request\.auth\.uid[\s\S]*?hasOnly\(\[\s*'name'/);
});

test('Dirty Dozen #7 & #10: Path ID poisoning and unbounded array/string payloads are blocked', () => {
  assert.match(activeRules, /function isValidId\(id\)[\s\S]*?id\.size\(\) <= 128/);
  assert.match(activeRules, /book\.size\(\) <= 40/);
  assert.match(activeRules, /data\.pgn is string && data\.pgn\.size\(\) <= 12000/);
});

test('Dirty Dozen #8: Client-forged timestamps are rejected via request.time equality', () => {
  assert.match(activeRules, /incoming\(\)\.createdAt == request\.time/);
  assert.match(activeRules, /incoming\(\)\.updatedAt == request\.time/);
});

test('Dirty Dozen #11: Private games list query enforces resource.data userId ownership', () => {
  assert.match(activeRules, /match \/games\/\{gameId\}[\s\S]*?allow list:\s*if isSignedIn\(\)\s*&& existing\(\)\.userId == request\.auth\.uid;/);
});

test('Dirty Dozen #12: Puzzle rating updates strictly bound difficultyElo delta and prevent solution tampering', () => {
  assert.match(activeRules, /absDiff\(incoming\(\)\.difficultyElo, existing\(\)\.difficultyElo\) <= 40/);
  assert.match(activeRules, /incoming\(\)\.attempts == existing\(\)\.attempts \+ 1/);
  assert.match(activeRules, /affectedKeys\(\)\.hasOnly\(\[\s*'difficultyElo',\s*'attempts',\s*'solves',\s*'updatedAt'\s*\]\)/);
});

test('Bot Emulation Profile: strict schema, bounded opening arrays (<=4), and owner-only updates', () => {
  assert.match(activeRules, /function isValidBotEmulation\(em\)/);
  assert.match(activeRules, /arr is list\s*&& arr\.size\(\) <= 4/);
  assert.match(activeRules, /em\.castlingPreference in \['kingside', 'queenside', 'flexible', 'delayed'\]/);
  assert.match(activeRules, /'openingBook',\s*'emulation',\s*'updatedAt'/);
});

