/**
 * GeoDetector — Crisp Monochrome Wireframe Globe Logo Homepage
 *  - Pure black space with multi-depth twinkling stars & diagonal shooting comets
 *  - 3D rotating black wireframe Earth matching the official logo:
 *      * Crisp white outer rim halo
 *      * Real Natural Earth 110m country border & coastline outlines (./world-borders.json)
 *      * Clean latitude/longitude graticule arcs
 *      * Continuous left-to-right orbital rotation only (no drag)
 *  - Click on the Earth OR on "explore the planet like never before":
 *      1) Thanos-snap dust disintegration of title & CTA
 *      2) Zero-jump frame-locked SHATTER explosion: country border pieces,
 *         latitude arcs, longitude arcs, and rim shards blast straight radially
 *         from the globe center toward the nearest viewport edge/corner
 *      3) ~1.0s hyperspace star-streak zoom-in + Interstellar organ warp swell
 *      4) Smooth iris reveal of live MapLibre 3D dashboard + side wings opening
 */

const canvas = document.getElementById("space-canvas");
const ctx = canvas.getContext("2d", { alpha: true });
const heroStage = document.getElementById("hero-stage");
const heroTitleEl = document.getElementById("hero-title");
const exploreBtn = document.getElementById("explore-btn");
const exploreTextEl = document.getElementById("explore-text");
const telemetryEl = document.getElementById("hud-telemetry");
const hudModeEl = document.getElementById("hud-mode");
const warpFlashEl = document.getElementById("warp-flash");
const dashboardFrame = document.getElementById("dashboard-frame");
const audioToggleBtn = document.getElementById("audio-toggle");
const audioLabelEl = document.getElementById("audio-label");
const teamBoxEl = document.getElementById("team-box");
const teamModalEl = document.getElementById("team-modal");
const teamBackdropEl = document.getElementById("team-backdrop");
const teamCloseEl = document.getElementById("team-close");

let teamOpen = false;

function setTeamModalOpen(open) {
  if (!teamBoxEl || !teamModalEl || !teamBackdropEl) return;
  if (open && transitionState !== "idle") return;
  teamOpen = open;
  if (open) {
    // Compute exact vector from viewport center to the TEAM button so the squircle
    // expands directly out of the bottom-right rectangular box!
    const rect = teamBoxEl.getBoundingClientRect();
    const dx = rect.left + rect.width * 0.5 - window.innerWidth * 0.5;
    const dy = rect.top + rect.height * 0.5 - window.innerHeight * 0.5;
    teamModalEl.style.setProperty("--origin-dx", `${Math.round(dx)}px`);
    teamModalEl.style.setProperty("--origin-dy", `${Math.round(dy)}px`);
    // Force layout flush so the transition animates from the box origin cleanly
    void teamModalEl.offsetWidth;
  }
  teamModalEl.classList.toggle("open", open);
  teamBackdropEl.classList.toggle("open", open);
  teamBoxEl.classList.toggle("is-hidden", open);
  teamBoxEl.setAttribute("aria-expanded", String(open));
  teamModalEl.setAttribute("aria-hidden", String(!open));
  teamBackdropEl.setAttribute("aria-hidden", String(!open));
}

if (teamBoxEl) {
  teamBoxEl.addEventListener("click", (e) => {
    e.stopPropagation();
    setTeamModalOpen(true);
  });
}
if (teamCloseEl) {
  teamCloseEl.addEventListener("click", (e) => {
    e.stopPropagation();
    setTeamModalOpen(false);
  });
}
if (teamBackdropEl) {
  teamBackdropEl.addEventListener("click", (e) => {
    e.stopPropagation();
    setTeamModalOpen(false);
  });
}
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && teamOpen) {
    setTeamModalOpen(false);
  }
});

const isEmbedded =
  new URLSearchParams(window.location.search).get("embedded") === "1" &&
  window.parent &&
  window.parent !== window;

if (isEmbedded) {
  document.body.classList.add("embedded");
  if (dashboardFrame) dashboardFrame.remove();
}

// ---------------------------------------------------------------------------
// 0. Interstellar-Inspired Ambient Space Music Engine (Pure Web Audio API)
// ---------------------------------------------------------------------------
const spaceAudio = {
  ctx: null,
  masterGain: null,
  filter: null,
  chordTimer: null,
  arpTimer: null,
  started: false,
  muted: false,
  chordIdx: 0,
  arpIdx: 0,
};

const INTERSTELLAR_CHORDS = [
  { bass: 55.0, pad: [110.0, 164.81, 220.0, 261.63], arp: [440.0, 523.25, 659.25, 880.0, 659.25, 523.25] }, // Am
  { bass: 43.65, pad: [87.31, 130.81, 174.61, 220.0], arp: [349.23, 440.0, 523.25, 698.46, 523.25, 440.0] }, // F
  { bass: 65.41, pad: [130.81, 196.0, 261.63, 329.63], arp: [523.25, 659.25, 783.99, 1046.5, 783.99, 659.25] }, // C
  { bass: 49.0, pad: [98.0, 146.83, 196.0, 246.94], arp: [392.0, 493.88, 587.33, 783.99, 587.33, 493.88] }, // G
];

function createSpaceReverb(ac, seconds = 3.8, decay = 2.6) {
  const rate = ac.sampleRate;
  const len = Math.floor(rate * seconds);
  const impulse = ac.createBuffer(2, len, rate);
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
  }
  const conv = ac.createConvolver();
  conv.buffer = impulse;
  return conv;
}

function playOrganChord(chord) {
  const ac = spaceAudio.ctx;
  if (!ac || !spaceAudio.filter) return;
  const now = ac.currentTime;
  const dur = 6.2;

  const sub = ac.createOscillator();
  const subGain = ac.createGain();
  sub.type = "sine";
  sub.frequency.setValueAtTime(chord.bass, now);
  subGain.gain.setValueAtTime(0.0001, now);
  subGain.gain.exponentialRampToValueAtTime(0.16, now + 1.6);
  subGain.gain.exponentialRampToValueAtTime(0.11, now + dur - 1.2);
  subGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
  sub.connect(subGain).connect(spaceAudio.filter);
  sub.start(now);
  sub.stop(now + dur + 0.1);

  chord.pad.forEach((freq, idx) => {
    [-5, 5].forEach((detuneCents) => {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = idx === 0 ? "sawtooth" : "triangle";
      osc.frequency.setValueAtTime(freq, now);
      osc.detune.setValueAtTime(detuneCents, now);
      const peak = idx === 0 ? 0.024 : 0.032;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(peak, now + 1.8);
      gain.gain.exponentialRampToValueAtTime(peak * 0.72, now + dur - 1.4);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(gain).connect(spaceAudio.filter);
      osc.start(now);
      osc.stop(now + dur + 0.15);
    });
  });
}

