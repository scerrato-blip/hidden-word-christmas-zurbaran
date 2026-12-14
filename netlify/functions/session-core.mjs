import { VOCABULARY } from "../../public/data/vocabulary.js";
import { TOPICS } from "../../public/data/topics.js";
import { calculateRoundScores } from "../../public/js/scoring.js";
import { buildTurnQueue, advanceTurnState } from "../../public/js/turns.js";

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

const ALLOWED_PATCH_KEYS = new Set([
  "phase",
  "teacherConnected",
  "players",
  "mode",
  "currentPlayerIndex",
  "roundNumber",
  "turnOrder",
  "turnQueue",
  "turnPosition",
  "currentRound",
  "totalRounds",
  "classDurationMin",
  "classEndsAt",
  "timerDuration",
  "timerEndsAt",
  "remainingOnStop",
  "vocabLevels",
  "topicPools",
  "currentTopic",
  "currentWord",
  "currentWordId",
  "currentTranslation",
  "currentUnit",
  "wordRevealed",
  "wordDetected",
  "teacherNotes",
  "lastRoundSummary",
  "usedWordIds",
  "usedTopicIds",
  "notesLog",
  "diceRollToken",
]);

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function getFilteredVocab(levels) {
  const levelSet = new Set(Array.isArray(levels) && levels.length ? levels : ["2BACH", "1BACH"]);
  const filtered = VOCABULARY.filter((item) => item.levels.some((lv) => levelSet.has(lv)));
  return filtered.length ? filtered : VOCABULARY;
}

function getFilteredTopics(pools) {
  const poolSet = new Set(Array.isArray(pools) && pools.length ? pools : ["christmas", "pau", "bach2", "classic"]);
  const filtered = TOPICS.filter((t) => poolSet.has(t.pool));
  return filtered.length ? filtered : TOPICS;
}

function pickNonRepeating(pool, usedIds) {
  const used = new Set(Array.isArray(usedIds) ? usedIds : []);
  let candidates = pool.filter((item) => !used.has(item.id));
  let resetUsed = false;
  if (candidates.length === 0) {
    candidates = pool;
    resetUsed = true;
  }
  const chosen = candidates[Math.floor(Math.random() * candidates.length)];
  const nextUsed = resetUsed ? [chosen.id] : [...used, chosen.id];
  return { chosen, nextUsed };
}

export function sanitizeForBoard(state) {
  const revealed = Boolean(state.wordRevealed);
  return {
    pin: state.pin,
    version: state.version,
    phase: state.phase,
    teacherConnected: Boolean(state.teacherConnected),
    players: Array.isArray(state.players) ? state.players : [],
    mode: state.mode || "students",
    currentPlayerIndex: state.currentPlayerIndex || 0,
    roundNumber: state.roundNumber || 1,
    turnOrder: state.turnOrder || "random",
    turnQueue: Array.isArray(state.turnQueue) ? state.turnQueue : [],
    turnPosition: state.turnPosition || 0,
    currentRound: state.currentRound || 1,
    totalRounds: state.totalRounds ?? 2,
    classDurationMin: state.classDurationMin || 45,
    classEndsAt: state.classEndsAt || null,
    timerDuration: state.timerDuration || 60,
    timerEndsAt: state.timerEndsAt || null,
    remainingOnStop: state.remainingOnStop ?? null,
    vocabLevels: Array.isArray(state.vocabLevels) ? state.vocabLevels : ["2BACH", "1BACH"],
    topicPools: Array.isArray(state.topicPools) ? state.topicPools : ["christmas", "pau", "bach2", "classic"],
    currentTopic: state.currentTopic || null,
    wordRevealed: revealed,
    currentWord: revealed ? state.currentWord || null : null,
    currentTranslation: revealed ? state.currentTranslation || null : null,
    currentUnit: revealed ? state.currentUnit || null : null,
    teacherConfirmedSaid: state.phase === "scoring" ? Boolean(state.wordDetected) : false,
    lastRoundSummary: state.lastRoundSummary || null,
    diceRollToken: state.diceRollToken || 0,
    updatedAt: state.updatedAt || Date.now(),
  };
}

