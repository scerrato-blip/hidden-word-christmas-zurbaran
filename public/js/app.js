import { VOCABULARY } from "../data/vocabulary.js";
import { TOPICS, TOPIC_POOLS } from "../data/topics.js";
import { calculateRoundScores } from "./scoring.js";
import { buildTurnQueue, advanceTurnState, estimateClassSchedule } from "./turns.js";
import { initSnowCanvas, triggerBurst } from "./fx.js";
import {
  createSession,
  verifyTeacher,
  fetchSession,
  pushTeacherUpdate,
  pushBoardAction,
  startPolling,
} from "./sync.js";
import {
  setMuted,
  isMuted,
  toggleMusic,
  isMusicEnabled,
  setMusicDuck,
  unlockAudio,
  playRouletteTick,
  playTopicLock,
  playDiceRoll,
  playRevealFanfare,
  playTick,
  playTimeUp,
  playWordDetected,
  playScore,
  playPodiumFanfare,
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
  lastTeacherDiceToken: 0,
  boardRouletteRunning: false,
  teacherRouletteRunning: false,
  lastWordRevealed: false,
  lastBoardPhase: "",
  lastSummaryKey: "",
  lastTickSecond: null,
  timeUpFiredForEndsAt: null,
  // Board lobby & scoring state
  boardDraftPlayers: [],
  boardDraftDirty: false,
  boardMode: "students",
  boardTurnOrder: "random",
  boardTotalRounds: 2,
  boardClassMin: 45,
  boardSaidWord: false,
  lastBoardScoringKey: "",
  // Teacher mobile state
  teacherMarkedSaid: false,
  meaningVisible: false,
  flashMeaningVisible: false,
  setupMode: "students",
  setupTurnOrder: "random",
  setupInitializedForPin: null,
  lastTeacherScoringKey: "",
};

function showScreen(screenId) {
  for (const id of ["landing-screen", "board-screen", "teacher-screen"]) {
    $(id).classList.toggle("hidden", id !== screenId);
  }
}

function syncMuteButtons() {
  const muted = isMuted();
  $("btn-board-mute").textContent = muted ? "🔇 SFX" : "🔊 SFX";
  $("btn-teacher-mute").textContent = muted ? "🔇" : "🔊";
}

