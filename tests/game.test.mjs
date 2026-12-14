import test from "node:test";
import assert from "node:assert/strict";
import { VOCABULARY } from "../public/data/vocabulary.js";
import { TOPICS, TOPIC_POOLS } from "../public/data/topics.js";
import { matchHiddenWord } from "../public/js/matcher.js";
import { calculateRoundScores } from "../public/js/scoring.js";
import { buildTurnQueue, advanceTurnState, estimateClassSchedule } from "../public/js/turns.js";
import { handleSessionRequest, sanitizeForBoard } from "../netlify/functions/session-core.mjs";

function makeMemoryStore() {
  const map = new Map();
  return {
    async get(k) {
      const v = map.get(k);
      return v ? structuredClone(v) : null;
    },
    async set(k, v) {
      map.set(k, structuredClone(v));
    },
  };
}

test("vocabulary includes 2BACH Units 1-3 and 1BACH Units 1-8 cleanly", () => {
  assert.ok(VOCABULARY.length > 750, `Expected >750 unique words, got ${VOCABULARY.length}`);

  const unitLabels = new Set();
  for (const entry of VOCABULARY) {
    assert.ok(entry.id && entry.word && entry.translation, `Incomplete entry: ${JSON.stringify(entry)}`);
    assert.ok(!entry.word.includes("\n"), `Newline in word: ${entry.word}`);
    assert.ok(!entry.translation.includes("\n"), `Newline in translation: ${entry.translation}`);
    for (const part of entry.unit.split(" / ")) {
      unitLabels.add(part);
    }
  }

  for (let u = 1; u <= 3; u++) {
    assert.ok(unitLabels.has(`2º BACH · Unit ${u}`), `Missing 2º BACH · Unit ${u}`);
  }
  for (let u = 1; u <= 8; u++) {
    assert.ok(unitLabels.has(`1º BACH · Unit ${u}`), `Missing 1º BACH · Unit ${u}`);
  }
});

test("topics include all 4 requested pools and PAU/2BACH/Christmas/Classic items", () => {
  const pools = new Set(TOPICS.map((t) => t.pool));
  for (const key of ["christmas", "pau", "bach2", "classic"]) {
    assert.ok(TOPIC_POOLS[key], `Missing TOPIC_POOLS.${key}`);
    assert.ok(pools.has(key), `Missing topics for pool ${key}`);
  }

  const titles = new Set(TOPICS.map((t) => t.title));
  assert.ok(titles.has("Artificial Intelligence"));
  assert.ok(titles.has("Reconciling family and professional life"));
  assert.ok(titles.has("Christmas traditions around the world"));
  assert.ok(titles.has("Culture gap and culture shock"));
  assert.ok(titles.has("Travel"));
  assert.ok(titles.has("Films"));
});

test("matcher handles inflections, irregulars, placeholders, possessives, POS tags, and hyphens", () => {
  // Regular plural & verb inflections
  assert.equal(matchHiddenWord("There are many misconceptions about AI.", "misconception").matched, true);
  assert.equal(matchHiddenWord("She avoided looking at him.", "avoid").matched, true);

  // Irregular verb + placeholder
  const mCatch = matchHiddenWord("The snowstorm caught everyone by surprise yesterday.", "catch (someone) by surprise");
  assert.equal(mCatch.matched, true);
  assert.match(mCatch.matchedText, /caught everyone by surprise/i);

  // Possessive one's + irregular verb
  assert.equal(matchHiddenWord("I almost lost my patience during the exam.", "lose one's patience").matched, true);

  // Optional preposition
  assert.equal(matchHiddenWord("In the end, she succeeded.", "succeed (in)").matched, true);
  assert.equal(matchHiddenWord("In the end, she succeeded in passing.", "succeed (in)").matched, true);

  // POS tag stripping
  assert.equal(matchHiddenWord("I immediately sensed that something was wrong.", "sense (v)").matched, true);

  // Hyphenated adjective with or without hyphen
  assert.equal(matchHiddenWord("People should be more open minded nowadays.", "open-minded").matched, true);
  assert.equal(matchHiddenWord("People should be more open-minded nowadays.", "open-minded").matched, true);

  // British vs American spelling (-ise / -ize)
  assert.equal(matchHiddenWord("He apologized for being late.", "apologise for").matched, true);

  // Negative cases (must not false-positive)
  assert.equal(matchHiddenWord("I enjoy winter holidays with my family.", "unemployment").matched, false);
  assert.equal(matchHiddenWord("We caught a bus to Madrid.", "catch (someone) by surprise").matched, false);
});