function createInitialState(pin, now) {
  return {
    pin,
    version: 1,
    phase: "lobby",
    teacherConnected: false,
    players: [],
    mode: "students",
    currentPlayerIndex: 0,
    roundNumber: 1,
    turnOrder: "random",
    turnQueue: [],
    turnPosition: 0,
    currentRound: 1,
    totalRounds: 2,
    classDurationMin: 45,
    classEndsAt: null,
    timerDuration: 60,
    timerEndsAt: null,
    remainingOnStop: null,
    vocabLevels: ["2BACH", "1BACH"],
    topicPools: ["christmas", "pau", "bach2", "classic"],
    currentTopic: null,
    currentWord: null,
    currentWordId: null,
    currentTranslation: null,
    currentUnit: null,
    wordRevealed: false,
    wordDetected: false,
    teacherNotes: "",
    lastRoundSummary: null,
    usedWordIds: [],
    usedTopicIds: [],
    notesLog: [],
    diceRollToken: 0,
    expiresAt: now + SESSION_TTL_MS,
    updatedAt: now,
  };
}

function randomPin() {
  if (globalThis.crypto?.getRandomValues) {
    const arr = new Uint32Array(1);
    globalThis.crypto.getRandomValues(arr);
    return String(1000 + (arr[0] % 9000));
  }
  return String(Math.floor(1000 + Math.random() * 9000));
}

async function timingSafeEqualStr(a, b) {
  const strA = String(a ?? "");
  const strB = String(b ?? "");
  if (globalThis.crypto?.subtle) {
    const enc = new TextEncoder();
    const [hashA, hashB] = await Promise.all([
      globalThis.crypto.subtle.digest("SHA-256", enc.encode(strA)),
      globalThis.crypto.subtle.digest("SHA-256", enc.encode(strB)),
    ]);
    if (typeof globalThis.crypto.subtle.timingSafeEqual === "function") {
      return globalThis.crypto.subtle.timingSafeEqual(hashA, hashB);
    }
    const viewA = new Uint8Array(hashA);
    const viewB = new Uint8Array(hashB);
    let diff = 0;
    for (let i = 0; i < viewA.length; i++) diff |= viewA[i] ^ viewB[i];
    return diff === 0;
  }
  if (strA.length !== strB.length) return false;
  let diff = 0;
  for (let i = 0; i < strA.length; i++) diff |= strA.charCodeAt(i) ^ strB.charCodeAt(i);
  return diff === 0;
}

async function generateUniquePin(store, now) {
  for (let i = 0; i < 15; i++) {
    const pin = randomPin();
    const existing = await store.get(pin);
    if (!existing || (existing.expiresAt && existing.expiresAt < now)) {
      return pin;
    }
  }
  return randomPin();
}

function isValidPin(pin) {
  return typeof pin === "string" && /^\d{4}$/.test(pin);
}

