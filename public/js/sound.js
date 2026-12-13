let ctx = null;
let sfxMuted = false;
let musicEnabled = false;
let musicDucked = false;
let musicTimer = null;
let musicMasterGain = null;
let nextNoteTime = 0;
let currentSongIndex = 0;
let currentNoteIndex = 0;

// Frequency table (Hz)
const N = {
  R: 0,
  C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392.0, A4: 440.0, Bb4: 466.16, B4: 493.88,
  C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46, Fs5: 739.99, G5: 783.99, A5: 880.0, B5: 987.77, C6: 1046.5,
  C3: 130.81, F3: 174.61, G3: 196.0, A3: 220.0,
};

// Public-domain classic Christmas melodies [melodyFreq, bassFreq, beats]
const SONGS = [
  // Jingle Bells (chorus)
  {
    tempo: 132,
    notes: [
      [N.E5, N.C3, 1], [N.E5, N.R, 1], [N.E5, N.C3, 2],
      [N.E5, N.C3, 1], [N.E5, N.R, 1], [N.E5, N.C3, 2],
      [N.E5, N.C3, 1], [N.G5, N.R, 1], [N.C5, N.G3, 1.5], [N.D5, N.R, 0.5], [N.E5, N.C3, 4],
      [N.F5, N.F3, 1], [N.F5, N.R, 1], [N.F5, N.F3, 1.5], [N.F5, N.R, 0.5],
      [N.F5, N.C3, 1], [N.E5, N.R, 1], [N.E5, N.C3, 1], [N.E5, N.R, 0.5], [N.E5, N.R, 0.5],
      [N.E5, N.G3, 1], [N.D5, N.R, 1], [N.D5, N.G3, 1], [N.E5, N.R, 1], [N.D5, N.G3, 2], [N.G5, N.G3, 2],
    ],
  },
  // We Wish You a Merry Christmas
  {
    tempo: 126,
    notes: [
      [N.D5, N.G3, 1],
      [N.G5, N.G3, 1], [N.G5, N.R, 0.5], [N.A5, N.R, 0.5], [N.G5, N.R, 0.5], [N.Fs5, N.R, 0.5],
      [N.E5, N.C3, 1], [N.E5, N.R, 1], [N.E5, N.C3, 1],
      [N.A5, N.F3, 1], [N.A5, N.R, 0.5], [N.B5, N.R, 0.5], [N.A5, N.R, 0.5], [N.G5, N.R, 0.5],
      [N.Fs5, N.D4, 1], [N.D5, N.R, 1], [N.D5, N.D4, 1],
      [N.B5, N.G3, 1], [N.B5, N.R, 0.5], [N.C6, N.R, 0.5], [N.B5, N.R, 0.5], [N.A5, N.R, 0.5],
      [N.G5, N.E4, 1], [N.E5, N.R, 1], [N.D5, N.C3, 0.5], [N.D5, N.R, 0.5],
      [N.E5, N.A3, 1], [N.A5, N.R, 1], [N.Fs5, N.D4, 1], [N.G5, N.G3, 2],
    ],
  },
  // Deck the Halls
  {
    tempo: 128,
    notes: [
      [N.G5, N.C3, 1.5], [N.F5, N.R, 0.5], [N.E5, N.C3, 1], [N.D5, N.R, 1],
      [N.C5, N.F3, 1], [N.D5, N.R, 1], [N.E5, N.C3, 1], [N.C5, N.R, 1],
      [N.D5, N.G3, 0.5], [N.E5, N.R, 0.5], [N.F5, N.R, 0.5], [N.D5, N.R, 0.5],
      [N.E5, N.C3, 1.5], [N.D5, N.R, 0.5], [N.C5, N.G3, 1], [N.B4, N.R, 1], [N.C5, N.C3, 2],
    ],
  },
];

function ensureAudioContext() {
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

function getSfxContext() {
  if (sfxMuted) return null;
  return ensureAudioContext();
}

function playTone(freq, startOffset, duration, type = "sine", gainPeak = 0.12, targetNode = null) {
  const audio = targetNode ? ctx : getSfxContext();
  if (!audio || !freq) return;
  const now = audio.currentTime + startOffset;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.018);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(targetNode || audio.destination);
  osc.start(now);
  osc.stop(now + duration + 0.03);
}

function playSleighShimmer(startOffset = 0, duration = 0.22, gainPeak = 0.06) {
  const audio = getSfxContext();
  if (!audio) return;
  const bufferSize = Math.max(1, Math.floor(audio.sampleRate * duration));
  const buffer = audio.createBuffer(1, bufferSize, audio.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i++) {
    data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.45));
  }
  const src = audio.createBufferSource();
  src.buffer = buffer;

  const filter = audio.createBiquadFilter();
  filter.type = "highpass";
  filter.frequency.value = 4800;

  const gain = audio.createGain();
  const now = audio.currentTime + startOffset;
  gain.gain.setValueAtTime(gainPeak, now);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  src.connect(filter);
  filter.connect(gain);
  gain.connect(audio.destination);
  src.start(now);
}

// ==================== BACKGROUND MUSIC ====================
function scheduleMusicLoop() {
  if (!musicEnabled || !ctx || !musicMasterGain) return;
  const lookAhead = 0.25;

  while (nextNoteTime < ctx.currentTime + lookAhead) {
    const song = SONGS[currentSongIndex];
    const [mel, bass, beats] = song.notes[currentNoteIndex];
    const secPerBeat = 60 / song.tempo;
    const dur = beats * secPerBeat;
    const offset = Math.max(0, nextNoteTime - ctx.currentTime);

    if (mel) {
      playTone(mel, offset, dur * 0.92, "sine", 0.55, musicMasterGain);
      // Soft celesta octave overtone
      playTone(mel * 2, offset, dur * 0.45, "sine", 0.14, musicMasterGain);
    }
    if (bass) {
      playTone(bass, offset, dur * 1.4, "triangle", 0.32, musicMasterGain);
    }

    nextNoteTime += dur;
    currentNoteIndex += 1;
    if (currentNoteIndex >= song.notes.length) {
      currentNoteIndex = 0;
      currentSongIndex = (currentSongIndex + 1) % SONGS.length;
      nextNoteTime += 0.55; // Brief breathing pause between carols
    }
  }
}