test("scoring calculates all 4 Hidden Word rule outcomes accurately", () => {
  const players = [
    { name: "Ana", score: 10 },
    { name: "Luis", score: 10 },
    { name: "Martha", score: 10 },
  ];

  // 1. Speaker missed word -> -2 to speaker
  const missed = calculateRoundScores({ players, currentPlayerIndex: 0, saidWord: false, guesserIndices: [1] });
  assert.equal(missed.outcomeType, "missed");
  assert.deepEqual(missed.updatedPlayers.map((p) => p.score), [8, 10, 10]);

  // 2. Everyone guessed -> +2 to all
  const perfect = calculateRoundScores({ players, currentPlayerIndex: 0, saidWord: true, guesserIndices: [1, 2] });
  assert.equal(perfect.outcomeType, "perfect");
  assert.deepEqual(perfect.updatedPlayers.map((p) => p.score), [12, 12, 12]);

  // 3. Nobody guessed -> +5 to speaker
  const hidden = calculateRoundScores({ players, currentPlayerIndex: 0, saidWord: true, guesserIndices: [] });
  assert.equal(hidden.outcomeType, "hidden");
  assert.deepEqual(hidden.updatedPlayers.map((p) => p.score), [15, 10, 10]);

  // 4. Partial guessers -> +1 to each guesser, 0 to speaker
  const partial = calculateRoundScores({ players, currentPlayerIndex: 0, saidWord: true, guesserIndices: [2] });
  assert.equal(partial.outcomeType, "partial");
  assert.deepEqual(partial.updatedPlayers.map((p) => p.score), [10, 10, 11]);
});

test("session-core enforces teacher password and sanitizes whiteboard state", async () => {
  const store = makeMemoryStore();
  const expectedPassword = "zurbaran2026";

  // 1. Create game session
  const createReq = new Request("http://localhost/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "create" }),
  });
  const createRes = await handleSessionRequest(createReq, { store, expectedPassword });
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.match(created.pin, /^\d{4}$/);

  // 2. Reject wrong password
  const badAuthReq = new Request("http://localhost/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-teacher-password": "wrong" },
    body: JSON.stringify({ action: "auth", pin: created.pin }),
  });
  const badAuthRes = await handleSessionRequest(badAuthReq, { store, expectedPassword });
  assert.equal(badAuthRes.status, 401);

  // 3. Accept zurbaran2026
  const goodAuthReq = new Request("http://localhost/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-teacher-password": expectedPassword },
    body: JSON.stringify({ action: "auth", pin: created.pin }),
  });
  const goodAuthRes = await handleSessionRequest(goodAuthReq, { store, expectedPassword });
  assert.equal(goodAuthRes.status, 200);

  // 4. Update with secret word + teacher notes
  const updateReq = new Request("http://localhost/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-teacher-password": expectedPassword },
    body: JSON.stringify({
      action: "update",
      pin: created.pin,
      patch: {
        phase: "speaking",
        currentWord: "overwhelming",
        currentTranslation: "abrumador/a",
        currentUnit: "2º BACH · Unit 1",
        wordRevealed: false,
        transcript: "It was an overwhelming experience.",
        wordDetected: true,
        teacherNotes: "Check pronunciation of 'experience'",
        notesLog: [{ round: 1, notes: "Private" }],
      },
    }),
  });
  const updateRes = await handleSessionRequest(updateReq, { store, expectedPassword });
  assert.equal(updateRes.status, 200);

  // 5. Board GET must NOT see hidden word, transcript, or private notes before reveal
  const boardReq = new Request(`http://localhost/api/session?pin=${created.pin}&role=board`);
  const boardRes = await handleSessionRequest(boardReq, { store, expectedPassword });
  assert.equal(boardRes.status, 200);
  const boardData = await boardRes.json();
  assert.equal(boardData.state.currentWord, null);
  assert.equal(boardData.state.currentTranslation, null);
  assert.equal(boardData.state.teacherNotes, undefined);
  assert.equal(boardData.state.notesLog, undefined);
  assert.equal(boardData.state.transcript, undefined);
  assert.equal(boardData.state.wordDetected, undefined);

  // 6. After reveal, board sees word/unit/translation, STILL never teacher notes
  const revealed = sanitizeForBoard({
    ...(await store.get(created.pin)),
    wordRevealed: true,
  });
  assert.equal(revealed.currentWord, "overwhelming");
  assert.equal(revealed.teacherNotes, undefined);
  assert.equal(revealed.notesLog, undefined);
});