function applyBoardAction(state, body, now) {
  const boardAction = body?.boardAction;

  if (boardAction === "setup") {
    const incomingPlayers = Array.isArray(body?.players) ? body.players : [];
    const cleaned = incomingPlayers
      .map((p) => {
        const name = typeof p === "string" ? p.trim() : String(p?.name || "").trim();
        const score = typeof p === "object" && p !== null && Number.isFinite(Number(p.score))
          ? Number(p.score)
          : 0;
        return name ? { name: name.slice(0, 40), score } : null;
      })
      .filter(Boolean);

    if (cleaned.length === 0) {
      return { error: "Please add at least one student or team name.", status: 400 };
    }

    const existingScores = new Map((state.players || []).map((p) => [p.name, p.score || 0]));
    state.players = cleaned.map((p) => ({
      name: p.name,
      score: p.score || existingScores.get(p.name) || 0,
    }));
    state.mode = body?.mode === "teams" ? "teams" : "students";
    if (body?.turnOrder === "random" || body?.turnOrder === "sequential") {
      state.turnOrder = body.turnOrder;
    } else if (!state.turnOrder || (body?.turnOrder === undefined && state.phase === "lobby")) {
      state.turnOrder = body?.turnOrder || "sequential";
    }
    if (body?.totalRounds !== undefined) {
      const tr = Number(body.totalRounds);
      state.totalRounds = Number.isFinite(tr) ? Math.max(0, Math.min(20, Math.floor(tr))) : 2;
    }
    if (body?.classDurationMin !== undefined) {
      const cm = Number(body.classDurationMin);
      state.classDurationMin = Number.isFinite(cm) ? Math.max(10, Math.min(180, Math.floor(cm))) : 45;
    }
    if (body?.timerDuration !== undefined) {
      state.timerDuration = Math.max(15, Math.min(300, Number(body.timerDuration) || 60));
    }
    if (Array.isArray(body?.vocabLevels) && body.vocabLevels.length > 0) {
      state.vocabLevels = body.vocabLevels;
    }
    if (Array.isArray(body?.topicPools) && body.topicPools.length > 0) {
      state.topicPools = body.topicPools;
    }
    const queue = buildTurnQueue(state.players.length, state.turnOrder);
    state.turnQueue = queue;
    state.turnPosition = 0;
    state.currentRound = 1;
    state.currentPlayerIndex = queue[0] ?? 0;
    if (!state.classEndsAt || state.phase === "lobby" || state.phase === "podium" || body?.classDurationMin !== undefined) {
      state.classEndsAt = now + (state.classDurationMin || 45) * 60 * 1000;
    }
    if (state.phase === "lobby" || state.phase === "podium") {
      state.phase = "ready";
    }
    return { ok: true };
  }

  if (boardAction === "roll") {
    if (!state.players || state.players.length === 0) {
      return { error: "Add players before rolling the dice.", status: 400 };
    }
    const keepTopic = Boolean(body?.keepTopic) && Boolean(state.currentTopic);
    const keepWord = Boolean(body?.keepWord) && Boolean(state.currentWord);

    if (!keepTopic) {
      const topicPool = getFilteredTopics(state.topicPools);
      const pickedT = pickNonRepeating(topicPool, state.usedTopicIds);
      state.currentTopic = pickedT.chosen;
      state.usedTopicIds = pickedT.nextUsed;
    }

    if (!keepWord) {
      const vocabPool = getFilteredVocab(state.vocabLevels);
      const pickedW = pickNonRepeating(vocabPool, state.usedWordIds);
      state.currentWordId = pickedW.chosen.id;
      state.currentWord = pickedW.chosen.word;
      state.currentTranslation = pickedW.chosen.translation;
      state.currentUnit = pickedW.chosen.unit;
      state.usedWordIds = pickedW.nextUsed;
    }

    state.phase = "rolled";
    state.wordRevealed = false;
    state.wordDetected = false;
    state.lastRoundSummary = null;
    state.timerEndsAt = null;
    state.remainingOnStop = null;
    state.diceRollToken = (state.diceRollToken || 0) + 1;
    return { ok: true };
  }

  if (boardAction === "start-timer") {
    const dur = Math.max(15, Math.min(300, Number(state.timerDuration) || 60));
    state.phase = "speaking";
    state.timerEndsAt = now + dur * 1000;
    state.remainingOnStop = null;
    state.wordDetected = false;
    return { ok: true };
  }

  if (boardAction === "stop-timer") {
    if (state.phase === "speaking") {
      const rem = state.timerEndsAt
        ? Math.max(0, Math.ceil((state.timerEndsAt - now) / 1000))
        : 0;
      state.phase = "scoring";
      state.timerEndsAt = null;
      state.remainingOnStop = rem;
    }
    return { ok: true };
  }

  if (boardAction === "reveal-word") {
    state.wordRevealed = true;
    return { ok: true };
  }

  if (boardAction === "submit-scores") {
    if (!state.players || state.players.length === 0) {
      return { error: "No players in session.", status: 400 };
    }
    const saidWord = Boolean(body?.saidWord);
    const guesserIndices = saidWord && Array.isArray(body?.guesserIndices)
      ? body.guesserIndices
      : [];

    const { updatedPlayers, outcomeType, summaryMessage } = calculateRoundScores({
      players: state.players,
      currentPlayerIndex: state.currentPlayerIndex || 0,
      saidWord,
      guesserIndices,
    });

    const speakerName = state.players[state.currentPlayerIndex || 0]?.name || "Speaker";
    const logEntry = {
      round: state.roundNumber || 1,
      speaker: speakerName,
      topic: state.currentTopic?.title || "",
      word: state.currentWord || "",
      saidWord,
      notes: "",
      summary: summaryMessage,
    };

    const adv = advanceTurnState({
      playerCount: updatedPlayers.length,
      turnQueue: state.turnQueue,
      turnPosition: state.turnPosition,
      currentRound: state.currentRound || 1,
      totalRounds: state.totalRounds ?? 2,
      turnOrder: state.turnOrder || "random",
    });

    state.players = updatedPlayers;
    state.notesLog = [...(state.notesLog || []), logEntry];
    state.turnQueue = adv.turnQueue;
    state.turnPosition = adv.turnPosition;
    state.currentRound = adv.currentRound;
    state.currentPlayerIndex = adv.currentPlayerIndex;
    state.roundNumber = (state.roundNumber || 1) + 1;
    state.wordRevealed = true;
    state.lastRoundSummary = { outcomeType, text: summaryMessage };
    state.timerEndsAt = null;
    state.remainingOnStop = null;
    state.phase = adv.finishedAllRounds ? "podium" : "ready";
    return { ok: true };
  }

  if (boardAction === "change-speaker") {
    const idx = Number(body?.currentPlayerIndex);
    if (Number.isInteger(idx) && idx >= 0 && idx < (state.players || []).length) {
      state.currentPlayerIndex = idx;
      if (Array.isArray(state.turnQueue)) {
        const pos = state.turnQueue.indexOf(idx);
        if (pos !== -1) state.turnPosition = pos;
      }
    }
    return { ok: true };
  }

  if (boardAction === "podium") {
    state.phase = "podium";
    state.timerEndsAt = null;
    return { ok: true };
  }

  if (boardAction === "back-to-lobby") {
    state.phase = "lobby";
    state.timerEndsAt = null;
    return { ok: true };
  }

  return { error: "Unsupported boardAction.", status: 400 };
}