export function setMusicEnabled(enabled) {
  musicEnabled = Boolean(enabled);
  if (!musicEnabled) {
    if (musicTimer) {
      clearInterval(musicTimer);
      musicTimer = null;
    }
    if (musicMasterGain && ctx) {
      musicMasterGain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.08);
    }
    return;
  }

  const audio = ensureAudioContext();
  if (!audio) return;
  if (!musicMasterGain) {
    musicMasterGain = audio.createGain();
    musicMasterGain.gain.value = musicDucked ? 0.015 : 0.045;
    musicMasterGain.connect(audio.destination);
  } else {
    musicMasterGain.gain.setTargetAtTime(musicDucked ? 0.015 : 0.045, audio.currentTime, 0.12);
  }
  nextNoteTime = audio.currentTime + 0.06;
  if (musicTimer) clearInterval(musicTimer);
  musicTimer = setInterval(scheduleMusicLoop, 100);
}

export function toggleMusic() {
  setMusicEnabled(!musicEnabled);
  return musicEnabled;
}

export function isMusicEnabled() {
  return musicEnabled;
}

export function setMusicDuck(ducked) {
  musicDucked = Boolean(ducked);
  if (musicMasterGain && ctx && musicEnabled) {
    musicMasterGain.gain.setTargetAtTime(musicDucked ? 0.015 : 0.045, ctx.currentTime, 0.25);
  }
}

// ==================== SFX ====================
export function setMuted(value) {
  sfxMuted = Boolean(value);
}

export function isMuted() {
  return sfxMuted;
}

export function unlockAudio() {
  ensureAudioContext();
}

export function playRouletteTick(stepRatio = 0) {
  if (sfxMuted) return;
  const freq = 580 + Math.min(1, Math.max(0, stepRatio)) * 520;
  playTone(freq, 0, 0.06, "triangle", 0.08);
}

export function playTopicLock() {
  if (sfxMuted) return;
  playSleighShimmer(0, 0.28, 0.07);
  [N.C5, N.E5, N.G5, N.B5, N.C6].forEach((f, i) => {
    playTone(f, i * 0.055, 0.34, "sine", 0.11);
  });
}

export function playDiceRoll() {
  if (sfxMuted) return;
  playSleighShimmer(0, 0.35, 0.08);
  const notes = [523.25, 659.25, 783.99, 1046.5, 880, 1174.66];
  notes.forEach((n, i) => playTone(n, i * 0.055, 0.15, "triangle", 0.09));
}

export function playRevealFanfare() {
  if (sfxMuted) return;
  playSleighShimmer(0.05, 0.4, 0.08);
  [N.G4, N.C5, N.E5, N.G5, N.C6].forEach((f, i) => {
    playTone(f, i * 0.06, 0.38, "triangle", 0.12);
  });
}

export function playTick(urgent = false) {
  if (sfxMuted) return;
  playTone(urgent ? 987.77 : 740, 0, 0.08, "sine", urgent ? 0.11 : 0.06);
}

export function playTimeUp() {
  if (sfxMuted) return;
  playSleighShimmer(0, 0.3, 0.06);
  playTone(783.99, 0, 0.28, "triangle", 0.15);
  playTone(523.25, 0.18, 0.35, "triangle", 0.15);
  playTone(1046.5, 0.36, 0.55, "sine", 0.14);
}

export function playWordDetected() {
  if (sfxMuted) return;
  playTone(880, 0, 0.12, "sine", 0.11);
  playTone(1318.51, 0.08, 0.24, "sine", 0.13);
}

export function playScore(outcomeType) {
  if (sfxMuted) return;
  if (outcomeType === "missed") {
    playTone(392, 0, 0.18, "triangle", 0.11);
    playTone(329.63, 0.16, 0.3, "triangle", 0.11);
    return;
  }
  if (outcomeType === "perfect" || outcomeType === "hidden") {
    playSleighShimmer(0, 0.45, 0.07);
    const motif = [
      [659.25, 0, 0.12],
      [659.25, 0.14, 0.12],
      [659.25, 0.28, 0.22],
      [783.99, 0.5, 0.14],
      [523.25, 0.65, 0.14],
      [587.33, 0.8, 0.14],
      [659.25, 0.96, 0.38],
    ];
    motif.forEach(([f, t, d]) => playTone(f, t, d, "triangle", 0.12));
    return;
  }
  playTone(523.25, 0, 0.12, "triangle", 0.1);
  playTone(659.25, 0.1, 0.12, "triangle", 0.1);
  playTone(783.99, 0.2, 0.25, "triangle", 0.12);
}

export function playPodiumFanfare() {
  if (sfxMuted) return;
  playSleighShimmer(0, 0.6, 0.08);
  const notes = [
    [N.D5, 0, 0.18],
    [N.G5, 0.18, 0.18],
    [N.G5, 0.36, 0.1],
    [N.A5, 0.46, 0.1],
    [N.G5, 0.56, 0.1],
    [N.Fs5, 0.66, 0.1],
    [N.E5, 0.76, 0.24],
    [N.G5, 1.0, 0.45],
  ];
  notes.forEach(([f, t, d]) => playTone(f, t, d, "triangle", 0.13));
}
