const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

const ALLOWED_PATCH_KEYS = new Set([
  "phase",
  "teacherConnected",
  "players",
  "mode",
  "currentPlayerIndex",
  "roundNumber",
  "timerDuration",
  "timerEndsAt",
  "remainingOnStop",
  "vocabLevels",
  "topicPools",
  "speechLang",
  "currentTopic",
  "currentWord",
  "currentWordId",
  "currentTranslation",
  "currentUnit",
  "wordRevealed",
  "wordDetected",
  "matchedText",
  "transcript",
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
    timerDuration: state.timerDuration || 60,
    timerEndsAt: state.timerEndsAt || null,
    remainingOnStop: state.remainingOnStop ?? null,
    currentTopic: state.currentTopic || null,
    wordRevealed: revealed,
    currentWord: revealed ? state.currentWord || null : null,
    currentTranslation: revealed ? state.currentTranslation || null : null,
    currentUnit: revealed ? state.currentUnit || null : null,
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
    timerDuration: 60,
    timerEndsAt: null,
    remainingOnStop: null,
    vocabLevels: ["2BACH", "1BACH"],
    topicPools: ["christmas", "pau", "bach2", "classic"],
    speechLang: "en-GB",
    currentTopic: null,
    currentWord: null,
    currentWordId: null,
    currentTranslation: null,
    currentUnit: null,
    wordRevealed: false,
    wordDetected: false,
    matchedText: null,
    transcript: "",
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

async function generateUniquePin(store, now) {
  for (let i = 0; i < 15; i++) {
    const pin = String(Math.floor(1000 + Math.random() * 9000));
    const existing = await store.get(pin);
    if (!existing || (existing.expiresAt && existing.expiresAt < now)) {
      return pin;
    }
  }
  return String(Math.floor(1000 + Math.random() * 9000));
}

function isValidPin(pin) {
  return typeof pin === "string" && /^\d{4}$/.test(pin);
}

export async function handleSessionRequest(req, { store, expectedPassword }) {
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
      if (password !== validPassword) {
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
      const pin = await generateUniquePin(store, now);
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

    if (password !== validPassword) {
      return jsonResponse({ error: "Invalid teacher password." }, 401);
    }

    const state = await store.get(pin);
    if (!state || (state.expiresAt && state.expiresAt < now)) {
      return jsonResponse({ error: "Game session not found or expired." }, 404);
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