function playArpNote() {
  const ac = spaceAudio.ctx;
  if (!ac || !spaceAudio.filter) return;
  const chord = INTERSTELLAR_CHORDS[spaceAudio.chordIdx % INTERSTELLAR_CHORDS.length];
  const freq = chord.arp[spaceAudio.arpIdx % chord.arp.length];
  spaceAudio.arpIdx++;

  const now = ac.currentTime;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.042, now + 0.06);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 2.4);
  osc.connect(gain).connect(spaceAudio.filter);
  osc.start(now);
  osc.stop(now + 2.5);
}

function updateAudioButtonUI() {
  if (!audioToggleBtn) return;
  audioToggleBtn.classList.toggle("muted", spaceAudio.muted);
  audioToggleBtn.setAttribute("aria-pressed", String(spaceAudio.muted));
  if (audioLabelEl) {
    audioLabelEl.textContent = spaceAudio.muted ? "MUTED" : "SOUND";
  }
}

function initSpaceAudio() {
  if (spaceAudio.started) {
    if (spaceAudio.ctx && spaceAudio.ctx.state === "suspended" && !spaceAudio.muted) {
      spaceAudio.ctx.resume().catch(() => {});
    }
    return;
  }
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return;

  const ac = new AudioCtx();
  const filter = ac.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(620, ac.currentTime);
  filter.Q.setValueAtTime(1.1, ac.currentTime);

  const reverb = createSpaceReverb(ac, 4.0, 2.5);
  const dryGain = ac.createGain();
  const wetGain = ac.createGain();
  dryGain.gain.value = 0.5;
  wetGain.gain.value = 0.62;

  const master = ac.createGain();
  master.gain.setValueAtTime(spaceAudio.muted ? 0.0001 : 0.42, ac.currentTime);

  filter.connect(dryGain).connect(master);
  filter.connect(reverb).connect(wetGain).connect(master);
  master.connect(ac.destination);

  spaceAudio.ctx = ac;
  spaceAudio.filter = filter;
  spaceAudio.masterGain = master;
  spaceAudio.started = true;

  const nextChord = () => {
    const chord = INTERSTELLAR_CHORDS[spaceAudio.chordIdx % INTERSTELLAR_CHORDS.length];
    playOrganChord(chord);
    spaceAudio.chordIdx = (spaceAudio.chordIdx + 1) % INTERSTELLAR_CHORDS.length;
  };
  nextChord();
  spaceAudio.chordTimer = setInterval(nextChord, 5400);
  spaceAudio.arpTimer = setInterval(playArpNote, 675);

  if (ac.state === "suspended" && !spaceAudio.muted) {
    ac.resume().catch(() => {});
  }
  updateAudioButtonUI();
}

function triggerWarpAudioSwell() {
  if (spaceAudio.muted || !spaceAudio.ctx || !spaceAudio.filter || !spaceAudio.masterGain) return;
  const ac = spaceAudio.ctx;
  const now = ac.currentTime;
  spaceAudio.filter.frequency.cancelScheduledValues(now);
  spaceAudio.filter.frequency.setValueAtTime(spaceAudio.filter.frequency.value, now);
  spaceAudio.filter.frequency.exponentialRampToValueAtTime(4200, now + 0.95);
  spaceAudio.filter.frequency.exponentialRampToValueAtTime(340, now + 2.2);

  spaceAudio.masterGain.gain.cancelScheduledValues(now);
  spaceAudio.masterGain.gain.setValueAtTime(spaceAudio.masterGain.gain.value, now);
  spaceAudio.masterGain.gain.exponentialRampToValueAtTime(0.68, now + 0.85);
  spaceAudio.masterGain.gain.exponentialRampToValueAtTime(0.0001, now + 2.4);

  const riser = ac.createOscillator();
  const rGain = ac.createGain();
  riser.type = "sine";
  riser.frequency.setValueAtTime(42, now);
  riser.frequency.exponentialRampToValueAtTime(160, now + 0.98);
  rGain.gain.setValueAtTime(0.0001, now);
  rGain.gain.exponentialRampToValueAtTime(0.24, now + 0.8);
  rGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.55);
  riser.connect(rGain).connect(spaceAudio.masterGain);
  riser.start(now);
  riser.stop(now + 1.65);

  setTimeout(() => {
    clearInterval(spaceAudio.chordTimer);
    clearInterval(spaceAudio.arpTimer);
  }, 2400);
}

function toggleMute(e) {
  if (e) e.stopPropagation();
  if (!spaceAudio.started) {
    spaceAudio.muted = false;
    initSpaceAudio();
    return;
  }
  spaceAudio.muted = !spaceAudio.muted;
  if (spaceAudio.ctx && spaceAudio.masterGain) {
    const now = spaceAudio.ctx.currentTime;
    if (!spaceAudio.muted && spaceAudio.ctx.state === "suspended") {
      spaceAudio.ctx.resume().catch(() => {});
    }
    spaceAudio.masterGain.gain.cancelScheduledValues(now);
    spaceAudio.masterGain.gain.setTargetAtTime(spaceAudio.muted ? 0.0001 : 0.42, now, 0.14);
  }
  updateAudioButtonUI();
}

if (audioToggleBtn) {
  audioToggleBtn.addEventListener("click", toggleMute);
}

initSpaceAudio();
const unlockAudioOnce = (e) => {
  if (e.target.closest && e.target.closest("#audio-toggle")) return;
  if (!spaceAudio.muted) initSpaceAudio();
  window.removeEventListener("pointerdown", unlockAudioOnce);
  window.removeEventListener("keydown", unlockAudioOnce);
};
window.addEventListener("pointerdown", unlockAudioOnce, { passive: true });
window.addEventListener("keydown", unlockAudioOnce, { passive: true });