test("session-core board-action handles lobby setup, server-side roll without leaking word, timer, reveal, and scoring", async () => {
  const store = makeMemoryStore();
  const expectedPassword = "zurbaran2026";

  const createRes = await handleSessionRequest(
    new Request("http://localhost/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "create" }),
    }),
    { store, expectedPassword }
  );
  const { pin } = await createRes.json();

  // Setup students from board (no password needed)
  const setupRes = await handleSessionRequest(
    new Request("http://localhost/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "board-action",
        pin,
        boardAction: "setup",
        players: ["Ana", "Luis", "Martha"],
        mode: "students",
        timerDuration: 45,
      }),
    }),
    { store, expectedPassword }
  );
  assert.equal(setupRes.status, 200);
  const setupJson = await setupRes.json();
  assert.equal(setupJson.state.phase, "ready");
  assert.equal(setupJson.state.players.length, 3);

  // Roll from board: topic visible, hidden word STILL null on board
  const rollRes = await handleSessionRequest(
    new Request("http://localhost/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "board-action", pin, boardAction: "roll" }),
    }),
    { store, expectedPassword }
  );
  assert.equal(rollRes.status, 200);
  const rollJson = await rollRes.json();
  assert.equal(rollJson.state.phase, "rolled");
  assert.ok(rollJson.state.currentTopic?.title);
  assert.equal(rollJson.state.currentWord, null);

  // Teacher GET sees the rolled secret word
  const teacherGet = await handleSessionRequest(
    new Request(`http://localhost/api/session?pin=${pin}&role=teacher`, {
      headers: { "x-teacher-password": expectedPassword },
    }),
    { store, expectedPassword }
  );
  assert.equal(teacherGet.status, 200);
  const teacherJson = await teacherGet.json();
  assert.ok(teacherJson.state.currentWord && teacherJson.state.currentWord.length > 0);

  // Start & stop timer from board
  await handleSessionRequest(
    new Request("http://localhost/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "board-action", pin, boardAction: "start-timer" }),
    }),
    { store, expectedPassword }
  );
  const stopRes = await handleSessionRequest(
    new Request("http://localhost/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "board-action", pin, boardAction: "stop-timer" }),
    }),
    { store, expectedPassword }
  );
  const stopJson = await stopRes.json();
  assert.equal(stopJson.state.phase, "scoring");

  // Reveal word & submit scores (missed -> -2 for Ana)
  const revealRes = await handleSessionRequest(
    new Request("http://localhost/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "board-action", pin, boardAction: "reveal-word" }),
    }),
    { store, expectedPassword }
  );
  const revealJson = await revealRes.json();
  assert.equal(revealJson.state.currentWord, teacherJson.state.currentWord);

  const scoreRes = await handleSessionRequest(
    new Request("http://localhost/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "board-action",
        pin,
        boardAction: "submit-scores",
        saidWord: false,
        guesserIndices: [1],
      }),
    }),
    { store, expectedPassword }
  );
  const scoreJson = await scoreRes.json();
  assert.equal(scoreJson.state.phase, "ready");
  assert.equal(scoreJson.state.roundNumber, 2);
  assert.equal(scoreJson.state.currentPlayerIndex, 1);
  assert.deepEqual(scoreJson.state.players.map((p) => p.score), [-2, 0, 0]);
});

