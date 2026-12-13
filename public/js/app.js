import { VOCABULARY } from "../data/vocabulary.js";
import { TOPICS, TOPIC_POOLS } from "../data/topics.js";
import { matchHiddenWord } from "./matcher.js";
import { calculateRoundScores } from "./scoring.js";
import { createSpeechController } from "./speech.js";
import {
  createSession,
  verifyTeacher,
  fetchSession,
  pushTeacherUpdate,
  startPolling,
} from "./sync.js";
import {
  setMuted,
  isMuted,
  unlockAudio,
  playDiceRoll,
  playTick,
  playTimeUp,
  playWordDetected,
  playScore,
} from "./sound.js";

const STORAGE_KEY = "hidden_word_teacher_auth_v1";

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatTime(totalSec) {
  const s = Math.max(0, Math.ceil(totalSec));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function getSelectedValues(selector) {
  return Array.from(document.querySelectorAll(selector))
    .filter((el) => el.checked)
    .map((el) => el.value);
}

function renderQrInto(container, url) {
  if (!container) return;
  if (typeof window.qrcode !== "function") {
    container.innerHTML = `<p style="color:#111;font-size:12px;">QR unavailable</p>`;
    return;
  }
  const qr = window.qrcode(0, "M");
  qr.addData(url);
  qr.make();
  container.innerHTML = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
}

function getTeacherJoinUrl(pin) {
  return `${window.location.origin}/?role=teacher&pin=${encodeURIComponent(pin)}`;
}

// ==================== APP STATE ====================
const app = {
  role: "landing",
  pin: null,
  password: "",
  state: null,
  clockOffset: 0,
  stopPoll: null,
  timerRaf: null,
  lastDiceToken: 0,
  lastSummaryKey: "",
  lastTickSecond: null,
  timeUpFiredForEndsAt: null,
  speech: createSpeechController(),
  liveTranscript: "",
  liveDetected: false,
  liveMatchedText: null,
  meaningVisible: false,
  flashMeaningVisible: false,
  setupMode: "students",
  setupInitializedForPin: null,
  speakerOverrideIndex: null,
  lastScoringRoundKey: "",
};

function showScreen(screenId) {
  for (const id of ["landing-screen", "board-screen", "teacher-screen"]) {
    $(id).classList.toggle("hidden", id !== screenId);
  }
}

function syncMuteButtons() {
  const icon = isMuted() ? "🔇" : "🔊";
  $("btn-board-mute").textContent = icon;
  $("btn-teacher-mute").textContent = icon;
}

function toggleMute() {
  setMuted(!isMuted());
  if (!isMuted()) unlockAudio();
  syncMuteButtons();
}

function stopBackgroundLoops() {
  if (app.stopPoll) {
    app.stopPoll();
    app.stopPoll = null;
  }
  if (app.timerRaf) {
    clearInterval(app.timerRaf);
    app.timerRaf = null;
  }
  app.speech.stop();
}

function resetAppToLanding() {
  stopBackgroundLoops();
  app.role = "landing";
  app.pin = null;
  app.state = null;
  window.history.replaceState({}, "", "/");
  showScreen("landing-screen");
}

// ==================== BOARD LOGIC ====================
function enterBoardMode(pin, initialState = null, serverNow = Date.now()) {
  stopBackgroundLoops();
  app.role = "board";
  app.pin = pin;
  app.clockOffset = serverNow - Date.now();
  app.lastDiceToken = initialState?.diceRollToken || 0;
  app.lastSummaryKey = "";
  app.lastTickSecond = null;
  app.timeUpFiredForEndsAt = null;

  window.history.replaceState({}, "", `/?role=board&pin=${encodeURIComponent(pin)}`);
  showScreen("board-screen");

  const joinUrl = getTeacherJoinUrl(pin);
  $("board-pin-top").textContent = pin;
  $("board-giant-pin").textContent = pin.split("").join(" ");
  $("board-join-url").textContent = joinUrl;
  $("modal-pin-text").textContent = pin;
  $("modal-join-url").textContent = joinUrl;
  renderQrInto($("board-qr-container"), joinUrl);
  renderQrInto($("modal-qr-container"), joinUrl);

  if (initialState) {
    app.state = initialState;
    renderBoard();
  }

  app.stopPoll = startPolling({
    pin,
    role: "board",
    intervalMs: 1000,
    onData: (payload) => {
      app.clockOffset = payload.serverNow - Date.now();
      app.state = payload.state;
      renderBoard();
    },
    onError: (err) => {
      if (err?.status === 404) {
        $("board-teacher-status").textContent = "Session expired";
        $("board-teacher-status").className = "status-pill status-wait";
      }
    },
  });

  app.timerRaf = setInterval(updateBoardTimerDisplay, 250);
}

function renderBoard() {
  const s = app.state;
  if (!s) return;

  $("board-round-badge").textContent = `Round ${s.roundNumber || 1}`;
  const statusEl = $("board-teacher-status");
  if (s.teacherConnected) {
    statusEl.textContent = "✅ Teacher Connected";
    statusEl.className = "status-pill status-ok";
  } else {
    statusEl.textContent = "Waiting for Teacher…";
    statusEl.className = "status-pill status-wait";
  }

  // Trigger dice roll animation & sound on new roll
  if ((s.diceRollToken || 0) > app.lastDiceToken) {
    app.lastDiceToken = s.diceRollToken;
    const dice = $("board-dice");
    dice.classList.remove("rolling");
    void dice.offsetWidth;
    dice.classList.add("rolling");
    playDiceRoll();
    setTimeout(() => dice.classList.remove("rolling"), 650);
  }

  // Trigger score jingle on new summary
  if (s.lastRoundSummary && s.wordRevealed) {
    const sumKey = `${s.roundNumber}-${s.lastRoundSummary.text}`;
    if (sumKey !== app.lastSummaryKey) {
      app.lastSummaryKey = sumKey;
      playScore(s.lastRoundSummary.outcomeType);
    }
  }

  const isLobby = s.phase === "lobby";
  const isPodium = s.phase === "podium";

  $("board-lobby").classList.toggle("hidden", !isLobby);
  $("board-active").classList.toggle("hidden", isLobby || isPodium);
  $("board-podium").classList.toggle("hidden", !isPodium);

  // Lobby player chips if teacher already configured them while in lobby
  const lobbyPlayersEl = $("board-lobby-players");
  if (s.players?.length > 0) {
    lobbyPlayersEl.classList.remove("hidden");
    lobbyPlayersEl.innerHTML = s.players
      .map((p) => `<span class="player-chip">🎅 ${escapeHtml(p.name)}</span>`)
      .join("");
  } else {
    lobbyPlayersEl.classList.add("hidden");
    lobbyPlayersEl.innerHTML = "";
  }

  if (isPodium) {
    renderBoardPodium(s.players || []);
    return;
  }

  if (isLobby) return;

  // Active Game Board
  const currentPlayer = s.players?.[s.currentPlayerIndex];
  $("board-mode-tag").textContent =
    s.mode === "teams" ? "🎄 CURRENT TEAM" : "🎤 CURRENT SPEAKER";
  $("board-speaker-name").textContent = currentPlayer ? currentPlayer.name : "Waiting…";

  if (s.currentTopic) {
    const poolInfo = TOPIC_POOLS[s.currentTopic.pool];
    const badgeLabel = poolInfo
      ? `${poolInfo.badge} · ${s.currentTopic.category}`
      : s.currentTopic.category;
    $("board-topic-area").innerHTML = `
      <span class="board-topic-badge">${escapeHtml(badgeLabel)}</span>
      <div class="board-topic-title">${escapeHtml(s.currentTopic.title)}</div>
    `;
  } else {
    $("board-topic-area").innerHTML = `<div class="waiting-prompt">Waiting for Teacher to roll the Christmas dice…</div>`;
  }

  const phaseLabels = {
    ready: "GET READY",
    rolled: "PREPARE TO SPEAK",
    speaking: "🎙️ SPEAKING NOW",
    scoring: "🏁 GUESS & SCORE",
  };
  $("board-phase-pill").textContent = phaseLabels[s.phase] || s.phase.toUpperCase();

  // Mystery vs Revealed Word
  const hiddenView = $("board-word-hidden-view");
  const revealedView = $("board-word-revealed-view");
  if (s.wordRevealed && s.currentWord) {
    hiddenView.classList.add("hidden");
    revealedView.classList.remove("hidden");
    $("board-revealed-word").textContent = s.currentWord;
    $("board-revealed-meta").textContent = s.currentUnit
      ? `${s.currentUnit}${s.currentTranslation ? ` — "${s.currentTranslation}"` : ""}`
      : "";
    const sumEl = $("board-round-summary");
    if (s.lastRoundSummary?.text) {
      sumEl.textContent = s.lastRoundSummary.text;
      sumEl.classList.remove("hidden");
    } else {
      sumEl.classList.add("hidden");
    }
  } else {
    hiddenView.classList.remove("hidden");
    revealedView.classList.add("hidden");
  }

  // Leaderboard sorted descending
  const sorted = (s.players || [])
    .map((p, idx) => ({ ...p, originalIndex: idx }))
    .sort((a, b) => (b.score || 0) - (a.score || 0));

  const lbEl = $("board-score-list");
  if (sorted.length === 0) {
    lbEl.innerHTML = `<p class="empty-msg">No players added yet.</p>`;
  } else {
    lbEl.innerHTML = sorted
      .map((p, rank) => {
        const medal = rank === 0 ? "🥇" : rank === 1 ? "🥈" : rank === 2 ? "🥉" : `${rank + 1}.`;
        const activeClass = p.originalIndex === s.currentPlayerIndex ? "lb-active" : "";
        return `
          <div class="lb-row ${activeClass}">
            <span><span class="lb-rank">${medal}</span>${escapeHtml(p.name)}</span>
            <span class="lb-score">${p.score || 0} pts</span>
          </div>
        `;
      })
      .join("");
  }

  updateBoardTimerDisplay();
}

function updateBoardTimerDisplay() {
  const s = app.state;
  if (!s) return;
  const timerEl = $("board-timer");

  if (s.phase === "speaking" && s.timerEndsAt) {
    const serverNow = Date.now() + app.clockOffset;
    const remSec = Math.max(0, Math.ceil((s.timerEndsAt - serverNow) / 1000));
    timerEl.textContent = formatTime(remSec);
    timerEl.classList.toggle("urgent", remSec > 0 && remSec <= 10);

    if (remSec > 0 && remSec <= 10 && app.lastTickSecond !== remSec) {
      app.lastTickSecond = remSec;
      playTick(true);
    }
    if (remSec <= 0 && app.timeUpFiredForEndsAt !== s.timerEndsAt) {
      app.timeUpFiredForEndsAt = s.timerEndsAt;
      playTimeUp();
    }
  } else if (s.phase === "scoring" && s.remainingOnStop != null) {
    timerEl.textContent = formatTime(s.remainingOnStop);
    timerEl.classList.remove("urgent");
  } else {
    timerEl.textContent = formatTime(s.timerDuration || 60);
    timerEl.classList.remove("urgent");
  }
}

function renderBoardPodium(players) {
  const sorted = [...players].sort((a, b) => (b.score || 0) - (a.score || 0));
  const medals = ["🥇", "🥈", "🥉"];
  const top3 = sorted.slice(0, 3);
  const rest = sorted.slice(3);

  $("podium-top3").innerHTML = top3
    .map(
      (p, idx) => `
      <div class="podium-card ${idx === 0 ? "p-first" : ""}">
        <div class="podium-medal">${medals[idx]}</div>
        <div class="podium-name">${escapeHtml(p.name)}</div>
        <div class="podium-pts">${p.score || 0} pts</div>
      </div>
    `
    )
    .join("");

  $("podium-rest").innerHTML = rest
    .map(
      (p, idx) => `
      <div class="lb-row">
        <span><span class="lb-rank">${idx + 4}.</span>${escapeHtml(p.name)}</span>
        <span class="lb-score">${p.score || 0} pts</span>
      </div>
    `
    )
    .join("");
}

// ==================== TEACHER REMOTE LOGIC ====================
function showTeacherLogin(prefillPin = "") {
  stopBackgroundLoops();
  app.role = "teacher";
  showScreen("teacher-screen");
  $("teacher-login").classList.remove("hidden");
  $("teacher-workspace").classList.add("hidden");
  $("teacher-login-error").classList.add("hidden");
  if (prefillPin) {
    $("teacher-pin-input").value = prefillPin;
  }
}

function switchTeacherTab(tabName) {
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tabName);
  });
  $("teacher-tab-controls").classList.toggle("hidden", tabName !== "controls");
  $("teacher-tab-notes").classList.toggle("hidden", tabName !== "notes");
  $("teacher-tab-setup").classList.toggle("hidden", tabName !== "setup");
}