// ---------------------------------------------------------------------------
// 1. Unit-Sphere Geometry: Real Country Borders + Lat/Lon Graticule Pieces
// ---------------------------------------------------------------------------
function lonLatToUnitVec(lonDeg, latDeg) {
  const lat = (latDeg * Math.PI) / 180;
  const lon = (lonDeg * Math.PI) / 180;
  const cosLat = Math.cos(lat);
  // Right-handed screen coords (+x Right/East, +y Down/South, +z Toward viewer):
  // lon=0 sits straight in front (+z), East (+lon) is to the Right (+x), North (+lat) is Up (-y).
  return {
    bx: cosLat * Math.sin(lon),
    by: -Math.sin(lat),
    bz: cosLat * Math.cos(lon),
  };
}

// Each item in `borderPolylines` and `graticulePolylines` is an array of unit vectors
// so both smooth idle rendering AND shattering into crisp individual pieces work natively!
const borderPolylines = [];
const graticulePolylines = [];

// Build crisp latitude parallels & longitude meridians matching the uploaded logo
function buildGraticule() {
  graticulePolylines.length = 0;

  // Latitude parallels: -60, -30, 0 (equator), +30, +60
  const lats = [-60, -30, 0, 30, 60];
  for (const lat of lats) {
    const isEquator = lat === 0;
    const stepLon = 4;
    const chunkSize = 5; // breaks into ~20-deg arc shards on shatter!
    for (let startLon = -180; startLon < 180; startLon += stepLon * chunkSize) {
      const pts = [];
      for (let k = 0; k <= chunkSize; k++) {
        pts.push(lonLatToUnitVec(Math.min(180, startLon + k * stepLon), lat));
      }
      graticulePolylines.push({
        kind: "lat",
        isMajor: isEquator,
        pts,
      });
    }
  }

  // Longitude meridians every 30 degrees (-180..+150)
  for (let lon = -180; lon < 180; lon += 30) {
    const stepLat = 4;
    const chunkSize = 5;
    for (let startLat = -84; startLat < 84; startLat += stepLat * chunkSize) {
      const pts = [];
      for (let k = 0; k <= chunkSize; k++) {
        pts.push(lonLatToUnitVec(lon, Math.min(84, startLat + k * stepLat)));
      }
      graticulePolylines.push({
        kind: "lon",
        isMajor: lon === 0,
        pts,
      });
    }
  }
}
buildGraticule();

// Fallback minimal continent outlines (used only before/if world-borders.json fails)
const FALLBACK_RINGS = [
  [[-168, 66], [-140, 70], [-110, 69], [-82, 66], [-65, 60], [-55, 52], [-70, 42], [-81, 25], [-97, 26], [-88, 21], [-79, 8], [-92, 15], [-105, 20], [-117, 32], [-125, 49], [-152, 60], [-168, 66]],
  [[-78, 9], [-61, 10], [-35, -6], [-41, -23], [-58, -38], [-69, -55], [-73, -40], [-75, -14], [-78, 9]],
  [[-17, 15], [-6, 36], [12, 33], [33, 31], [43, 12], [51, 11], [40, -10], [28, -33], [18, -34], [11, -6], [0, 5], [-17, 15]],
  [[-9, 37], [2, 51], [12, 66], [32, 69], [38, 45], [23, 37], [12, 44], [-5, 36], [-9, 37]],
  [[28, 41], [60, 68], [125, 73], [176, 66], [142, 54], [121, 31], [103, 1], [87, 22], [77, 8], [68, 23], [59, 22], [44, 13], [34, 34], [28, 41]],
  [[114, -22], [136, -12], [153, -27], [141, -38], [115, -34], [114, -22]],
  [[-52, 60], [-20, 76], [-50, 82], [-68, 77], [-52, 60]],
];

function ingestBorderRings(rings) {
  borderPolylines.length = 0;
  // Split long country/continent rings into crisp border shards (4-7 pts each)
  // so clicking the Earth visibly shatters it into real country-border pieces!
  for (const ring of rings) {
    if (!Array.isArray(ring) || ring.length < 2) continue;
    const chunkLen = 5;
    for (let i = 0; i < ring.length - 1; i += chunkLen) {
      const slice = ring.slice(i, Math.min(ring.length, i + chunkLen + 1));
      if (slice.length < 2) continue;
      // Avoid anti-meridian jump lines across +/-180 deg longitude
      let badJump = false;
      for (let k = 1; k < slice.length; k++) {
        if (Math.abs(slice[k][0] - slice[k - 1][0]) > 140) {
          badJump = true;
          break;
        }
      }
      if (badJump) continue;
      borderPolylines.push({
        kind: "border",
        pts: slice.map(([lon, lat]) => lonLatToUnitVec(lon, lat)),
      });
    }
  }
}

ingestBorderRings(FALLBACK_RINGS);

fetch("./world-borders.json")
  .then((res) => (res.ok ? res.json() : Promise.reject(new Error("Missing borders"))))
  .then((data) => {
    if (data && Array.isArray(data.rings) && data.rings.length > 0) {
      ingestBorderRings(data.rings);
    }
  })
  .catch(() => {
    // Keep embedded fallback rings cleanly
  });

// ---------------------------------------------------------------------------
// 2. Multi-Depth Starfield + Shooting Comets
// ---------------------------------------------------------------------------
const IS_LOW_POWER_HOME = (() => {
  try {
    const saved = localStorage.getItem("geodetector_perf_mode");
    if (saved === "lite") return true;
    if (saved === "full" || saved === "balanced") return false;
    const cores = Number(navigator.hardwareConcurrency || 0);
    const mem = Number(navigator.deviceMemory || 0);
    const saveData = Boolean(navigator.connection && navigator.connection.saveData);
    return Boolean(
      saveData ||
        (cores > 0 && cores <= 2) ||
        (mem > 0 && mem <= 2) ||
        (cores > 0 && cores <= 4 && mem > 0 && mem <= 4)
    );
  } catch {
    return false;
  }
})();
const stars = [];
const STAR_COUNT = IS_LOW_POWER_HOME ? 160 : 420;
function initStars() {
  stars.length = 0;
  for (let i = 0; i < STAR_COUNT; i++) {
    const angle = Math.random() * Math.PI * 2;
    const radius = Math.pow(Math.random(), 0.65) * 1.15;
    stars.push({
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
      z: Math.random() * 1.5 + 0.1,
      size: 0.5 + Math.random() * 1.65,
      twinkle: Math.random() * Math.PI * 2,
      twinkleSpeed: 0.01 + Math.random() * 0.025,
      alpha: 0.35 + Math.random() * 0.65,
      depth: Math.random(),
    });
  }
}
initStars();