test("turns ensures everyone speaks once per round, avoids back-to-back across rounds, and estimates 45-min class", () => {
  for (let run = 0; run < 20; run++) {
    const q = buildTurnQueue(5, "random", 2);
    assert.equal(q.length, 5);
    assert.deepEqual([...q].sort((a, b) => a - b), [0, 1, 2, 3, 4]);
    assert.notEqual(q[0], 2);
  }

  let state = {
    playerCount: 3,
    turnQueue: [0, 1, 2],
    turnPosition: 0,
    currentRound: 1,
    totalRounds: 2,
    turnOrder: "random",
  };
  state = { ...state, ...advanceTurnState(state) };
  assert.equal(state.finishedAllRounds, false);
  assert.equal(state.currentRound, 1);
  assert.equal(state.currentPlayerIndex, 1);

  state = { ...state, ...advanceTurnState(state) };
  assert.equal(state.currentRound, 1);
  assert.equal(state.currentPlayerIndex, 2);

  // End of Round 1 -> Round 2 starts without repeating index 2 first
  state = { ...state, ...advanceTurnState(state) };
  assert.equal(state.finishedAllRounds, false);
  assert.equal(state.currentRound, 2);
  assert.equal(state.turnPosition, 0);
  assert.notEqual(state.currentPlayerIndex, 2);

  state = { ...state, ...advanceTurnState(state) };
  state = { ...state, ...advanceTurnState(state) };
  state = { ...state, ...advanceTurnState(state) };
  assert.equal(state.finishedAllRounds, true);

  const est = estimateClassSchedule({ playerCount: 8, totalRounds: 2, timerDurationSec: 60, classDurationMin: 45 });
  assert.equal(est.totalTurns, 16);
  assert.equal(est.estimatedMinutes, 28);
  assert.equal(est.fitsInClass, true);
  assert.equal(est.classDurationMin, 45);
});

test("session-core random rotation visits every player once and ends on podium after totalRounds", async () => {
  const store = makeMemoryStore();
  const expectedPassword = "zurbaran2026";

  const createRes = await handleSessionRequest(
    new Request("http://localhost/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "create" }),
    }),
    { store, expectedPassword }
  );
  const { pin } = await createRes.json();

  const setupRes = await handleSessionRequest(
    new Request("http://localhost/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "board-action",
        pin,
        boardAction: "setup",
        players: ["Ana", "Luis", "Martha"],
        turnOrder: "random",
        totalRounds: 1,
        classDurationMin: 45,
      }),
    }),
    { store, expectedPassword }
  );
  const setupJson = await setupRes.json();
  assert.equal(setupJson.state.turnOrder, "random");
  assert.equal(setupJson.state.totalRounds, 1);
  assert.equal(setupJson.state.classDurationMin, 45);
  assert.ok(setupJson.state.classEndsAt > Date.now() + 40 * 60 * 1000);

  const seenSpeakers = [];
  let lastState = setupJson.state;
  for (let i = 0; i < 3; i++) {
    seenSpeakers.push(lastState.currentPlayerIndex);
    const res = await handleSessionRequest(
      new Request("http://localhost/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "board-action",
          pin,
          boardAction: "submit-scores",
          saidWord: true,
          guesserIndices: [],
        }),
      }),
      { store, expectedPassword }
    );
    const json = await res.json();
    lastState = json.state;
  }

  assert.deepEqual([...seenSpeakers].sort((a, b) => a - b), [0, 1, 2]);
  assert.equal(lastState.phase, "podium");
});

test("session-core supports forcedPin for Durable Object routing and timing-safe password check", async () => {
  const store = makeMemoryStore();
  const expectedPassword = "zurbaran2026";

  const createRes = await handleSessionRequest(
    new Request("http://localhost/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "create" }),
    }),
    { store, expectedPassword, forcedPin: "4242" }
  );
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.equal(created.pin, "4242");

  const wrongGet = await handleSessionRequest(
    new Request("http://localhost/api/session?pin=4242&role=teacher", {
      headers: { "x-teacher-password": "zurbaran2025" },
    }),
    { store, expectedPassword }
  );
  assert.equal(wrongGet.status, 401);

  const rightGet = await handleSessionRequest(
    new Request("http://localhost/api/session?pin=4242&role=teacher", {
      headers: { "x-teacher-password": "zurbaran2026" },
    }),
    { store, expectedPassword }
  );
  assert.equal(rightGet.status, 200);
  const rightJson = await rightGet.json();
  assert.equal(rightJson.pin, "4242");
});