async function connectTeacher(pin, password) {
  const res = await verifyTeacher(pin, password);
  app.role = "teacher";
  app.pin = pin;
  app.password = password;
  app.state = res.state;
  app.clockOffset = res.serverNow - Date.now();
  app.setupInitializedForPin = null;

  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ pin, password }));
  } catch {
    // Ignore storage quota errors
  }

  window.history.replaceState({}, "", `/?role=teacher&pin=${encodeURIComponent(pin)}`);
  showScreen("teacher-screen");
  $("teacher-login").classList.add("hidden");
  $("teacher-workspace").classList.remove("hidden");
  $("teacher-pin-badge").textContent = pin;

  hydrateSetupFormFromState();
  if (!app.state.players || app.state.players.length === 0) {
    switchTeacherTab("setup");
  } else {
    switchTeacherTab("controls");
  }

  renderTeacher();

  if (app.timerRaf) clearInterval(app.timerRaf);
  app.timerRaf = setInterval(updateTeacherTimerTick, 250);

  if (app.stopPoll) app.stopPoll();
  app.stopPoll = startPolling({
    pin,
    role: "teacher",
    password,
    intervalMs: 2000,
    onData: (payload) => {
      app.clockOffset = payload.serverNow - Date.now();
      // Only update remote state if server is newer and we aren't actively speaking
      if (payload.state.version > (app.state?.version || 0) && app.state?.phase !== "speaking") {
        app.state = payload.state;
        renderTeacher();
      }
    },
  });
}