const comets = [];
function spawnComet(force = false) {
  if (!force && comets.length >= 3) return;
  const fromTop = Math.random() < 0.6;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const startX = fromTop ? Math.random() * w * 0.9 : w + 40;
  const startY = fromTop ? -40 : Math.random() * h * 0.45;
  const angle = Math.PI * (0.72 + Math.random() * 0.12);
  const speed = 7 + Math.random() * 6.5;
  comets.push({
    x: startX,
    y: startY,
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    length: 90 + Math.random() * 130,
    life: 1.0,
    decay: 0.008 + Math.random() * 0.007,
    width: 1.1 + Math.random() * 1.2,
  });
}
spawnComet(true);
setTimeout(() => spawnComet(true), 900);

// ---------------------------------------------------------------------------
// 3. Thanos-Snap Text Dust Particles (pixel-sampled from real title & CTA)
// ---------------------------------------------------------------------------
const dustParticles = [];

function captureElementToDust(el, countLimit = 520, upwardBias = -0.35) {
  if (!el) return;
  const rect = el.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return;
  const text = (el.textContent || "").trim();
  if (!text) return;

  const computed = getComputedStyle(el);
  const off = document.createElement("canvas");
  const pad = 12;
  off.width = Math.ceil(rect.width + pad * 2);
  off.height = Math.ceil(rect.height + pad * 2);
  const octx = off.getContext("2d", { willReadFrequently: true });

  octx.font = `${computed.fontWeight} ${computed.fontSize} ${computed.fontFamily}`;
  octx.textAlign = "center";
  octx.textBaseline = "middle";
  octx.fillStyle = "#ffffff";
  const upperText = computed.textTransform === "uppercase" ? text.toUpperCase() : text;
  octx.fillText(upperText, off.width / 2, off.height / 2);

  const img = octx.getImageData(0, 0, off.width, off.height).data;
  const step = Math.max(2, Math.floor(Math.sqrt((off.width * off.height) / (countLimit * 3.8))));
  const candidates = [];
  for (let y = 0; y < off.height; y += step) {
    for (let x = 0; x < off.width; x += step) {
      const a = img[(y * off.width + x) * 4 + 3];
      if (a > 70) {
        candidates.push({
          x: rect.left - pad + x,
          y: rect.top - pad + y,
          normX: x / Math.max(1, off.width),
        });
      }
    }
  }

  const stride = Math.max(1, candidates.length / countLimit);
  for (let i = 0; i < candidates.length; i += stride) {
    const pt = candidates[Math.floor(i)];
    const delay = pt.normX * 0.28 + Math.random() * 0.14;
    dustParticles.push({
      x: pt.x,
      y: pt.y,
      vx: 1.4 + Math.random() * 4.2,
      vy: upwardBias - Math.random() * 2.4,
      size: 1.1 + Math.random() * 2.1,
      alpha: 0.72 + Math.random() * 0.28,
      shade: 165 + Math.floor(Math.random() * 90),
      delay,
      age: 0,
      life: 0.7 + Math.random() * 0.55,
      wobble: Math.random() * Math.PI * 2,
    });
  }
}

// ---------------------------------------------------------------------------
// 4. Viewport Sizing & Continuous Left-to-Right Rotation State
// ---------------------------------------------------------------------------
let W = 0;
let H = 0;
let DPR = 1;

// Cached CanvasGradients (declared BEFORE initial resize() call to avoid TDZ ReferenceError)
let cachedGradRadius = -1;
let cachedHaloGrad = null;
let cachedCoreGrad = null;

function resize() {
  DPR = IS_LOW_POWER_HOME ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = Math.floor(W * DPR);
  canvas.height = Math.floor(H * DPR);
  canvas.style.width = `${W}px`;
  canvas.style.height = `${H}px`;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  cachedGradRadius = -1;
}
window.addEventListener("resize", resize);
resize();

let rotY = 0.42; // opens showing Atlantic (Americas left, Europe/Africa right) like the logo
const FIXED_ROT_X = -0.22; // tilts North Pole slightly toward the viewer
const SPIN_SPEED = 0.0026; // positive rotY spins Earth West -> East (left -> right on screen)
let zoomScale = 1.0;
let targetZoom = 1.0;

function ensureGlobeGradients(cx, cy, r) {
  if (Math.abs(r - cachedGradRadius) < 0.8 && cachedHaloGrad && cachedCoreGrad) return;
  cachedGradRadius = r;
  const halo = ctx.createRadialGradient(cx, cy, r * 0.92, cx, cy, r * 1.24);
  halo.addColorStop(0, "rgba(255,255,255,0.22)");
  halo.addColorStop(0.32, "rgba(255,255,255,0.06)");
  halo.addColorStop(1, "rgba(0,0,0,0)");
  cachedHaloGrad = halo;

  const core = ctx.createRadialGradient(cx - r * 0.2, cy - r * 0.2, r * 0.05, cx, cy, r);
  core.addColorStop(0, "rgba(14,14,16,0.98)");
  core.addColorStop(0.7, "rgba(3,3,4,0.99)");
  core.addColorStop(1, "rgba(0,0,0,1.0)");
  cachedCoreGrad = core;
}

let pointerNormX = 0;
let pointerNormY = 0;
let pointerOverGlobe = false;

function currentGlobeRadius() {
  return Math.min(W, H) * 0.27 * zoomScale;
}

window.addEventListener("pointermove", (e) => {
  pointerNormX = (e.clientX / Math.max(1, W) - 0.5) * 2;
  pointerNormY = (e.clientY / Math.max(1, H) - 0.5) * 2;
  if (transitionState !== "idle" || teamOpen || (e.target.closest && (e.target.closest("#team-box") || e.target.closest("#team-modal")))) {
    pointerOverGlobe = false;
    if (!teamOpen) heroStage.style.cursor = "default";
    return;
  }
  const dist = Math.hypot(e.clientX - W * 0.5, e.clientY - H * 0.5);
  pointerOverGlobe = dist <= currentGlobeRadius() * 1.03;
  heroStage.style.cursor = pointerOverGlobe ? "pointer" : "default";
}, { passive: true });

// Clicking directly ON the 3D wireframe Earth also shatters it & enters the dashboard!
heroStage.addEventListener("click", (e) => {
  if (transitionState !== "idle" || teamOpen) return;
  if (
    e.target.closest("#audio-toggle") ||
    e.target.closest("#explore-btn") ||
    e.target.closest("#team-box") ||
    e.target.closest("#team-modal") ||
    e.target.closest("#team-backdrop")
  ) {
    return;
  }
  const dist = Math.hypot(e.clientX - W * 0.5, e.clientY - H * 0.5);
  if (dist <= currentGlobeRadius() * 1.04) {
    startExplorationTransition();
  }
});

