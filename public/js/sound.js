let ctx = null;
let muted = false;

function getAudioContext() {
  if (muted) return null;
  if (typeof window === "undefined") return null;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!ctx) {
    ctx = new AudioCtx();
  }
  if (ctx.state === "suspended") {
    ctx.resume().catch(() => {});
  }
  return ctx;
}

function playTone(freq, startOffset, duration, type = "sine", gainPeak = 0.12) {
  const audio = getAudioContext();
  if (!audio) return;
  const now = audio.currentTime + startOffset;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(audio.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

export function setMuted(value) {
  muted = Boolean(value);
}

export function isMuted() {
  return muted;
}

export function unlockAudio() {
  getAudioContext();
}

export function playDiceRoll() {
  if (muted) return;
  const notes = [523.25, 659.25, 783.99, 1046.5, 880, 1174.66];
  notes.forEach((n, i) => playTone(n, i * 0.06, 0.14, "triangle", 0.1));
}

export function playTick(urgent = false) {
  if (muted) return;
  playTone(urgent ? 987.77 : 740, 0, 0.08, "sine", urgent ? 0.1 : 0.06);
}

export function playTimeUp() {
  if (muted) return;
  playTone(783.99, 0, 0.25, "triangle", 0.15);
  playTone(523.25, 0.18, 0.35, "triangle", 0.15);
  playTone(1046.5, 0.36, 0.5, "sine", 0.14);
}

export function playWordDetected() {
  if (muted) return;
  playTone(880, 0, 0.12, "sine", 0.1);
  playTone(1318.51, 0.09, 0.22, "sine", 0.12);
}

export function playScore(outcomeType) {
  if (muted) return;
  if (outcomeType === "missed") {
    playTone(392, 0, 0.18, "triangle", 0.11);
    playTone(329.63, 0.16, 0.28, "triangle", 0.11);
    return;
  }
  if (outcomeType === "perfect" || outcomeType === "hidden") {
    // Festive Jingle Bells motif (E-E-E, E-E-E, E-G-C-D-E)
    const motif = [
      [659.25, 0, 0.12],
      [659.25, 0.14, 0.12],
      [659.25, 0.28, 0.22],
      [783.99, 0.5, 0.14],
      [523.25, 0.65, 0.14],
      [587.33, 0.8, 0.14],
      [659.25, 0.96, 0.35],
    ];
    motif.forEach(([f, t, d]) => playTone(f, t, d, "triangle", 0.12));
    return;
  }
  playTone(523.25, 0, 0.12, "triangle", 0.1);
  playTone(659.25, 0.1, 0.12, "triangle", 0.1);
  playTone(783.99, 0.2, 0.24, "triangle", 0.12);
}
