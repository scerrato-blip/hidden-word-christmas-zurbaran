/**
 * Web Speech API wrapper for live English speech recognition on mobile/desktop.
 * Handles Android Chrome auto-end restarts cleanly without duplicating committed text.
 */
export function createSpeechController() {
  const Recognition =
    typeof window !== "undefined"
      ? window.SpeechRecognition || window.webkitSpeechRecognition
      : null;

  let recognition = null;
  let active = false;
  let committedText = "";
  let currentLang = "en-GB";
  let restartTimer = null;
  let callbacks = {
    onTranscript: () => {},
    onStatus: () => {},
    onError: () => {},
  };

  function isSupported() {
    return Boolean(Recognition);
  }

  function joinParts(base, addition) {
    const a = base.trim();
    const b = addition.trim();
    if (!a) return b;
    if (!b) return a;
    return `${a} ${b}`;
  }

  function spawnRecognition() {
    if (!Recognition || !active) return;
    const rec = new Recognition();
    rec.lang = currentLang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    let runFinalText = "";

    rec.onstart = () => {
      callbacks.onStatus("listening");
    };

    rec.onresult = (event) => {
      let finals = "";
      let interim = "";
      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        const text = res[0]?.transcript || "";
        if (res.isFinal) {
          finals = joinParts(finals, text);
        } else {
          interim = joinParts(interim, text);
        }
      }
      runFinalText = finals;
      const fullText = joinParts(committedText, joinParts(finals, interim));
      callbacks.onTranscript(fullText);
    };

    rec.onerror = (event) => {
      const err = event?.error || "unknown";
      if (err === "not-allowed" || err === "service-not-allowed") {
        active = false;
        callbacks.onStatus("denied");
        callbacks.onError("Microphone permission denied. Please allow microphone access in your browser.");
        return;
      }
      if (err === "no-speech" || err === "aborted") {
        return;
      }
      callbacks.onError(`Speech recognition warning: ${err}`);
    };

    rec.onend = () => {
      if (runFinalText) {
        committedText = joinParts(committedText, runFinalText);
        runFinalText = "";
      }
      if (active) {
        clearTimeout(restartTimer);
        restartTimer = setTimeout(() => {
          if (active) spawnRecognition();
        }, 200);
      } else {
        callbacks.onStatus("stopped");
      }
    };

    recognition = rec;
    try {
      rec.start();
    } catch (err) {
      callbacks.onError(`Could not start microphone: ${err?.message || err}`);
      active = false;
      callbacks.onStatus("error");
    }
  }

  function start({ lang = "en-GB", initialTranscript = "", onTranscript, onStatus, onError } = {}) {
    stop();
    callbacks = {
      onTranscript: onTranscript || (() => {}),
      onStatus: onStatus || (() => {}),
      onError: onError || (() => {}),
    };
    if (!Recognition) {
      callbacks.onStatus("unsupported");
      callbacks.onError("Live speech recognition is not supported on this browser. You can verify manually.");
      return false;
    }
    currentLang = lang;
    committedText = initialTranscript || "";
    active = true;
    // Call start() synchronously inside click handler for iOS Safari compatibility
    spawnRecognition();
    return true;
  }

  function stop() {
    active = false;
    clearTimeout(restartTimer);
    if (recognition) {
      const rec = recognition;
      recognition = null;
      try {
        rec.stop();
      } catch {
        // Ignore already stopped
      }
    }
  }

  function getTranscript() {
    return committedText;
  }

  return {
    isSupported,
    start,
    stop,
    getTranscript,
  };
}