heroStage.addEventListener(
  "wheel",
  (e) => {
    if (transitionState !== "idle") return;
    e.preventDefault();
    targetZoom = Math.max(0.76, Math.min(1.42, targetZoom - e.deltaY * 0.0008));
  },
  { passive: false }
);

// ---------------------------------------------------------------------------
// 5. Wireframe Shatter Snapshot (Computed ONCE on click -> 0 idle GC overhead!)
// ---------------------------------------------------------------------------
let shatterPieces = [];

function projectUnitPoint(pt, cx, cy, globeRadius, cosY, sinY, cosX, sinX, fov) {
  const rx1 = pt.bx * cosY + pt.bz * sinY;
  const rz1 = -pt.bx * sinY + pt.bz * cosY;
  const ry2 = pt.by * cosX - rz1 * sinX;
  const rz2 = pt.by * sinX + rz1 * cosX;
  const persp = fov / Math.max(20, fov - rz2 * globeRadius);
  const scaleFactor = globeRadius * (0.985 + (persp - 1) * 0.16);
  return {
    x: cx + rx1 * scaleFactor,
    y: cy + ry2 * scaleFactor,
    z: rz2,
  };
}

function captureShatterPieces() {
  const cx = W * 0.5;
  const cy = H * 0.5;
  const globeRadius = currentGlobeRadius();
  const cosY = Math.cos(rotY);
  const sinY = Math.sin(rotY);
  const cosX = Math.cos(FIXED_ROT_X);
  const sinX = Math.sin(FIXED_ROT_X);
  const fov = globeRadius * 4.2;
  const halfW = W * 0.5 + 180;
  const halfH = H * 0.5 + 180;
  const pieces = [];

  const pushPiece = (kind, pts, alpha, lineWidth) => {
    let sumX = 0;
    let sumY = 0;
    for (let i = 0; i < pts.length; i++) {
      sumX += pts[i].x;
      sumY += pts[i].y;
    }
    const idx = pieces.length;
    const mx = sumX / pts.length;
    const my = sumY / pts.length;
    const dx = mx - cx;
    const dy = my - cy;
    const dist = Math.hypot(dx, dy);
    const ux = dist < 1e-3 ? Math.cos(idx * 1.1) : dx / dist;
    const uy = dist < 1e-3 ? Math.sin(idx * 1.1) : dy / dist;
    const tx = Math.abs(ux) > 1e-4 ? halfW / Math.abs(ux) : Infinity;
    const ty = Math.abs(uy) > 1e-4 ? halfH / Math.abs(uy) : Infinity;
    const edgeDist = Math.min(tx, ty);
    const relPts = pts.map((p) => ({ rx: p.x - mx, ry: p.y - my }));
    const spinDir = idx % 2 === 0 ? 1 : -1;
    const speedScale =
      kind === "border"
        ? 0.94 + (idx % 5) * 0.055
        : kind === "rim"
        ? 1.06 + (idx % 4) * 0.04
        : 0.88 + (idx % 6) * 0.045;
    pieces.push({
      kind,
      mx,
      my,
      relPts,
      ux,
      uy,
      startDist: dist,
      edgeDist,
      bucket: kind === "rim" ? 3 : kind === "border" ? (alpha > 0.8 ? 2 : 1) : 0,
      lineWidth,
      spinRate: spinDir * (0.18 + (idx % 5) * 0.08),
      speedScale,
    });
  };

  // Graticule shards
  for (let i = 0; i < graticulePolylines.length; i++) {
    const poly = graticulePolylines[i];
    const visPts = [];
    for (let k = 0; k < poly.pts.length; k++) {
      const p = projectUnitPoint(poly.pts[k], cx, cy, globeRadius, cosY, sinY, cosX, sinX, fov);
      if (p.z >= -0.015) {
        visPts.push({ x: p.x, y: p.y });
      } else if (visPts.length >= 2) {
        pushPiece(poly.kind, visPts.splice(0), poly.isMajor ? 0.42 : 0.3, poly.isMajor ? 0.95 : 0.72);
      } else {
        visPts.length = 0;
      }
    }
    if (visPts.length >= 2) {
      pushPiece(poly.kind, visPts, poly.isMajor ? 0.42 : 0.3, poly.isMajor ? 0.95 : 0.72);
    }
  }

  // Real country border shards
  for (let i = 0; i < borderPolylines.length; i++) {
    const poly = borderPolylines[i];
    const visPts = [];
    let zSum = 0;
    for (let k = 0; k < poly.pts.length; k++) {
      const p = projectUnitPoint(poly.pts[k], cx, cy, globeRadius, cosY, sinY, cosX, sinX, fov);
      if (p.z >= -0.01) {
        visPts.push({ x: p.x, y: p.y });
        zSum += p.z;
      } else if (visPts.length >= 2) {
        const avgZ = zSum / visPts.length;
        pushPiece("border", visPts.splice(0), Math.min(1, 0.56 + avgZ * 0.4), 1.15);
        zSum = 0;
      } else {
        visPts.length = 0;
        zSum = 0;
      }
    }
    if (visPts.length >= 2) {
      const avgZ = zSum / visPts.length;
      pushPiece("border", visPts, Math.min(1, 0.56 + avgZ * 0.4), 1.15);
    }
  }

  // Outer rim segmented into 24 crisp arc shards
  const rimShards = 24;
  const rimSub = 4;
  for (let s = 0; s < rimShards; s++) {
    const pts = [];
    for (let k = 0; k <= rimSub; k++) {
      const a = ((s + k / rimSub) / rimShards) * Math.PI * 2;
      pts.push({ x: cx + Math.cos(a) * globeRadius, y: cy + Math.sin(a) * globeRadius });
    }
    pushPiece("rim", pts, 0.92, 1.7);
  }

  shatterPieces = pieces;
}

// ---------------------------------------------------------------------------
// 6. Transition Sequence (Snap -> Wireframe Shatter -> 1s Warp -> Dashboard)
// ---------------------------------------------------------------------------
let transitionState = "idle";
let warpStart = 0;
let dashboardReady = false;
let splashDismissed = false;