function syncMusicButton() {
  const btn = $("btn-board-music");
  if (!btn) return;
  const on = isMusicEnabled();
  btn.textContent = on ? "🎵 Music: ON" : "🎵 Music: OFF";
  btn.classList.toggle("music-on", on);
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
  app.boardRouletteRunning = false;
  app.lastWordRevealed = Boolean(initialState?.wordRevealed);
  app.lastBoardPhase = initialState?.phase || "";
  app.lastSummaryKey = "";
  app.lastTickSecond = null;
  app.timeUpFiredForEndsAt = null;
  app.boardDraftPlayers = Array.isArray(initialState?.players)
    ? initialState.players.map((p) => ({ ...p }))
    : [];
  app.boardDraftDirty = false;
  app.boardMode = initialState?.mode || "students";
  app.lastBoardScoringKey = "";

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

function updateBoardScheduleEstimate() {
  const el = $("board-schedule-est");
  if (!el) return;
  const count = app.boardDraftPlayers.length;
  const speakSec = Number($("board-setup-timer")?.value) || 60;
  const classMin = Number($("board-setup-class-min")?.value) || 45;
  const est = estimateClassSchedule({
    playerCount: count,
    totalRounds: app.boardTotalRounds,
    timerDurationSec: speakSec,
    classDurationMin: classMin,
  });

  if (count === 0) {
    el.className = "schedule-est-pill est-ok";
    el.textContent = `⏱️ Add players to estimate total time (${est.classDurationMin} min class)`;
    return;
  }

  if (app.boardTotalRounds === 0) {
    el.className = "schedule-est-pill est-ok";
    el.textContent = `⏱️ Unlimited rounds · ~${est.estimatedMinutes} min per round (${count} turns/round · ${est.classDurationMin} min class)`;
    return;
  }

  el.className = `schedule-est-pill ${est.fitsInClass ? "est-ok" : "est-over"}`;
  el.textContent = est.fitsInClass
    ? `✅ Fits in ${est.classDurationMin} min class: ~${est.estimatedMinutes} min (${est.totalTurns} turns across ${app.boardTotalRounds} rounds)`
    : `⚠️ ~${est.estimatedMinutes} min (${est.totalTurns} turns) exceeds ${est.classDurationMin} min class — try ${est.suggestedRounds} round(s) or shorter timer`;
}

function updateTeacherScheduleEstimate() {
  const el = $("teacher-schedule-est");
  if (!el) return;
  const rawNames = ($("setup-players-input")?.value || "")
    .split(",")
    .map((n) => n.trim())
    .filter(Boolean);
  const totalRounds = Number($("setup-total-rounds")?.value ?? 2);
  const classMin = Number($("setup-class-min")?.value) || 45;
  const speakSec = Number($("setup-timer-input")?.value) || 60;

  const est = estimateClassSchedule({
    playerCount: rawNames.length,
    totalRounds,
    timerDurationSec: speakSec,
    classDurationMin: classMin,
  });

  if (rawNames.length === 0) {
    el.className = "schedule-est-pill est-ok mt-8";
    el.textContent = `⏱️ ${est.classDurationMin} min class`;
    return;
  }

  if (totalRounds === 0) {
    el.className = "schedule-est-pill est-ok mt-8";
    el.textContent = `⏱️ Unlimited · ~${est.estimatedMinutes} min/round (${est.classDurationMin} min class)`;
    return;
  }

  el.className = `schedule-est-pill ${est.fitsInClass ? "est-ok" : "est-over"} mt-8`;
  el.textContent = est.fitsInClass
    ? `✅ ~${est.estimatedMinutes} min (${est.totalTurns} turns) — fits ${est.classDurationMin} min class`
    : `⚠️ ~${est.estimatedMinutes} min exceeds ${est.classDurationMin} min (suggest ${est.suggestedRounds} round(s))`;
}

function renderBoardDraftChips() {
  const container = $("board-setup-chips");
  if (!app.boardDraftPlayers.length) {
    container.innerHTML = `<span class="empty-msg">No players added yet.</span>`;
    updateBoardScheduleEstimate();
    return;
  }
  container.innerHTML = app.boardDraftPlayers
    .map(
      (p, idx) => `
      <span class="player-chip">
        <span>${app.boardMode === "teams" ? "🎄" : "🎅"} ${escapeHtml(p.name)}</span>
        <button type="button" class="chip-remove" data-remove-idx="${idx}" title="Remove">×</button>
      </span>
    `
    )
    .join("");
  updateBoardScheduleEstimate();
}

function syncBoardDecisionUI() {
  const yes = Boolean(app.boardSaidWord);
  $("btn-board-said-yes").classList.toggle("active", yes);
  $("btn-board-said-no").classList.toggle("active", !yes);
  $("board-guessers-section").classList.toggle("hidden", !yes);
  $("board-missed-notice").classList.toggle("hidden", yes);
}

function renderTopicHtml(topic, extraClass = "") {
  const poolInfo = TOPIC_POOLS[topic.pool];
  const badgeLabel = poolInfo
    ? `${poolInfo.badge} · ${topic.category}`
    : topic.category;
  return `
    <div class="${extraClass}">
      <span class="board-topic-badge">${escapeHtml(badgeLabel)}</span>
      <div class="board-topic-title">${escapeHtml(topic.title)}</div>
    </div>
  `;
}

function animateBoardTopicRoulette(finalTopic, token) {
  app.boardRouletteRunning = true;
  const dice = $("board-dice");
  dice.classList.remove("rolling");
  void dice.offsetWidth;
  dice.classList.add("rolling");
  playDiceRoll();

  const gift = $("mystery-gift-icon");
  if (gift) gift.classList.add("gift-shake");

  const delays = [55, 65, 75, 85, 95, 110, 125, 145, 165, 190, 215, 240];
  let step = 0;

  function tick() {
    if (app.role !== "board" || token !== app.lastDiceToken) {
      app.boardRouletteRunning = false;
      if (gift) gift.classList.remove("gift-shake");
      return;
    }

    if (step < delays.length) {
      const sample = TOPICS[Math.floor(Math.random() * TOPICS.length)];
      $("board-topic-area").innerHTML = renderTopicHtml(sample, "topic-roulette-slot");
      playRouletteTick(step / delays.length);
      const wait = delays[step];
      step += 1;
      setTimeout(tick, wait);
      return;
    }

    app.boardRouletteRunning = false;
    dice.classList.remove("rolling");
    if (gift) gift.classList.remove("gift-shake");

    const latestTopic = app.state?.currentTopic || finalTopic;
    if (latestTopic) {
      $("board-topic-area").innerHTML = renderTopicHtml(latestTopic, "topic-locked");
      playTopicLock();
      triggerBurst({ count: 38, originX: 0.38, originY: 0.42 });
    }
  }

  tick();
}

function renderBoard() {
  const s = app.state;
  if (!s) return;

  setMusicDuck(s.phase === "speaking");

  const playersCount = (s.players || []).length;
  const curRound = s.currentRound || 1;
  const maxRounds = s.totalRounds ?? 2;
  const posInRound = Math.min(playersCount || 1, (s.turnPosition || 0) + 1);
  if (playersCount > 0 && s.phase !== "lobby") {
    $("board-round-badge").textContent = maxRounds > 0
      ? `Round ${curRound} / ${maxRounds} · Turn ${posInRound} / ${playersCount}`
      : `Round ${curRound} · Turn ${posInRound} / ${playersCount}`;
  } else {
    $("board-round-badge").textContent = maxRounds > 0 ? `Rounds: ${maxRounds}` : "Rounds: ∞";
  }
  const statusEl = $("board-teacher-status");
  if (s.teacherConnected) {
    statusEl.textContent = "✅ Teacher Connected";
    statusEl.className = "status-pill status-ok";
  } else {
    statusEl.textContent = "Waiting for Teacher…";
    statusEl.className = "status-pill status-wait";
  }

  let triggeredRouletteNow = false;
  if ((s.diceRollToken || 0) > app.lastDiceToken) {
    app.lastDiceToken = s.diceRollToken;
    triggeredRouletteNow = true;
    animateBoardTopicRoulette(s.currentTopic, s.diceRollToken);
  }

  if (s.lastRoundSummary && s.wordRevealed) {
    const sumKey = `${s.roundNumber}-${s.lastRoundSummary.text}`;
    if (sumKey !== app.lastSummaryKey) {
      app.lastSummaryKey = sumKey;
      playScore(s.lastRoundSummary.outcomeType);
      if (s.lastRoundSummary.outcomeType === "perfect" || s.lastRoundSummary.outcomeType === "hidden") {
        triggerBurst({ count: 75, originX: 0.5, originY: 0.4 });
      }
    }
  }

  const isLobby = s.phase === "lobby";
  const isPodium = s.phase === "podium";

  $("board-lobby").classList.toggle("hidden", !isLobby);
  $("board-active").classList.toggle("hidden", isLobby || isPodium);
  $("board-podium").classList.toggle("hidden", !isPodium);
  $("btn-board-edit-players").classList.toggle("hidden", isLobby);
  $("btn-board-podium").classList.toggle("hidden", isLobby || isPodium);

  if (isLobby) {
    app.lastBoardPhase = "lobby";
    if (!app.boardDraftDirty && Array.isArray(s.players)) {
      app.boardDraftPlayers = s.players.map((p) => ({ ...p }));
      app.boardMode = s.mode || "students";
      app.boardTurnOrder = s.turnOrder || "random";
      app.boardTotalRounds = s.totalRounds ?? 2;
      app.boardClassMin = s.classDurationMin || 45;
      document.querySelectorAll(".board-seg-btn").forEach((b) => {
        b.classList.toggle("active", b.dataset.mode === app.boardMode);
      });
      document.querySelectorAll(".board-order-btn").forEach((b) => {
        b.classList.toggle("active", b.dataset.order === app.boardTurnOrder);
      });
      document.querySelectorAll(".board-rounds-pill").forEach((b) => {
        b.classList.toggle("active", Number(b.dataset.rounds) === app.boardTotalRounds);
      });
      $("board-setup-class-min").value = app.boardClassMin;
      $("btn-board-preset-teams").classList.toggle("hidden", app.boardMode !== "teams");
      $("board-add-player-input").placeholder =
        app.boardMode === "teams"
          ? "Type team name (or tap Christmas Teams) and press Enter…"
          : "Type student name and press Enter…";
    }
    renderBoardDraftChips();
    updateBoardTimerDisplay();
    return;
  }

  if (isPodium) {
    if (app.lastBoardPhase !== "podium") {
      app.lastBoardPhase = "podium";
      playPodiumFanfare();
      triggerBurst({ count: 95, originX: 0.5, originY: 0.35 });
    }
    renderBoardPodium(s.players || []);
    return;
  }

  app.lastBoardPhase = s.phase;

  // Active Game Board
  const players = s.players || [];
  const currentPlayer = players[s.currentPlayerIndex];
  $("board-mode-tag").textContent =
    s.mode === "teams" ? "🎄 CURRENT TEAM" : "🎤 CURRENT SPEAKER";
  $("board-speaker-name").textContent = currentPlayer ? currentPlayer.name : "Waiting…";

  const boardSel = $("board-speaker-select");
  boardSel.innerHTML = players
    .map(
      (p, idx) =>
        `<option value="${idx}" ${idx === s.currentPlayerIndex ? "selected" : ""}>${escapeHtml(p.name)}</option>`
    )
    .join("");

  const upNextEl = $("board-up-next");
  if (players.length > 1 && Array.isArray(s.turnQueue) && s.turnQueue.length === players.length) {
    upNextEl.classList.remove("hidden");
    const pos = s.turnPosition || 0;
    if (pos + 1 < s.turnQueue.length) {
      const nextPlayer = players[s.turnQueue[pos + 1]];
      upNextEl.textContent = `⏭️ Up Next: ${nextPlayer?.name || "—"}`;
    } else if ((s.totalRounds ?? 2) > 0 && (s.currentRound || 1) >= (s.totalRounds ?? 2)) {
      upNextEl.textContent = "🏁 Final Turn of Game!";
    } else {
      upNextEl.textContent = `🔄 Next: Round ${(s.currentRound || 1) + 1}`;
    }
  } else {
    upNextEl.classList.add("hidden");
  }

  if (!app.boardRouletteRunning && !triggeredRouletteNow) {
    if (s.currentTopic) {
      $("board-topic-area").innerHTML = renderTopicHtml(s.currentTopic);
    } else {
      $("board-topic-area").innerHTML = `<div class="waiting-prompt">Click the dice to pick a Topic &amp; Hidden Word!</div>`;
    }
  }

  const isSpeaking = s.phase === "speaking";
  const isScoring = s.phase === "scoring";
  const isRolled = s.phase === "rolled";

  $("board-active").classList.toggle("scoring-focus", isScoring);

  $("btn-board-roll").classList.toggle("hidden", isSpeaking || isScoring);
  $("btn-board-reroll-topic").classList.toggle("hidden", !isRolled);
  $("btn-board-reroll-word").classList.toggle("hidden", !isRolled);
  $("btn-board-start-timer").classList.toggle("hidden", !isRolled);
  $("btn-board-stop-timer").classList.toggle("hidden", !isSpeaking);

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
  const isRevealedNow = Boolean(s.wordRevealed && s.currentWord);
  if (isRevealedNow) {
    hiddenView.classList.add("hidden");
    revealedView.classList.remove("hidden");
    if (!app.lastWordRevealed) {
      revealedView.classList.remove("word-unwrap");
      void revealedView.offsetWidth;
      revealedView.classList.add("word-unwrap");
      if (s.phase === "scoring") {
        playRevealFanfare();
        triggerBurst({ count: 55, originX: 0.42, originY: 0.65 });
      }
    }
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
  app.lastWordRevealed = isRevealedNow;

  // Board Scoring Panel
  $("board-scoring-panel").classList.toggle("hidden", !isScoring);
  if (isScoring) {
    const scoringKey = `${s.roundNumber}-${s.currentPlayerIndex}-${s.currentTopic?.id || ""}`;
    if (scoringKey !== app.lastBoardScoringKey) {
      app.lastBoardScoringKey = scoringKey;
      app.boardSaidWord = Boolean(s.teacherConfirmedSaid);
      syncBoardDecisionUI();
      $("board-guesser-list").innerHTML = players
        .map((p, idx) => {
          if (idx === s.currentPlayerIndex) return "";
          return `
            <label class="guesser-chk-label">
              <input type="checkbox" class="board-guesser-chk" value="${idx}" />
              <span>${escapeHtml(p.name)}</span>
            </label>
          `;
        })
        .join("");
    }
    $("btn-board-reveal-word").disabled = Boolean(s.wordRevealed);
    $("btn-board-reveal-word").textContent = s.wordRevealed
      ? "🎁 Revealed"
      : "🎁 Reveal Hidden Word";
  }

  // Leaderboard sorted descending
  const spokenSet = new Set(
    Array.isArray(s.turnQueue) ? s.turnQueue.slice(0, s.turnPosition || 0) : []
  );
  const sorted = players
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
        const spokenBadge = spokenSet.has(p.originalIndex)
          ? `<span class="lb-spoken-check" title="Already spoke this round">✓</span>`
          : "";
        return `
          <div class="lb-row ${activeClass}">
            <span><span class="lb-rank">${medal}</span>${escapeHtml(p.name)}${spokenBadge}</span>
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

  // Class duration clock (default 45 min)
  const classEl = $("board-class-timer");
  if (classEl) {
    if (s.classEndsAt && s.phase !== "lobby" && s.phase !== "podium") {
      const serverNow = Date.now() + app.clockOffset;
      const classRemSec = Math.max(0, Math.ceil((s.classEndsAt - serverNow) / 1000));
      classEl.classList.remove("hidden");
      classEl.textContent = `🏫 Class: ${formatTime(classRemSec)}`;
      classEl.classList.toggle("low-time", classRemSec > 0 && classRemSec <= 300);
    } else {
      classEl.classList.add("hidden");
    }
  }

  const timerEl = $("board-timer");
  const ringEl = $("timer-ring-progress");
  const RING_CIRC = 339.292;
  const totalDur = Math.max(1, Number(s.timerDuration) || 60);

  if (s.phase === "speaking" && s.timerEndsAt) {
    const serverNow = Date.now() + app.clockOffset;
    const remMs = Math.max(0, s.timerEndsAt - serverNow);
    const remSec = Math.ceil(remMs / 1000);
    timerEl.textContent = formatTime(remSec);
    const urgent = remSec > 0 && remSec <= 10;
    timerEl.classList.toggle("urgent", urgent);
    if (ringEl) {
      const ratio = Math.min(1, Math.max(0, remMs / (totalDur * 1000)));
      ringEl.style.strokeDashoffset = String(RING_CIRC * (1 - ratio));
      ringEl.classList.toggle("urgent", urgent);
    }

    if (remSec > 0 && remSec <= 10 && app.lastTickSecond !== remSec) {
      app.lastTickSecond = remSec;
      playTick(true);
    }
    if (remSec <= 0 && app.timeUpFiredForEndsAt !== s.timerEndsAt) {
      app.timeUpFiredForEndsAt = s.timerEndsAt;
      playTimeUp();
      if (app.role === "board") {
        pushBoardAction(app.pin, "stop-timer").then((res) => {
          app.clockOffset = res.serverNow - Date.now();
          app.state = res.state;
          renderBoard();
        }).catch(() => {});
      }
    }
  } else if (s.phase === "scoring" && s.remainingOnStop != null) {
    timerEl.textContent = formatTime(s.remainingOnStop);
    timerEl.classList.remove("urgent");
    if (ringEl) {
      const ratio = Math.min(1, Math.max(0, s.remainingOnStop / totalDur));
      ringEl.style.strokeDashoffset = String(RING_CIRC * (1 - ratio));
      ringEl.classList.remove("urgent");
    }
  } else {
    timerEl.textContent = formatTime(totalDur);
    timerEl.classList.remove("urgent");
    if (ringEl) {
      ringEl.style.strokeDashoffset = "0";
      ringEl.classList.remove("urgent");
    }
  }
}

function renderBoardPodium(players) {
  const sorted = [...players].sort((a, b) => (b.score || 0) - (a.score || 0));
  const top3 = sorted.slice(0, 3);
  const rest = sorted.slice(3);

  // Order visually as [2nd, 1st, 3rd] when 3+ players
  const podiumEntries = top3.length === 3
    ? [
        { player: top3[1], medal: "🥈", cls: "p-second" },
        { player: top3[0], medal: "👑 🥇", cls: "p-first" },
        { player: top3[2], medal: "🥉", cls: "p-third" },
      ]
    : top3.map((p, idx) => ({
        player: p,
        medal: idx === 0 ? "👑 🥇" : "🥈",
        cls: idx === 0 ? "p-first" : "p-second",
      }));

  $("podium-top3").innerHTML = podiumEntries
    .map(
      ({ player, medal, cls }) => `
      <div class="podium-card ${cls}">
        <div class="podium-medal">${medal}</div>
        <div class="podium-name">${escapeHtml(player.name)}</div>
        <div class="podium-pts">${player.score || 0} pts</div>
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
  app.lastTeacherDiceToken = res.state?.diceRollToken || 0;
  app.teacherRouletteRunning = false;
  app.teacherMarkedSaid = Boolean(res.state?.wordDetected);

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
    intervalMs: 1000,
    onData: (payload) => {
      app.clockOffset = payload.serverNow - Date.now();
      if (payload.state.version > (app.state?.version || 0)) {
        const prevPlayersEmpty = !(app.state?.players?.length);
        app.state = payload.state;
        app.teacherMarkedSaid = Boolean(payload.state.wordDetected);
        if (prevPlayersEmpty && payload.state.players?.length > 0) {
          app.setupInitializedForPin = null;
          hydrateSetupFormFromState();
          switchTeacherTab("controls");
        }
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

  app.setupTurnOrder = s.turnOrder || "random";
  document.querySelectorAll(".setup-order-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.order === app.setupTurnOrder);
  });

  if (s.players?.length > 0) {
    $("setup-players-input").value = s.players.map((p) => p.name).join(", ");
  }

  $("setup-total-rounds").value = s.totalRounds ?? 2;
  $("setup-class-min").value = s.classDurationMin || 45;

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

  updateSetupPoolCounts();
  updateTeacherScheduleEstimate();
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

function syncTeacherWordSaidUI() {
  const said = Boolean(app.teacherMarkedSaid);
  const pill = $("word-said-pill");
  const toggleBtn = $("btn-toggle-word-said");

  if (said) {
    pill.textContent = "✅ Word Said!";
    pill.className = "detection-pill pill-detected";
    toggleBtn.textContent = "✅ Hidden Word SAID! (Tap to undo)";
    toggleBtn.className = "btn btn-emerald btn-lg mt-10";
  } else {
    pill.textContent = "⏳ Not said yet";
    pill.className = "detection-pill pill-idle";
    toggleBtn.textContent = "⭕ Mark Hidden Word as SAID";
    toggleBtn.className = "btn btn-outline btn-lg mt-10";
  }

  $("btn-decision-yes").classList.toggle("active", said);
  $("btn-decision-no").classList.toggle("active", !said);
  $("teacher-guessers-section").classList.toggle("hidden", !said);
  $("teacher-missed-notice").classList.toggle("hidden", said);
}

function animateTeacherWordRoulette(finalWord, token) {
  app.teacherRouletteRunning = true;
  const wordEl = $("teacher-hidden-word");
  wordEl.classList.add("word-roulette-spinning");
  const delays = [50, 60, 70, 85, 100, 120, 140, 165];
  let step = 0;

  function tick() {
    if (app.role !== "teacher" || token !== app.lastTeacherDiceToken) {
      app.teacherRouletteRunning = false;
      wordEl.classList.remove("word-roulette-spinning");
      return;
    }
    if (step < delays.length) {
      const sample = VOCABULARY[Math.floor(Math.random() * VOCABULARY.length)];
      wordEl.textContent = sample.word;
      const wait = delays[step];
      step += 1;
      setTimeout(tick, wait);
      return;
    }
    app.teacherRouletteRunning = false;
    wordEl.classList.remove("word-roulette-spinning");
    wordEl.textContent = app.state?.currentWord || finalWord;
    playWordDetected();
  }

  tick();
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
  $("teacher-timer-card").classList.toggle("hidden", !hasRolled);

  let triggeredWordRoulette = false;
  if (hasRolled && (s.diceRollToken || 0) > app.lastTeacherDiceToken) {
    app.lastTeacherDiceToken = s.diceRollToken;
    triggeredWordRoulette = true;
    animateTeacherWordRoulette(s.currentWord, s.diceRollToken);
  }

  if (hasRolled) {
    const poolInfo = TOPIC_POOLS[s.currentTopic.pool];
    $("teacher-topic-badge").textContent = poolInfo
      ? `${poolInfo.badge} · ${s.currentTopic.category}`
      : s.currentTopic.category;
    $("teacher-topic-title").textContent = s.currentTopic.title;
    $("teacher-word-unit").textContent = s.currentUnit || "Vocabulary";
    if (!app.teacherRouletteRunning && !triggeredWordRoulette) {
      $("teacher-hidden-word").textContent = s.currentWord;
    }
    $("teacher-word-meaning").textContent = s.currentTranslation || "";
    $("teacher-word-meaning").classList.toggle("hidden", !app.meaningVisible);

    // Flash overlay values
    $("flash-word-text").textContent = s.currentWord;
    $("flash-word-unit").textContent = s.currentUnit || "";
    $("flash-word-meaning").textContent = s.currentTranslation || "";
    $("flash-word-meaning").classList.toggle("hidden", !app.flashMeaningVisible);
  }

  const isSpeaking = s.phase === "speaking";
  const isScoring = s.phase === "scoring";
  $("btn-start-speaking").classList.toggle("hidden", isSpeaking || isScoring);
  $("btn-stop-speaking").classList.toggle("hidden", !isSpeaking);
  $("btn-toggle-word-said").classList.toggle("hidden", !isSpeaking && !isScoring);

  syncTeacherWordSaidUI();

  // Scoring panel
  $("teacher-scoring-card").classList.toggle("hidden", !isScoring);
  if (isScoring) {
    const roundKey = `${s.roundNumber}-${s.currentPlayerIndex}-${s.currentWordId}`;
    if (roundKey !== app.lastTeacherScoringKey) {
      app.lastTeacherScoringKey = roundKey;
      app.teacherMarkedSaid = Boolean(s.wordDetected);
      syncTeacherWordSaidUI();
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

  app.teacherMarkedSaid = false;
  app.meaningVisible = false;
  app.lastTeacherScoringKey = "";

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
    lastRoundSummary: null,
    timerEndsAt: null,
    remainingOnStop: null,
    diceRollToken: (s.diceRollToken || 0) + 1,
  });
}

async function startSpeakingPhase() {
  const s = app.state;
  if (!s) return;
  unlockAudio();

  app.teacherMarkedSaid = false;
  app.timeUpFiredForEndsAt = null;

  const durationMs = (s.timerDuration || 60) * 1000;
  const endsAt = Date.now() + app.clockOffset + durationMs;

  await applyTeacherPatch({
    phase: "speaking",
    timerEndsAt: endsAt,
    remainingOnStop: null,
    wordDetected: false,
  });
}

async function finishSpeakingPhase(remainingSecOverride = null) {
  const s = app.state;
  if (!s || s.phase !== "speaking") return;

  const serverNow = Date.now() + app.clockOffset;
  const rem =
    remainingSecOverride !== null
      ? remainingSecOverride
      : Math.max(0, Math.ceil(((s.timerEndsAt || serverNow) - serverNow) / 1000));

  await applyTeacherPatch({
    phase: "scoring",
    timerEndsAt: null,
    remainingOnStop: rem,
    wordDetected: Boolean(app.teacherMarkedSaid),
  });
}

async function saveScoresAndNextTurn() {
  const s = app.state;
  if (!s) return;

  const saidWord = Boolean(app.teacherMarkedSaid);
  const guesserIndices = saidWord
    ? getSelectedValues(".teacher-guesser-chk").map(Number)
    : [];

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
    notes: roundNotes,
    summary: summaryMessage,
  };

  const nextNotesLog = [...(s.notesLog || []), nextLogEntry];
  const adv = advanceTurnState({
    playerCount: updatedPlayers.length,
    turnQueue: s.turnQueue,
    turnPosition: s.turnPosition,
    currentRound: s.currentRound || 1,
    totalRounds: s.totalRounds ?? 2,
    turnOrder: s.turnOrder || "random",
  });

  $("teacher-round-notes").value = "";
  app.teacherMarkedSaid = false;
  app.lastTeacherScoringKey = "";

  await applyTeacherPatch({
    phase: adv.finishedAllRounds ? "podium" : "ready",
    players: updatedPlayers,
    turnQueue: adv.turnQueue,
    turnPosition: adv.turnPosition,
    currentRound: adv.currentRound,
    currentPlayerIndex: adv.currentPlayerIndex,
    roundNumber: (s.roundNumber || 1) + 1,
    wordRevealed: true,
    wordDetected: false,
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
        `=== Round ${e.round}: ${e.speaker} ===\nTopic: ${e.topic}\nHidden Word: ${e.word} (${e.saidWord ? "SAID" : "MISSED"})\nResult: ${e.summary}\nTeacher Notes: ${e.notes || "(none)"}\n`
    )
    .join("\n");
}

// ==================== BOARD ACTIONS HELPER ====================
async function runBoardAction(boardAction, payload = {}) {
  const res = await pushBoardAction(app.pin, boardAction, payload);
  app.clockOffset = res.serverNow - Date.now();
  app.state = res.state;
  renderBoard();
}

function addBoardPlayerNames(rawText) {
  const parts = rawText
    .split(",")
    .map((n) => n.trim())
    .filter(Boolean);
  if (!parts.length) return;
  const existing = new Set(app.boardDraftPlayers.map((p) => p.name.toLowerCase()));
  for (const name of parts) {
    if (!existing.has(name.toLowerCase())) {
      app.boardDraftPlayers.push({ name, score: 0 });
      existing.add(name.toLowerCase());
    }
  }
  app.boardDraftDirty = true;
  renderBoardDraftChips();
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
  $("btn-board-music").addEventListener("click", () => {
    unlockAudio();
    toggleMusic();
    syncMusicButton();
  });
  $("btn-board-mute").addEventListener("click", toggleMute);
  $("btn-teacher-mute").addEventListener("click", toggleMute);

  function isNativeFullscreen() {
    return Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  }

  function syncFullscreenButton() {
    const btn = $("btn-global-fullscreen");
    if (!btn) return;
    const active = isNativeFullscreen() || document.body.classList.contains("pseudo-fullscreen");
    btn.classList.toggle("is-fullscreen", active);
    btn.setAttribute("aria-pressed", String(active));
    const icon = btn.querySelector(".fs-icon");
    const label = btn.querySelector(".fs-label");
    if (icon) icon.textContent = active ? "✕" : "⛶";
    if (label) label.textContent = active ? "Exit" : "Fullscreen";
  }

  function setupGlobalFullscreen() {
    const btn = $("btn-global-fullscreen");
    if (!btn) return;

    const enterExpandedFallback = () => {
      if (window.self !== window.top) {
        const opened = window.open(window.location.href, "_blank", "noopener");
        if (opened) return;
      }
      document.body.classList.add("pseudo-fullscreen");
      window.scrollTo(0, 0);
      syncFullscreenButton();
    };

    btn.addEventListener("click", () => {
      if (isNativeFullscreen()) {
        const exitFn = document.exitFullscreen || document.webkitExitFullscreen;
        document.body.classList.remove("pseudo-fullscreen");
        Promise.resolve(exitFn?.call(document)).catch(() => {}).finally(syncFullscreenButton);
        return;
      }

      if (document.body.classList.contains("pseudo-fullscreen")) {
        document.body.classList.remove("pseudo-fullscreen");
        syncFullscreenButton();
        return;
      }

      const root = document.documentElement;
      const reqFn = root.requestFullscreen || root.webkitRequestFullscreen;
      if (typeof reqFn === "function") {
        try {
          Promise.resolve(reqFn.call(root)).then(syncFullscreenButton).catch(enterExpandedFallback);
          return;
        } catch {
          // Fall through to fallback
        }
      }
      enterExpandedFallback();
    });

    document.addEventListener("fullscreenchange", syncFullscreenButton);
    document.addEventListener("webkitfullscreenchange", syncFullscreenButton);
    syncFullscreenButton();
  }

  setupGlobalFullscreen();

  $("btn-board-show-rules").addEventListener("click", () => {
    $("board-rules-modal").classList.remove("hidden");
  });
  $("btn-close-rules-modal").addEventListener("click", () => {
    $("board-rules-modal").classList.add("hidden");
  });
  $("board-rules-modal").addEventListener("click", (e) => {
    if (e.target === $("board-rules-modal")) $("board-rules-modal").classList.add("hidden");
  });

  $("btn-board-show-qr").addEventListener("click", () => {
    $("board-qr-modal").classList.remove("hidden");
  });
  $("btn-close-qr-modal").addEventListener("click", () => {
    $("board-qr-modal").classList.add("hidden");
  });
  $("board-qr-modal").addEventListener("click", (e) => {
    if (e.target === $("board-qr-modal")) $("board-qr-modal").classList.add("hidden");
  });
  $("btn-board-home").addEventListener("click", resetAppToLanding);

  // Board Lobby Student Name Entry
  document.querySelectorAll(".board-seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      app.boardMode = btn.dataset.mode;
      app.boardDraftDirty = true;
      document.querySelectorAll(".board-seg-btn").forEach((b) => {
        b.classList.toggle("active", b === btn);
      });
      $("btn-board-preset-teams").classList.toggle("hidden", app.boardMode !== "teams");
      $("board-add-player-input").placeholder =
        app.boardMode === "teams"
          ? "Type team name (or tap Christmas Teams) and press Enter…"
          : "Type student name and press Enter…";
      renderBoardDraftChips();
    });
  });

  $("btn-board-preset-teams").addEventListener("click", () => {
    app.boardDraftPlayers = [
      { name: "Reindeer", score: 0 },
      { name: "Elves", score: 0 },
      { name: "Snowmen", score: 0 },
      { name: "Santas", score: 0 },
    ];
    app.boardDraftDirty = true;
    renderBoardDraftChips();
  });

  $("btn-board-add-player").addEventListener("click", () => {
    const input = $("board-add-player-input");
    addBoardPlayerNames(input.value);
    input.value = "";
    input.focus();
  });

  $("board-add-player-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      const input = $("board-add-player-input");
      addBoardPlayerNames(input.value);
      input.value = "";
    }
  });

  $("board-setup-chips").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-remove-idx]");
    if (!btn) return;
    const idx = Number(btn.dataset.removeIdx);
    app.boardDraftPlayers.splice(idx, 1);
    app.boardDraftDirty = true;
    renderBoardDraftChips();
  });

  document.querySelectorAll(".board-order-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      app.boardTurnOrder = btn.dataset.order;
      app.boardDraftDirty = true;
      document.querySelectorAll(".board-order-btn").forEach((b) => {
        b.classList.toggle("active", b === btn);
      });
    });
  });

  document.querySelectorAll(".board-rounds-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      app.boardTotalRounds = Number(pill.dataset.rounds);
      app.boardDraftDirty = true;
      document.querySelectorAll(".board-rounds-pill").forEach((p) => {
        p.classList.toggle("active", p === pill);
      });
      updateBoardScheduleEstimate();
    });
  });

  document.querySelectorAll(".board-time-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      const sec = Number(pill.dataset.sec);
      $("board-setup-timer").value = sec;
      document.querySelectorAll(".board-time-pill").forEach((p) => {
        p.classList.toggle("active", p === pill);
      });
      updateBoardScheduleEstimate();
    });
  });

  $("board-setup-timer").addEventListener("input", updateBoardScheduleEstimate);
  $("board-setup-class-min").addEventListener("input", () => {
    app.boardClassMin = Math.max(10, Math.min(180, Number($("board-setup-class-min").value) || 45));
    app.boardDraftDirty = true;
    updateBoardScheduleEstimate();
  });

  $("btn-board-start-game").addEventListener("click", async () => {
    unlockAudio();
    const pendingInput = $("board-add-player-input").value.trim();
    if (pendingInput) {
      addBoardPlayerNames(pendingInput);
      $("board-add-player-input").value = "";
    }
    const errEl = $("board-lobby-error");
    errEl.classList.add("hidden");
    if (app.boardDraftPlayers.length === 0) {
      errEl.textContent = "Please add at least one student or team name first.";
      errEl.classList.remove("hidden");
      return;
    }
    const players = [...app.boardDraftPlayers];
    const timerDuration = Math.max(15, Math.min(300, Number($("board-setup-timer").value) || 60));
    const classDurationMin = Math.max(10, Math.min(180, Number($("board-setup-class-min").value) || 45));
    try {
      app.boardDraftDirty = false;
      await runBoardAction("setup", {
        players,
        mode: app.boardMode,
        turnOrder: app.boardTurnOrder,
        totalRounds: app.boardTotalRounds,
        classDurationMin,
        timerDuration,
      });
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove("hidden");
    }
  });

  // Board Active Controls
  $("btn-board-edit-players").addEventListener("click", () => {
    app.boardDraftDirty = false;
    runBoardAction("back-to-lobby");
  });
  $("btn-board-podium").addEventListener("click", () => runBoardAction("podium"));
  $("btn-board-play-again").addEventListener("click", () => {
    app.boardDraftDirty = false;
    runBoardAction("back-to-lobby");
  });

  $("board-speaker-select").addEventListener("change", (e) => {
    const idx = Number(e.target.value);
    if (Number.isInteger(idx)) runBoardAction("change-speaker", { currentPlayerIndex: idx });
  });

  $("board-dice").addEventListener("click", () => {
    unlockAudio();
    if (app.state?.phase !== "speaking" && app.state?.phase !== "scoring") {
      runBoardAction("roll");
    }
  });
  $("btn-board-roll").addEventListener("click", () => {
    unlockAudio();
    runBoardAction("roll");
  });
  $("btn-board-reroll-topic").addEventListener("click", () => runBoardAction("roll", { keepWord: true }));
  $("btn-board-reroll-word").addEventListener("click", () => runBoardAction("roll", { keepTopic: true }));

  $("btn-board-start-timer").addEventListener("click", () => {
    unlockAudio();
    app.timeUpFiredForEndsAt = null;
    runBoardAction("start-timer");
  });
  $("btn-board-stop-timer").addEventListener("click", () => runBoardAction("stop-timer"));
  $("btn-board-reveal-word").addEventListener("click", () => runBoardAction("reveal-word"));

  $("btn-board-said-yes").addEventListener("click", () => {
    app.boardSaidWord = true;
    syncBoardDecisionUI();
  });
  $("btn-board-said-no").addEventListener("click", () => {
    app.boardSaidWord = false;
    syncBoardDecisionUI();
  });

  $("btn-board-guess-all").addEventListener("click", () => {
    document.querySelectorAll(".board-guesser-chk").forEach((c) => {
      c.checked = true;
    });
  });
  $("btn-board-guess-none").addEventListener("click", () => {
    document.querySelectorAll(".board-guesser-chk").forEach((c) => {
      c.checked = false;
    });
  });

  $("btn-board-save-scores").addEventListener("click", () => {
    const saidWord = Boolean(app.boardSaidWord);
    const guesserIndices = saidWord
      ? getSelectedValues(".board-guesser-chk").map(Number)
      : [];
    app.lastBoardScoringKey = "";
    runBoardAction("submit-scores", { saidWord, guesserIndices });
  });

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
    await applyTeacherPatch({ phase: "podium", timerEndsAt: null });
  });

  // Tabs
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTeacherTab(btn.dataset.tab));
  });
  $("btn-go-setup").addEventListener("click", () => switchTeacherTab("setup"));

  // Teacher Setup controls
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
    updateTeacherScheduleEstimate();
  });

  document.querySelectorAll(".setup-order-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      app.setupTurnOrder = btn.dataset.order;
      document.querySelectorAll(".setup-order-btn").forEach((b) => {
        b.classList.toggle("active", b === btn);
      });
    });
  });

  $("setup-players-input").addEventListener("input", updateTeacherScheduleEstimate);
  $("setup-total-rounds").addEventListener("input", updateTeacherScheduleEstimate);
  $("setup-class-min").addEventListener("input", updateTeacherScheduleEstimate);
  $("setup-timer-input").addEventListener("input", updateTeacherScheduleEstimate);

  document.querySelectorAll(".time-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      const sec = Number(pill.dataset.sec);
      $("setup-timer-input").value = sec;
      document.querySelectorAll(".time-pill").forEach((p) => {
        p.classList.toggle("active", p === pill);
      });
      updateTeacherScheduleEstimate();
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
    const players = rawNames.map((name) => ({
      name,
      score: existingScores.get(name) || 0,
    }));

    const timerDuration = Math.max(15, Math.min(300, Number($("setup-timer-input").value) || 60));
    const totalRounds = Math.max(0, Math.min(20, Math.floor(Number($("setup-total-rounds").value ?? 2))));
    const classDurationMin = Math.max(10, Math.min(180, Math.floor(Number($("setup-class-min").value) || 45)));
    const turnQueue = buildTurnQueue(players.length, app.setupTurnOrder);

    const nextPhase = app.state?.phase === "lobby" || app.state?.phase === "podium"
      ? "ready"
      : app.state?.phase || "ready";

    await applyTeacherPatch({
      mode: app.setupMode,
      players,
      turnOrder: app.setupTurnOrder,
      turnQueue,
      turnPosition: 0,
      currentRound: 1,
      totalRounds,
      classDurationMin,
      classEndsAt: Date.now() + app.clockOffset + classDurationMin * 60 * 1000,
      currentPlayerIndex: turnQueue[0] ?? 0,
      timerDuration,
      vocabLevels,
      topicPools,
      phase: nextPhase,
    });
    switchTeacherTab("controls");
  });

  // Teacher Controls tab actions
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

  $("btn-toggle-word-said").addEventListener("click", async () => {
    app.teacherMarkedSaid = !app.teacherMarkedSaid;
    if (app.teacherMarkedSaid) playWordDetected();
    syncTeacherWordSaidUI();
    await applyTeacherPatch({ wordDetected: app.teacherMarkedSaid });
  });

  $("btn-decision-yes").addEventListener("click", async () => {
    app.teacherMarkedSaid = true;
    syncTeacherWordSaidUI();
    await applyTeacherPatch({ wordDetected: true });
  });

  $("btn-decision-no").addEventListener("click", async () => {
    app.teacherMarkedSaid = false;
    syncTeacherWordSaidUI();
    await applyTeacherPatch({ wordDetected: false });
  });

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
  initSnowCanvas("fx-canvas");
  bindEvents();
  syncMuteButtons();
  syncMusicButton();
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