function hydrateSetupFormFromState() {
  const s = app.state;
  if (!s || app.setupInitializedForPin === s.pin) return;
  app.setupInitializedForPin = s.pin;

  app.setupMode = s.mode || "students";
  document.querySelectorAll(".seg-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.mode === app.setupMode);
  });
  $("btn-preset-teams").classList.toggle("hidden", app.setupMode !== "teams");

  if (s.players?.length > 0) {
    $("setup-players-input").value = s.players.map((p) => p.name).join(", ");
  }

  const dur = s.timerDuration || 60;
  $("setup-timer-input").value = dur;
  document.querySelectorAll(".time-pill").forEach((p) => {
    p.classList.toggle("active", Number(p.dataset.sec) === dur);
  });

  const vocabSet = new Set(s.vocabLevels || ["2BACH", "1BACH"]);
  document.querySelectorAll(".vocab-pool-chk").forEach((c) => {
    c.checked = vocabSet.has(c.value);
  });

  const topicSet = new Set(s.topicPools || ["christmas", "pau", "bach2", "classic"]);
  document.querySelectorAll(".topic-pool-chk").forEach((c) => {
    c.checked = topicSet.has(c.value);
  });

  $("setup-speech-lang").value = s.speechLang || "en-GB";
  updateSetupPoolCounts();
}

