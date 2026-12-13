let canvasEl = null;
let ctx = null;
let animId = null;
let width = 0;
let height = 0;

const snowflakes = [];
const particles = [];

const BURST_COLORS = ["#ffd740", "#ff5252", "#4ade80", "#fffaf0", "#f59e0b", "#60a5fa"];

function createSnowflake(randomY = false) {
  return {
    x: Math.random() * (width || 1280),
    y: randomY ? Math.random() * (height || 720) : -10,
    r: 1.4 + Math.random() * 3.2,
    vy: 0.45 + Math.random() * 1.15,
    vx: -0.35 + Math.random() * 0.7,
    phase: Math.random() * Math.PI * 2,
    alpha: 0.25 + Math.random() * 0.45,
    gold: Math.random() < 0.12,
  };
}

function resizeCanvas() {
  if (!canvasEl) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  width = window.innerWidth;
  height = window.innerHeight;
  canvasEl.width = Math.floor(width * dpr);
  canvasEl.height = Math.floor(height * dpr);
  if (ctx) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
}

function renderFrame() {
  if (!ctx) return;
  ctx.clearRect(0, 0, width, height);

  // Soft snowflakes + subtle golden sparkles
  for (let i = 0; i < snowflakes.length; i++) {
    const f = snowflakes[i];
    f.phase += 0.018;
    f.y += f.vy;
    f.x += f.vx + Math.sin(f.phase) * 0.35;

    if (f.y > height + 12) {
      snowflakes[i] = createSnowflake(false);
      continue;
    }
    if (f.x < -12) f.x = width + 10;
    if (f.x > width + 12) f.x = -10;

    ctx.beginPath();
    ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
    if (f.gold) {
      const twinkle = 0.5 + 0.5 * Math.sin(f.phase * 2.5);
      ctx.fillStyle = `rgba(255, 224, 130, ${(f.alpha * twinkle).toFixed(2)})`;
    } else {
      ctx.fillStyle = `rgba(255, 255, 255, ${f.alpha.toFixed(2)})`;
    }
    ctx.fill();
  }

  // Celebration confetti / stars
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx;
    p.y += p.vy;
    p.vy += p.gravity;
    p.vx *= 0.985;
    p.rot += p.vrot;
    p.life -= p.decay;

    if (p.life <= 0) {
      particles.splice(i, 1);
      continue;
    }

    ctx.save();
    ctx.globalAlpha = Math.max(0, p.life);
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.fillStyle = p.color;
    if (p.shape === "rect") {
      ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size * 0.55);
    } else {
      ctx.beginPath();
      ctx.arc(0, 0, p.size * 0.45, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  animId = window.requestAnimationFrame(renderFrame);
}

export function initSnowCanvas(canvasId = "fx-canvas") {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  canvasEl = document.getElementById(canvasId);
  if (!canvasEl) return;
  ctx = canvasEl.getContext("2d");
  resizeCanvas();

  snowflakes.length = 0;
  for (let i = 0; i < 60; i++) {
    snowflakes.push(createSnowflake(true));
  }

  window.addEventListener("resize", resizeCanvas);
  if (animId) window.cancelAnimationFrame(animId);
  animId = window.requestAnimationFrame(renderFrame);
}

export function triggerBurst({ count = 60, originX = 0.5, originY = 0.45 } = {}) {
  if (!ctx || !width || !height) return;
  const cx = width * originX;
  const cy = height * originY;
  for (let i = 0; i < count; i++) {
    const angle = -Math.PI + Math.random() * Math.PI * 2;
    const speed = 2.8 + Math.random() * 7.5;
    particles.push({
      x: cx + (Math.random() - 0.5) * 40,
      y: cy + (Math.random() - 0.5) * 20,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 2.6,
      gravity: 0.16 + Math.random() * 0.08,
      size: 6 + Math.random() * 7,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.25,
      color: BURST_COLORS[i % BURST_COLORS.length],
      shape: i % 3 === 0 ? "circle" : "rect",
      life: 1,
      decay: 0.011 + Math.random() * 0.01,
    });
  }
}