export async function handleSessionRequest(req, { store, expectedPassword, forcedPin = null }) {
  const url = new URL(req.url);
  const now = Date.now();
  const password = (req.headers.get("x-teacher-password") || "").trim();
  const validPassword = String(expectedPassword || "zurbaran2026").trim();

  if (req.method === "GET") {
    const pin = (url.searchParams.get("pin") || "").trim();
    const role = (url.searchParams.get("role") || "board").trim();

    if (!isValidPin(pin)) {
      return jsonResponse({ error: "Invalid Game PIN." }, 400);
    }

    const state = await store.get(pin);
    if (!state || (state.expiresAt && state.expiresAt < now)) {
      return jsonResponse({ error: "Game session not found or expired." }, 404);
    }

    if (role === "teacher") {
      if (!(await timingSafeEqualStr(password, validPassword))) {
        return jsonResponse({ error: "Invalid teacher password." }, 401);
      }
      return jsonResponse({ ok: true, pin, state, serverNow: now });
    }

    return jsonResponse({
      ok: true,
      pin,
      state: sanitizeForBoard(state),
      serverNow: now,
    });
  }

  if (req.method === "POST") {
    let body;
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON body." }, 400);
    }

    const action = body?.action;

    if (action === "create") {
      const pin = isValidPin(forcedPin) ? forcedPin : await generateUniquePin(store, now);
      const state = createInitialState(pin, now);
      await store.set(pin, state);
      return jsonResponse({
        ok: true,
        pin,
        state: sanitizeForBoard(state),
        serverNow: now,
      }, 201);
    }

    const pin = String(body?.pin || "").trim();
    if (!isValidPin(pin)) {
      return jsonResponse({ error: "Invalid Game PIN." }, 400);
    }

    const state = await store.get(pin);
    if (!state || (state.expiresAt && state.expiresAt < now)) {
      return jsonResponse({ error: "Game session not found or expired." }, 404);
    }

    if (action === "board-action") {
      const result = applyBoardAction(state, body, now);
      if (result.error) {
        return jsonResponse({ error: result.error }, result.status || 400);
      }
      state.version = (state.version || 0) + 1;
      state.updatedAt = now;
      state.expiresAt = now + SESSION_TTL_MS;
      await store.set(pin, state);
      return jsonResponse({
        ok: true,
        pin,
        state: sanitizeForBoard(state),
        serverNow: now,
      });
    }

    if (!(await timingSafeEqualStr(password, validPassword))) {
      return jsonResponse({ error: "Invalid teacher password." }, 401);
    }

    if (action === "auth") {
      state.teacherConnected = true;
      state.version = (state.version || 0) + 1;
      state.updatedAt = now;
      await store.set(pin, state);
      return jsonResponse({ ok: true, pin, state, serverNow: now });
    }

    if (action === "update") {
      const patch = body?.patch;
      if (!patch || typeof patch !== "object") {
        return jsonResponse({ error: "Missing patch object." }, 400);
      }
      for (const [k, v] of Object.entries(patch)) {
        if (ALLOWED_PATCH_KEYS.has(k)) {
          state[k] = v;
        }
      }
      state.teacherConnected = true;
      state.version = (state.version || 0) + 1;
      state.updatedAt = now;
      state.expiresAt = now + SESSION_TTL_MS;
      await store.set(pin, state);
      return jsonResponse({ ok: true, pin, state, serverNow: now });
    }

    return jsonResponse({ error: "Unsupported action." }, 400);
  }

  return jsonResponse({ error: "Method not allowed." }, 405);
}