function tryDismissDashboardSplash() {
  if (isEmbedded || !dashboardFrame) return true;
  try {
    const doc = dashboardFrame.contentDocument || dashboardFrame.contentWindow?.document;
    if (!doc) return false;
    if (doc.head && !doc.getElementById("gd-hide-legacy-splash")) {
      const style = doc.createElement("style");
      style.id = "gd-hide-legacy-splash";
      style.textContent =
        ".intro-splash { display: none !important; opacity: 0 !important; pointer-events: none !important; }";
      doc.head.appendChild(style);
    }
    const skipBtn = doc.querySelector(".intro-skip-btn");
    const splash = doc.querySelector(".intro-splash");
    if (skipBtn) {
      skipBtn.click();
      splashDismissed = true;
      return true;
    }
    if (splash) {
      splash.click();
      splashDismissed = true;
      return true;
    }
    if (doc.querySelector("#root")?.children.length > 0 || doc.querySelector("#__next")?.children.length > 0) {
      return true;
    }
  } catch {
    // Ignore cross-origin error if opened directly via file://
  }
  return false;
}

if (!isEmbedded && dashboardFrame) {
  dashboardFrame.addEventListener("load", () => {
    dashboardReady = true;
    let attempts = 0;
    const timer = setInterval(() => {
      tryDismissDashboardSplash();
      attempts++;
      if (splashDismissed || attempts > 30) clearInterval(timer);
    }, 120);
  });
}

function startExplorationTransition() {
  if (transitionState !== "idle") return;
  if (teamOpen) setTeamModalOpen(false);
  captureShatterPieces();
  transitionState = "warping";
  warpStart = performance.now();
  heroStage.style.cursor = "default";
  if (hudModeEl) hudModeEl.textContent = "HYPERSPACE ENGAGED";

  // Let the shatter explosion render its first frame cleanly before React/MapLibre mounts
  if (isEmbedded) {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (transitionState === "warping") {
          window.parent.postMessage({ type: "gd:warp-start" }, window.location.origin);
        }
      });
    });
  }

  triggerWarpAudioSwell();
  captureElementToDust(heroTitleEl, 380, -0.5);
  captureElementToDust(exploreTextEl, 260, -0.25);

  document.body.classList.add("warping");
  tryDismissDashboardSplash();

  spawnComet(true);
  spawnComet(true);

  setTimeout(() => {
    warpFlashEl.classList.add("active");
    document.body.classList.add("reveal-center");
    if (isEmbedded) {
      window.parent.postMessage({ type: "gd:reveal-center" }, window.location.origin);
    } else {
      tryDismissDashboardSplash();
    }
  }, 980);

  setTimeout(() => {
    warpFlashEl.classList.remove("active");
    document.body.classList.add("reveal-wings");
    if (isEmbedded) {
      window.parent.postMessage({ type: "gd:reveal-wings" }, window.location.origin);
    } else {
      tryDismissDashboardSplash();
    }
  }, 1340);

  const finalize = (tries = 0) => {
    if (isEmbedded) {
      transitionState = "done";
      window.parent.postMessage({ type: "gd:done" }, window.location.origin);
      return;
    }
    tryDismissDashboardSplash();
    if (dashboardReady || tries >= 25) {
      if (dashboardReady) {
        document.body.classList.add("dashboard-live");
        transitionState = "done";
      } else {
        window.location.href = "../?dashboard=1";
      }
      return;
    }
    setTimeout(() => finalize(tries + 1), 120);
  };
  setTimeout(() => finalize(0), 2150);
}

exploreBtn.addEventListener("click", startExplorationTransition);
exploreBtn.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    startExplorationTransition();
  }
});

// ---------------------------------------------------------------------------
// 7. Ultra-Fast Batched 60 FPS Render Loop (~8 draw calls/frame instead of 2,500!)
// ---------------------------------------------------------------------------
let lastFrameTime = performance.now();
let cometCooldown = 2.6;
let hoverGlow = 0;
let lastTelemetryUpdate = 0;

const STAR_BUCKETS = [[], [], []];
const BORDER_PATHS = [new Path2D(), new Path2D(), new Path2D()];