function getFilteredVocab(levels) {
  const levelSet = new Set(levels?.length ? levels : ["2BACH", "1BACH"]);
  return VOCABULARY.filter((item) => item.levels.some((lv) => levelSet.has(lv)));
}

function getFilteredTopics(pools) {
  const poolSet = new Set(pools?.length ? pools : ["christmas", "pau", "bach2", "classic"]);
  return TOPICS.filter((t) => poolSet.has(t.pool));
}

function updateSetupPoolCounts() {
  const vCount = getFilteredVocab(getSelectedValues(".vocab-pool-chk")).length;
  const tCount = getFilteredTopics(getSelectedValues(".topic-pool-chk")).length;
  $("setup-vocab-count").textContent = String(vCount);
  $("setup-topic-count").textContent = String(tCount);
}

function pickNonRepeating(pool, usedIds) {
  const used = new Set(usedIds || []);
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

async function applyTeacherPatch(patch) {
  const res = await pushTeacherUpdate(app.pin, app.password, patch);
  app.clockOffset = res.serverNow - Date.now();
  app.state = res.state;
  renderTeacher();
}

function renderTeacher() {
  const s = app.state;
  if (!s) return;

  $("teacher-round-badge").textContent = `Round ${s.roundNumber || 1}`;
  const notesCount = (s.notesLog || []).length;
  $("notes-count").textContent = String(notesCount);

  const hasPlayers = Array.isArray(s.players) && s.players.length > 0;
  $("controls-need-setup").classList.toggle("hidden", hasPlayers);
  $("controls-main").classList.toggle("hidden", !hasPlayers);

  if (!hasPlayers) {
    renderNotesLog();
    return;
  }

  const speaker = s.players[s.currentPlayerIndex];
  $("teacher-speaker-name").textContent = speaker ? speaker.name : "-";

  const sel = $("teacher-speaker-select");
  sel.innerHTML = s.players
    .map(
      (p, idx) =>
        `<option value="${idx}" ${idx === s.currentPlayerIndex ? "selected" : ""}>${escapeHtml(p.name)} (${p.score || 0} pts)</option>`
    )
    .join("");

  const hasRolled = Boolean(s.currentWord && s.currentTopic);
  $("reroll-row").classList.toggle("hidden", !hasRolled || s.phase === "speaking");
  $("teacher-secret-card").classList.toggle("hidden", !hasRolled);
  $("teacher-mic-card").classList.toggle("hidden", !hasRolled);

  if (hasRolled) {
    const poolInfo = TOPIC_POOLS[s.currentTopic.pool];
    $("teacher-topic-badge").textContent = poolInfo
      ? `${poolInfo.badge} · ${s.currentTopic.category}`
      : s.currentTopic.category;
    $("teacher-topic-title").textContent = s.currentTopic.title;
    $("teacher-word-unit").textContent = s.currentUnit || "Vocabulary";
    $("teacher-hidden-word").textContent = s.currentWord;
    $("teacher-word-meaning").textContent = s.currentTranslation || "";
    $("teacher-word-meaning").classList.toggle("hidden", !app.meaningVisible);

    // Flash overlay values
    $("flash-word-text").textContent = s.currentWord;
    $("flash-word-unit").textContent = s.currentUnit || "";
    $("flash-word-meaning").textContent = s.currentTranslation || "";
    $("flash-word-meaning").classList.toggle("hidden", !app.flashMeaningVisible);
  }

  // Mic & timer controls
  const isSpeaking = s.phase === "speaking";
  const isScoring = s.phase === "scoring";
  $("btn-start-speaking").classList.toggle("hidden", isSpeaking || isScoring);
  $("btn-stop-speaking").classList.toggle("hidden", !isSpeaking);
  $("btn-restart-mic").classList.toggle("hidden", !isSpeaking || !app.speech.isSupported());
  $("speech-lang-badge").textContent = s.speechLang || "en-GB";

  renderDetectionAndTranscript();

  // Scoring panel
  $("teacher-scoring-card").classList.toggle("hidden", !isScoring);
  if (isScoring) {
    const roundKey = `${s.roundNumber}-${s.currentPlayerIndex}-${s.currentWordId}`;
    if (roundKey !== app.lastScoringRoundKey) {
      app.lastScoringRoundKey = roundKey;
      $("chk-said-word").checked = Boolean(app.liveDetected || s.wordDetected);
      $("auto-detect-tag").textContent =
        app.liveDetected || s.wordDetected
          ? "✅ Auto-detected"
          : "Not detected — verify";
      const grid = $("teacher-guesser-list");
      grid.innerHTML = s.players
        .map((p, idx) => {
          if (idx === s.currentPlayerIndex) return "";
          return `
            <label class="guesser-chk-label">
              <input type="checkbox" class="teacher-guesser-chk" value="${idx}" />
              <span>${escapeHtml(p.name)}</span>
            </label>
          `;
        })
        .join("");
    }
    $("btn-reveal-word-board").disabled = Boolean(s.wordRevealed);
    $("btn-reveal-word-board").textContent = s.wordRevealed
      ? "🎁 Revealed on Board"
      : "🎁 Reveal Word on Board";
  }

  updateTeacherTimerTick();
  renderNotesLog();
}

function renderDetectionAndTranscript() {
  const s = app.state;
  const pill = $("speech-detection-pill");
  const box = $("teacher-transcript-box");
  const detected = app.liveDetected || Boolean(s?.wordDetected);
  const text = app.liveTranscript || s?.transcript || "";

  if (detected) {
    pill.textContent = "✅ Hidden Word Detected!";
    pill.className = "detection-pill pill-detected";
  } else if (s?.phase === "speaking") {
    pill.textContent = app.speech.isSupported() ? "🎙️ Listening…" : "Manual Check";
    pill.className = "detection-pill pill-listening";
  } else {
    pill.textContent = "🎙️ Ready";
    pill.className = "detection-pill pill-idle";
  }

  if (!text.trim()) {
    box.textContent =
      s?.phase === "speaking"
        ? "Listening for English speech…"
        : 'Tap "Start Timer & Mic" when the student begins speaking…';
    return;
  }

  const word = s?.currentWord;
  if (word) {
    const m = matchHiddenWord(text, word);
    if (m.matched) {
      const before = escapeHtml(text.slice(0, m.startIndex));
      const match = escapeHtml(text.slice(m.startIndex, m.endIndex));
      const after = escapeHtml(text.slice(m.endIndex));
      box.innerHTML = `${before}<mark>${match}</mark>${after}`;
      box.scrollTop = box.scrollHeight;
      return;
    }
  }
  box.textContent = text;
  box.scrollTop = box.scrollHeight;
}

function updateTeacherTimerTick() {
  const s = app.state;
  if (!s) return;
  const el = $("teacher-timer-readout");
  if (s.phase === "speaking" && s.timerEndsAt) {
    const serverNow = Date.now() + app.clockOffset;
    const remSec = Math.max(0, Math.ceil((s.timerEndsAt - serverNow) / 1000));
    el.textContent = formatTime(remSec);
    if (remSec <= 0 && app.timeUpFiredForEndsAt !== s.timerEndsAt) {
      app.timeUpFiredForEndsAt = s.timerEndsAt;
      finishSpeakingPhase(0);
    }
  } else if (s.phase === "scoring" && s.remainingOnStop != null) {
    el.textContent = formatTime(s.remainingOnStop);
  } else {
    el.textContent = formatTime(s.timerDuration || 60);
  }
}

async function rollDiceAction({ keepTopic = false, keepWord = false } = {}) {
  const s = app.state;
  if (!s) return;

  const topicPool = getFilteredTopics(s.topicPools);
  const vocabPool = getFilteredVocab(s.vocabLevels);

  let nextTopic = s.currentTopic;
  let nextUsedTopicIds = s.usedTopicIds || [];
  if (!keepTopic || !nextTopic) {
    const pickedT = pickNonRepeating(topicPool, nextUsedTopicIds);
    nextTopic = pickedT.chosen;
    nextUsedTopicIds = pickedT.nextUsed;
  }

  let nextWordObj = s.currentWord
    ? {
        id: s.currentWordId,
        word: s.currentWord,
        translation: s.currentTranslation,
        unit: s.currentUnit,
      }
    : null;
  let nextUsedWordIds = s.usedWordIds || [];
  if (!keepWord || !nextWordObj) {
    const pickedW = pickNonRepeating(vocabPool, nextUsedWordIds);
    nextWordObj = pickedW.chosen;
    nextUsedWordIds = pickedW.nextUsed;
  }

  app.liveTranscript = "";
  app.liveDetected = false;
  app.liveMatchedText = null;
  app.meaningVisible = false;
  app.lastScoringRoundKey = "";
  $("speech-warning").classList.add("hidden");

  await applyTeacherPatch({
    phase: "rolled",
    currentTopic: nextTopic,
    currentWordId: nextWordObj.id,
    currentWord: nextWordObj.word,
    currentTranslation: nextWordObj.translation,
    currentUnit: nextWordObj.unit,
    usedTopicIds: nextUsedTopicIds,
    usedWordIds: nextUsedWordIds,
    wordRevealed: false,
    wordDetected: false,
    matchedText: null,
    transcript: "",
    lastRoundSummary: null,
    timerEndsAt: null,
    remainingOnStop: null,
    diceRollToken: (s.diceRollToken || 0) + 1,
  });
}

function startSpeechCapture() {
  const s = app.state;
  const word = s?.currentWord || "";
  $("speech-warning").classList.add("hidden");

  app.speech.start({
    lang: s?.speechLang || "en-GB",
    initialTranscript: app.liveTranscript,
    onTranscript: (text) => {
      app.liveTranscript = text;
      if (!app.liveDetected && word) {
        const res = matchHiddenWord(text, word);
        if (res.matched) {
          app.liveDetected = true;
          app.liveMatchedText = res.matchedText;
          playWordDetected();
        }
      }
      renderDetectionAndTranscript();
    },
    onStatus: (status) => {
      if (status === "unsupported" || status === "denied" || status === "error") {
        const pill = $("speech-detection-pill");
        pill.textContent = status === "denied" ? "Mic Blocked" : "Manual Check";
        pill.className = "detection-pill pill-error";
      }
    },
    onError: (msg) => {
      const warn = $("speech-warning");
      warn.textContent = msg;
      warn.classList.remove("hidden");
    },
  });
}

async function startSpeakingPhase() {
  const s = app.state;
  if (!s) return;
  unlockAudio();

  app.liveTranscript = "";
  app.liveDetected = false;
  app.liveMatchedText = null;
  app.timeUpFiredForEndsAt = null;

  // Must start synchronously inside click gesture for mobile Safari/Chrome
  startSpeechCapture();

  const durationMs = (s.timerDuration || 60) * 1000;
  const endsAt = Date.now() + app.clockOffset + durationMs;

  await applyTeacherPatch({
    phase: "speaking",
    timerEndsAt: endsAt,
    remainingOnStop: null,
    wordDetected: false,
    matchedText: null,
    transcript: "",
  });
}

async function finishSpeakingPhase(remainingSecOverride = null) {
  const s = app.state;
  if (!s || s.phase !== "speaking") return;

  app.speech.stop();
  const serverNow = Date.now() + app.clockOffset;
  const rem =
    remainingSecOverride !== null
      ? remainingSecOverride
      : Math.max(0, Math.ceil(((s.timerEndsAt || serverNow) - serverNow) / 1000));

  await applyTeacherPatch({
    phase: "scoring",
    timerEndsAt: null,
    remainingOnStop: rem,
    wordDetected: app.liveDetected,
    matchedText: app.liveMatchedText,
    transcript: app.liveTranscript,
  });
}

async function saveScoresAndNextTurn() {
  const s = app.state;
  if (!s) return;

  const saidWord = $("chk-said-word").checked;
  const guesserIndices = getSelectedValues(".teacher-guesser-chk").map(Number);

  const { updatedPlayers, outcomeType, summaryMessage } = calculateRoundScores({
    players: s.players,
    currentPlayerIndex: s.currentPlayerIndex,
    saidWord,
    guesserIndices,
  });

  const roundNotes = $("teacher-round-notes").value.trim();
  const speakerName = s.players[s.currentPlayerIndex]?.name || "Speaker";
  const nextLogEntry = {
    round: s.roundNumber || 1,
    speaker: speakerName,
    topic: s.currentTopic?.title || "",
    word: s.currentWord || "",
    saidWord,
    matchedText: app.liveMatchedText || s.matchedText || null,
    transcript: app.liveTranscript || s.transcript || "",
    notes: roundNotes,
    summary: summaryMessage,
  };

  const nextNotesLog = [...(s.notesLog || []), nextLogEntry];
  const nextIndex = (s.currentPlayerIndex + 1) % updatedPlayers.length;

  $("teacher-round-notes").value = "";
  app.liveTranscript = "";
  app.liveDetected = false;
  app.liveMatchedText = null;
  app.lastScoringRoundKey = "";

  await applyTeacherPatch({
    phase: "ready",
    players: updatedPlayers,
    currentPlayerIndex: nextIndex,
    roundNumber: (s.roundNumber || 1) + 1,
    wordRevealed: true,
    lastRoundSummary: { outcomeType, text: summaryMessage },
    notesLog: nextNotesLog,
    timerEndsAt: null,
    remainingOnStop: null,
  });
}

function renderNotesLog() {
  const log = app.state?.notesLog || [];
  const el = $("notes-log-list");
  if (log.length === 0) {
    el.innerHTML = `<p class="empty-msg">No saved rounds yet.</p>`;
    return;
  }

  el.innerHTML = [...log]
    .reverse()
    .map(
      (entry) => `
      <div class="note-entry">
        <div class="note-entry-head">
          Round ${entry.round} · ${escapeHtml(entry.speaker)} — "${escapeHtml(entry.word)}" (${entry.saidWord ? "Said" : "Missed"})
        </div>
        <div class="note-entry-body">Topic: ${escapeHtml(entry.topic)}
${entry.notes ? `Notes: ${escapeHtml(entry.notes)}` : "Notes: (none)"}</div>
      </div>
    `
    )
    .join("");
}

function formatNotesForExport() {
  const log = app.state?.notesLog || [];
  if (log.length === 0) return "No notes recorded yet.";
  return log
    .map(
      (e) =>
        `=== Round ${e.round}: ${e.speaker} ===\nTopic: ${e.topic}\nHidden Word: ${e.word} (${e.saidWord ? "SAID" : "MISSED"})\nResult: ${e.summary}\nTeacher Notes: ${e.notes || "(none)"}\nTranscript: ${e.transcript || "(none)"}\n`
    )
    .join("\n");
}

// ==================== EVENT WIRING ====================
function bindEvents() {
  // Landing
  $("btn-launch-board").addEventListener("click", async () => {
    unlockAudio();
    $("landing-board-error").classList.add("hidden");
    try {
      const res = await createSession();
      enterBoardMode(res.pin, res.state, res.serverNow);
    } catch (err) {
      $("landing-board-error").textContent = err.message;
      $("landing-board-error").classList.remove("hidden");
    }
  });

  $("btn-join-board").addEventListener("click", async () => {
    unlockAudio();
    const pin = $("join-board-pin").value.trim();
    const errEl = $("landing-board-error");
    errEl.classList.add("hidden");
    if (!/^\d{4}$/.test(pin)) {
      errEl.textContent = "Please enter a valid 4-digit Game PIN.";
      errEl.classList.remove("hidden");
      return;
    }
    try {
      const res = await fetchSession(pin, "board");
      enterBoardMode(pin, res.state, res.serverNow);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove("hidden");
    }
  });

  $("btn-open-teacher-login").addEventListener("click", () => {
    showTeacherLogin("");
  });

  // Board topbar & modal
  $("btn-board-mute").addEventListener("click", toggleMute);
  $("btn-teacher-mute").addEventListener("click", toggleMute);

  $("btn-board-fullscreen").addEventListener("click", () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  });

  $("btn-board-show-qr").addEventListener("click", () => {
    $("board-qr-modal").classList.remove("hidden");
  });
  $("btn-close-qr-modal").addEventListener("click", () => {
    $("board-qr-modal").classList.add("hidden");
  });
  $("btn-board-home").addEventListener("click", resetAppToLanding);

  // Teacher login
  $("btn-teacher-back-home").addEventListener("click", resetAppToLanding);

  $("teacher-login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    unlockAudio();
    const pin = $("teacher-pin-input").value.trim();
    const pwd = $("teacher-password-input").value.trim();
    const errEl = $("teacher-login-error");
    errEl.classList.add("hidden");
    try {
      await connectTeacher(pin, pwd);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove("hidden");
    }
  });

  $("btn-teacher-logout").addEventListener("click", () => {
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore
    }
    resetAppToLanding();
  });

  $("btn-teacher-finish").addEventListener("click", async () => {
    if (!app.state) return;
    if (!window.confirm("Finish the game and show the Christmas Podium on the whiteboard?")) return;
    app.speech.stop();
    await applyTeacherPatch({ phase: "podium", timerEndsAt: null });
  });

  // Tabs
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTeacherTab(btn.dataset.tab));
  });
  $("btn-go-setup").addEventListener("click", () => switchTeacherTab("setup"));

  // Setup controls
  document.querySelectorAll(".seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      app.setupMode = btn.dataset.mode;
      document.querySelectorAll(".seg-btn").forEach((b) => {
        b.classList.toggle("active", b === btn);
      });
      $("btn-preset-teams").classList.toggle("hidden", app.setupMode !== "teams");
    });
  });

  $("btn-preset-teams").addEventListener("click", () => {
    $("setup-players-input").value = "Reindeer, Elves, Snowmen, Santas";
  });

  document.querySelectorAll(".time-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      const sec = Number(pill.dataset.sec);
      $("setup-timer-input").value = sec;
      document.querySelectorAll(".time-pill").forEach((p) => {
        p.classList.toggle("active", p === pill);
      });
    });
  });

  document.querySelectorAll(".vocab-pool-chk, .topic-pool-chk").forEach((chk) => {
    chk.addEventListener("change", updateSetupPoolCounts);
  });

  $("teacher-setup-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const rawNames = $("setup-players-input")
      .value.split(",")
      .map((n) => n.trim())
      .filter(Boolean);
    if (rawNames.length === 0) {
      alert("Please enter at least one student or team name.");
      return;
    }

    const vocabLevels = getSelectedValues(".vocab-pool-chk");
    const topicPools = getSelectedValues(".topic-pool-chk");
    if (vocabLevels.length === 0) {
      alert("Please select at least one Vocabulary pool.");
      return;
    }
    if (topicPools.length === 0) {
      alert("Please select at least one Topic pool.");
      return;
    }

    const existingScores = new Map((app.state?.players || []).map((p) => [p.name, p.score || 0]));
    let names = rawNames;
    if ($("setup-shuffle-order").checked) {
      names = shuffleArray(names);
    }
    const players = names.map((name) => ({
      name,
      score: existingScores.get(name) || 0,
    }));

    const timerDuration = Math.max(15, Math.min(300, Number($("setup-timer-input").value) || 60));
    const speechLang = $("setup-speech-lang").value || "en-GB";

    const nextPhase = app.state?.phase === "lobby" || app.state?.phase === "podium"
      ? "ready"
      : app.state?.phase || "ready";

    await applyTeacherPatch({
      mode: app.setupMode,
      players,
      currentPlayerIndex: Math.min(app.state?.currentPlayerIndex || 0, players.length - 1),
      timerDuration,
      vocabLevels,
      topicPools,
      speechLang,
      phase: nextPhase,
    });
    switchTeacherTab("controls");
  });

  // Controls tab actions
  $("teacher-speaker-select").addEventListener("change", async (e) => {
    const idx = Number(e.target.value);
    if (!Number.isInteger(idx)) return;
    await applyTeacherPatch({ currentPlayerIndex: idx });
  });

  $("btn-roll-dice").addEventListener("click", () => rollDiceAction());
  $("btn-reroll-topic").addEventListener("click", () => rollDiceAction({ keepWord: true }));
  $("btn-reroll-word").addEventListener("click", () => rollDiceAction({ keepTopic: true }));

  $("btn-toggle-meaning").addEventListener("click", () => {
    app.meaningVisible = !app.meaningVisible;
    $("teacher-word-meaning").classList.toggle("hidden", !app.meaningVisible);
  });

  $("btn-flash-speaker").addEventListener("click", () => {
    app.flashMeaningVisible = false;
    $("flash-word-meaning").classList.add("hidden");
    $("speaker-flash-overlay").classList.remove("hidden");
  });
  $("btn-flash-toggle-meaning").addEventListener("click", () => {
    app.flashMeaningVisible = !app.flashMeaningVisible;
    $("flash-word-meaning").classList.toggle("hidden", !app.flashMeaningVisible);
  });
  $("btn-close-flash").addEventListener("click", () => {
    $("speaker-flash-overlay").classList.add("hidden");
  });

  $("btn-start-speaking").addEventListener("click", startSpeakingPhase);
  $("btn-stop-speaking").addEventListener("click", () => finishSpeakingPhase(null));
  $("btn-restart-mic").addEventListener("click", startSpeechCapture);

  $("btn-reveal-word-board").addEventListener("click", async () => {
    await applyTeacherPatch({ wordRevealed: true });
  });

  $("btn-guess-all").addEventListener("click", () => {
    document.querySelectorAll(".teacher-guesser-chk").forEach((c) => {
      c.checked = true;
    });
  });
  $("btn-guess-none").addEventListener("click", () => {
    document.querySelectorAll(".teacher-guesser-chk").forEach((c) => {
      c.checked = false;
    });
  });

  $("btn-save-scores").addEventListener("click", saveScoresAndNextTurn);

  // Notes export
  $("btn-copy-notes").addEventListener("click", async () => {
    const text = formatNotesForExport();
    try {
      await navigator.clipboard.writeText(text);
      $("btn-copy-notes").textContent = "✅ Copied!";
      setTimeout(() => {
        $("btn-copy-notes").textContent = "📋 Copy All Notes";
      }, 1500);
    } catch {
      alert(text);
    }
  });

  $("btn-download-notes").addEventListener("click", () => {
    const text = formatNotesForExport();
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `hidden-word-notes-pin-${app.pin || "class"}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  });
}

// ==================== BOOT ====================
async function boot() {
  bindEvents();
  syncMuteButtons();
  updateSetupPoolCounts();

  const params = new URLSearchParams(window.location.search);
  const role = params.get("role");
  const pin = (params.get("pin") || "").trim();

  if (role === "board" && /^\d{4}$/.test(pin)) {
    try {
      const res = await fetchSession(pin, "board");
      enterBoardMode(pin, res.state, res.serverNow);
      return;
    } catch {
      showScreen("landing-screen");
      return;
    }
  }

  if (role === "teacher") {
    try {
      const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || "null");
      if (saved && saved.password && (!pin || saved.pin === pin)) {
        await connectTeacher(saved.pin, saved.password);
        return;
      }
    } catch {
      // Fall through to login screen
    }
    showTeacherLogin(pin);
    return;
  }

  showScreen("landing-screen");
}

boot();