function render(now) {
  if (transitionState === "done") return;
  const dt = Math.min(0.05, (now - lastFrameTime) / 1000);
  lastFrameTime = now;

  const isWarping = transitionState === "warping";
  const warpElapsed = isWarping ? (now - warpStart) / 1000 : 0;
  const warpNorm = Math.min(1, warpElapsed / 1.08);
  const revealCenter = document.body.classList.contains("reveal-center");

  if (revealCenter) {
    ctx.clearRect(0, 0, W, H);
  } else {
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, W, H);
  }

  const cx = W * 0.5;
  const cy = H * 0.5;
  zoomScale += (targetZoom - zoomScale) * Math.min(1, dt * 8);
  const globeRadius = currentGlobeRadius();

  // --- A) Batched deep-space starfield + hyperspace warp streaks ---
  const starOpacityScale = revealCenter
    ? Math.max(0, 1 - (warpElapsed - 0.98) / 0.35)
    : 1;

  if (starOpacityScale > 0.01) {
    const warpFactor = isWarping ? Math.pow(warpNorm, 1.8) * 14 : 0;
    const parallaxX = pointerNormX * 22;
    const parallaxY = pointerNormY * 14;

    if (isWarping && warpFactor > 0.25) {
      ctx.beginPath();
      ctx.strokeStyle = `rgba(255,255,255,${(0.78 * starOpacityScale).toFixed(2)})`;
      ctx.lineWidth = Math.min(2.2, 0.9 + warpNorm * 1.15);
      for (let i = 0; i < stars.length; i++) {
        const s = stars[i];
        s.z -= (0.35 + warpNorm * 3.8) * dt;
        if (s.z <= 0.06) {
          s.z = 1.55;
          const angle = Math.random() * Math.PI * 2;
          const radius = Math.pow(Math.random(), 0.65) * 1.15;
          s.x = Math.cos(angle) * radius;
          s.y = Math.sin(angle) * radius;
        }
        const persp = 0.72 / s.z;
        const sx = cx + s.x * W * 0.52 * persp;
        const sy = cy + s.y * H * 0.52 * persp;
        if (sx < -80 || sx > W + 80 || sy < -80 || sy > H + 80) continue;
        const prevPersp = 0.72 / (s.z + 0.045 + warpNorm * 0.22);
        ctx.moveTo(cx + s.x * W * 0.52 * prevPersp, cy + s.y * H * 0.52 * prevPersp);
        ctx.lineTo(sx, sy);
      }
      ctx.stroke();
    } else {
      STAR_BUCKETS[0].length = 0;
      STAR_BUCKETS[1].length = 0;
      STAR_BUCKETS[2].length = 0;
      for (let i = 0; i < stars.length; i++) {
        const s = stars[i];
        s.twinkle += s.twinkleSpeed * (dt * 60);
        s.z -= 0.025 * dt;
        if (s.z <= 0.06) {
          s.z = 1.55;
          const angle = Math.random() * Math.PI * 2;
          const radius = Math.pow(Math.random(), 0.65) * 1.15;
          s.x = Math.cos(angle) * radius;
          s.y = Math.sin(angle) * radius;
        }
        const persp = 0.72 / s.z;
        const sx = cx + s.x * W * 0.52 * persp - parallaxX * s.depth;
        const sy = cy + s.y * H * 0.52 * persp - parallaxY * s.depth;
        if (sx < -20 || sx > W + 20 || sy < -20 || sy > H + 20) continue;
        const tw = 0.65 + 0.35 * Math.sin(s.twinkle);
        const alpha = s.alpha * tw * (1.25 - s.z * 0.5);
        const r = s.size * (0.55 + persp * 0.22);
        const b = alpha > 0.65 ? 2 : alpha > 0.35 ? 1 : 0;
        STAR_BUCKETS[b].push(sx, sy, r);
      }
      const bucketAlphas = [0.28, 0.56, 0.92];
      for (let b = 0; b < 3; b++) {
        const arr = STAR_BUCKETS[b];
        if (!arr.length) continue;
        ctx.fillStyle = `rgba(255,255,255,${(bucketAlphas[b] * starOpacityScale).toFixed(2)})`;
        ctx.beginPath();
        for (let j = 0; j < arr.length; j += 3) {
          const sx = arr[j];
          const sy = arr[j + 1];
          const r = arr[j + 2];
          ctx.moveTo(sx + r, sy);
          ctx.arc(sx, sy, r, 0, Math.PI * 2);
        }
        ctx.fill();
      }
    }
  }

  // --- B) Shooting Comets ---
  cometCooldown -= dt;
  if (cometCooldown <= 0 && !isWarping) {
    spawnComet(false);
    cometCooldown = 2.4 + Math.random() * 3.8;
  }
  for (let i = comets.length - 1; i >= 0; i--) {
    const c = comets[i];
    const mul = (isWarping ? 2.6 : 1) * (dt * 60);
    c.x += c.vx * mul;
    c.y += c.vy * mul;
    c.life -= c.decay * (dt * 60);
    if (c.life <= 0 || c.x < -220 || c.y > H + 220) {
      comets.splice(i, 1);
      continue;
    }
    const mag = Math.hypot(c.vx, c.vy) || 1;
    const tx = c.x - (c.vx / mag) * c.length;
    const ty = c.y - (c.vy / mag) * c.length;
    const grad = ctx.createLinearGradient(c.x, c.y, tx, ty);
    const a = c.life * starOpacityScale;
    grad.addColorStop(0, `rgba(255,255,255,${(a * 0.95).toFixed(2)})`);
    grad.addColorStop(0.22, `rgba(212,212,216,${(a * 0.45).toFixed(2)})`);
    grad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.strokeStyle = grad;
    ctx.lineWidth = c.width;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(c.x, c.y);
    ctx.lineTo(tx, ty);
    ctx.stroke();

    ctx.fillStyle = `rgba(255,255,255,${a.toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(c.x, c.y, c.width * 1.15, 0, Math.PI * 2);
    ctx.fill();
  }

  // --- C) Frame-rate-independent rotation & throttled telemetry ---
  if (!isWarping) {
    rotY += SPIN_SPEED * (dt * 60); // West -> East (left -> right on screen)
  }
  hoverGlow += ((pointerOverGlobe && !isWarping ? 1 : 0) - hoverGlow) * Math.min(1, dt * 8);

  if (telemetryEl && !isWarping && now - lastTelemetryUpdate > 120) {
    lastTelemetryUpdate = now;
    const degLon = (((-rotY * 180) / Math.PI) % 360 + 540) % 360 - 180;
    const degLat = (-FIXED_ROT_X * 180) / Math.PI;
    telemetryEl.textContent = `LAT ${degLat.toFixed(2)}° · LON ${degLon.toFixed(2)}°`;
  }

  const coreFade = isWarping ? Math.max(0, 1 - warpElapsed / 0.36) : 1;

  // --- D) Cached outer halo & opaque black core ---
  if (coreFade > 0.01) {
    ensureGlobeGradients(cx, cy, globeRadius);
    ctx.globalAlpha = coreFade;
    ctx.fillStyle = cachedHaloGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, globeRadius * 1.24, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = cachedCoreGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, globeRadius * 0.998, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  // --- E) Batched Wireframe Globe OR Batched Shatter Explosion ---
  if (isWarping) {
    const blastT = Math.min(1, warpElapsed / 1.12);
    const blastEase = blastT * blastT * (0.42 + 0.58 * blastT);
    const fade = Math.max(0, 1 - Math.pow(Math.max(0, warpElapsed - 0.3) / 0.88, 1.25));

    if (fade > 0.01) {
      const buckets = [new Path2D(), new Path2D(), new Path2D(), new Path2D()];
      for (let i = 0; i < shatterPieces.length; i++) {
        const sp = shatterPieces[i];
        const travel = Math.max(0, sp.edgeDist - sp.startDist) * blastEase * sp.speedScale;
        const curX = sp.mx + sp.ux * travel;
        const curY = sp.my + sp.uy * travel;
        const rot = sp.spinRate * blastEase;
        const scale = 1 + blastEase * (sp.kind === "border" ? 1.45 : 0.95);
        const cosR = Math.cos(rot) * scale;
        const sinR = Math.sin(rot) * scale;
        const path = buckets[sp.bucket];
        const rpts = sp.relPts;
        for (let k = 0; k < rpts.length; k++) {
          const rp = rpts[k];
          const px = curX + rp.rx * cosR - rp.ry * sinR;
          const py = curY + rp.rx * sinR + rp.ry * cosR;
          if (k === 0) path.moveTo(px, py);
          else path.lineTo(px, py);
        }
      }
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      const bStyles = [
        [0.34, 0.85],
        [0.64, 1.2],
        [0.92, 1.35],
        [0.95, 1.85],
      ];
      for (let b = 0; b < 4; b++) {
        ctx.strokeStyle = `rgba(255,255,255,${(bStyles[b][0] * fade).toFixed(2)})`;
        ctx.lineWidth = bStyles[b][1] * (1 + blastEase * 0.4);
        ctx.stroke(buckets[b]);
      }
    }
  } else {
    const cosY = Math.cos(rotY);
    const sinY = Math.sin(rotY);
    const cosX = Math.cos(FIXED_ROT_X);
    const sinX = Math.sin(FIXED_ROT_X);
    const fov = globeRadius * 4.2;

    const minorGrat = new Path2D();
    const majorGrat = new Path2D();
    BORDER_PATHS[0] = new Path2D();
    BORDER_PATHS[1] = new Path2D();
    BORDER_PATHS[2] = new Path2D();

    // 1. Graticule arcs -> 2 batched Path2Ds
    for (let i = 0; i < graticulePolylines.length; i++) {
      const poly = graticulePolylines[i];
      const target = poly.isMajor ? majorGrat : minorGrat;
      const pts = poly.pts;
      let drawing = false;
      for (let k = 0; k < pts.length; k++) {
        const pt = pts[k];
        const rx1 = pt.bx * cosY + pt.bz * sinY;
        const rz1 = -pt.bx * sinY + pt.bz * cosY;
        const ry2 = pt.by * cosX - rz1 * sinX;
        const rz2 = pt.by * sinX + rz1 * cosX;
        if (rz2 >= -0.015) {
          const persp = fov / Math.max(20, fov - rz2 * globeRadius);
          const sf = globeRadius * (0.985 + (persp - 1) * 0.16);
          const sx = cx + rx1 * sf;
          const sy = cy + ry2 * sf;
          if (!drawing) {
            target.moveTo(sx, sy);
            drawing = true;
          } else {
            target.lineTo(sx, sy);
          }
        } else {
          drawing = false;
        }
      }
    }

    // 2. All 289 country border rings -> 3 depth-alpha batched Path2Ds
    for (let i = 0; i < borderPolylines.length; i++) {
      const pts = borderPolylines[i].pts;
      const mid = pts[pts.length >> 1];
      const midRz1 = -mid.bx * sinY + mid.bz * cosY;
      const midZ = mid.by * sinX + midRz1 * cosX;
      if (midZ < -0.35) continue; // fast backface cull (generous margin prevents limb pop)
      const target = midZ > 0.55 ? BORDER_PATHS[2] : midZ > 0.2 ? BORDER_PATHS[1] : BORDER_PATHS[0];
      let drawing = false;
      for (let k = 0; k < pts.length; k++) {
        const pt = pts[k];
        const rx1 = pt.bx * cosY + pt.bz * sinY;
        const rz1 = -pt.bx * sinY + pt.bz * cosY;
        const ry2 = pt.by * cosX - rz1 * sinX;
        const rz2 = pt.by * sinX + rz1 * cosX;
        if (rz2 >= -0.01) {
          const persp = fov / Math.max(20, fov - rz2 * globeRadius);
          const sf = globeRadius * (0.985 + (persp - 1) * 0.16);
          const sx = cx + rx1 * sf;
          const sy = cy + ry2 * sf;
          if (!drawing) {
            target.moveTo(sx, sy);
            drawing = true;
          } else {
            target.lineTo(sx, sy);
          }
        } else {
          drawing = false;
        }
      }
    }

    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    ctx.strokeStyle = `rgba(255,255,255,${(0.26 + hoverGlow * 0.08).toFixed(2)})`;
    ctx.lineWidth = 0.72;
    ctx.stroke(minorGrat);

    ctx.strokeStyle = `rgba(255,255,255,${(0.4 + hoverGlow * 0.1).toFixed(2)})`;
    ctx.lineWidth = 0.95;
    ctx.stroke(majorGrat);

    const bAlphas = [0.58, 0.78, 0.96];
    ctx.lineWidth = 1.08 + hoverGlow * 0.18;
    for (let b = 0; b < 3; b++) {
      ctx.strokeStyle = `rgba(255,255,255,${Math.min(1, bAlphas[b] + hoverGlow * 0.12).toFixed(2)})`;
      ctx.stroke(BORDER_PATHS[b]);
    }

    // 3. Crisp outer white globe rim + soft sheen ring (2 draw calls total!)
    ctx.strokeStyle = `rgba(255,255,255,${(0.22 + hoverGlow * 0.18).toFixed(2)})`;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.arc(cx, cy, globeRadius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = `rgba(255,255,255,${Math.min(1, 0.88 + hoverGlow * 0.12).toFixed(2)})`;
    ctx.lineWidth = 1.65 + hoverGlow * 0.35;
    ctx.beginPath();
    ctx.arc(cx, cy, globeRadius, 0, Math.PI * 2);
    ctx.stroke();
  }

  // --- F) Batched Thanos-Snap Disintegration Dust Particles (4 draw calls max) ---
  if (dustParticles.length > 0) {
    const dustBuckets = [new Path2D(), new Path2D(), new Path2D(), new Path2D()];
    for (let i = dustParticles.length - 1; i >= 0; i--) {
      const p = dustParticles[i];
      p.age += dt;
      if (p.age < p.delay) {
        dustBuckets[3].rect(p.x, p.y, p.size, p.size);
        continue;
      }
      const localT = (p.age - p.delay) / p.life;
      if (localT >= 1) {
        dustParticles.splice(i, 1);
        continue;
      }
      p.wobble += dt * 7.5;
      p.x += p.vx * (1 + localT * 1.4) * (dt * 60);
      p.y += (p.vy + Math.sin(p.wobble) * 1.1) * (dt * 60);
      const alpha = p.alpha * (1 - localT) * (1 - localT);
      const sz = Math.max(0.4, p.size * (1 - localT * 0.45));
      const b = alpha > 0.72 ? 3 : alpha > 0.46 ? 2 : alpha > 0.22 ? 1 : 0;
      dustBuckets[b].rect(p.x, p.y, sz, sz);
    }
    const dustStyles = [
      "rgba(185,185,190,0.16)",
      "rgba(205,205,210,0.36)",
      "rgba(230,230,235,0.62)",
      "rgba(255,255,255,0.88)",
    ];
    for (let b = 0; b < 4; b++) {
      ctx.fillStyle = dustStyles[b];
      ctx.fill(dustBuckets[b]);
    }
  }

  requestAnimationFrame(render);
}

requestAnimationFrame(render);
