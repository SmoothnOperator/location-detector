/**
 * GeoDetector — Interactive 3D Monochrome Halftone Hologram Homepage
 * Standalone zero-conflict HTML5 Canvas 3D engine:
 *  - Pure black space with multi-depth twinkling stars & diagonal shooting comets
 *  - Rotating 3D black Earth made of crisp white dots (continent relief + halftone wave crests)
 *  - Interactive drag-to-spin with inertia, cursor wave ripple, mouse parallax & scroll zoom
 *  - Click "explore the planet like never before":
 *      1) Thanos-snap dust disintegration of title & CTA
 *      2) 3D dot-Earth blast-out radial explosion
 *      3) ~1.0s hyperspace space-travel warp zoom-in
 *      4) Live dashboard Earth iris reveal in center -> side panels glide in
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
const isEmbedded =
  new URLSearchParams(window.location.search).get("embedded") === "1" &&
  window.parent &&
  window.parent !== window;

if (isEmbedded) {
  document.body.classList.add("embedded");
  // Avoid spawning a duplicate inner dashboard iframe when embedded in LandingGate
  if (dashboardFrame) dashboardFrame.remove();
}

// ---------------------------------------------------------------------------
// 0. Interstellar-Inspired Ambient Space Music Engine (Pure Web Audio API)
//    Deep organ/pad chords (Am -> F -> C -> G) + cosmic sub drone + shimmer
//    arpeggio + lush algorithmic reverb + synced warp swell.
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

  // Deep cosmic sub bass drone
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

  // Cathedral pipe-organ pad stack (slightly detuned for wide space chorus)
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
  // Filter sweep opens dramatically like entering hyperspace, then softly fades out
  spaceAudio.filter.frequency.cancelScheduledValues(now);
  spaceAudio.filter.frequency.setValueAtTime(spaceAudio.filter.frequency.value, now);
  spaceAudio.filter.frequency.exponentialRampToValueAtTime(4200, now + 0.95);
  spaceAudio.filter.frequency.exponentialRampToValueAtTime(340, now + 2.2);

  spaceAudio.masterGain.gain.cancelScheduledValues(now);
  spaceAudio.masterGain.gain.setValueAtTime(spaceAudio.masterGain.gain.value, now);
  spaceAudio.masterGain.gain.exponentialRampToValueAtTime(0.68, now + 0.85);
  spaceAudio.masterGain.gain.exponentialRampToValueAtTime(0.0001, now + 2.4);

  // Sub-bass warp riser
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

// Attempt immediate autoplay; if browser requires gesture, auto-start on first interaction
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
// 1. Offline Equirectangular Continent Polygons (lon, lat) for crisp Earth dots
// ---------------------------------------------------------------------------
const CONTINENT_POLYGONS = [
  // North America
  [[-168, 66], [-162, 71], [-140, 70], [-125, 70], [-110, 69], [-95, 70], [-82, 66], [-78, 62], [-65, 60], [-55, 52], [-60, 46], [-70, 42], [-76, 36], [-81, 25], [-84, 29], [-90, 29], [-97, 26], [-96, 19], [-88, 21], [-83, 15], [-79, 8], [-82, 8], [-92, 15], [-105, 20], [-112, 29], [-117, 32], [-124, 41], [-125, 49], [-136, 57], [-152, 60], [-166, 61]],
  // Greenland
  [[-52, 60], [-42, 61], [-32, 68], [-20, 76], [-24, 82], [-50, 82], [-68, 77], [-58, 68]],
  // Cuba / Caribbean hint
  [[-84, 22], [-75, 20], [-76, 22], [-84, 23]],
  // South America
  [[-78, 9], [-70, 12], [-61, 10], [-50, 2], [-35, -6], [-38, -16], [-41, -23], [-50, -30], [-58, -38], [-65, -46], [-69, -55], [-74, -52], [-73, -40], [-71, -25], [-75, -14], [-81, -5], [-79, 2]],
  // Europe + Scandinavia
  [[-9, 37], [-9, 43], [-2, 43], [-4, 48], [2, 51], [8, 54], [10, 58], [5, 61], [12, 66], [24, 71], [32, 69], [30, 60], [22, 58], [18, 54], [24, 52], [30, 48], [38, 45], [29, 41], [23, 37], [16, 40], [12, 44], [5, 43], [0, 39], [-5, 36]],
  // UK & Ireland
  [[-6, 50], [2, 51], [1, 54], [-3, 58], [-6, 57], [-6, 53]],
  // Africa
  [[-17, 15], [-16, 22], [-10, 30], [-6, 36], [10, 37], [12, 33], [22, 32], [33, 31], [39, 20], [43, 12], [51, 11], [45, 2], [40, -10], [35, -24], [28, -33], [18, -34], [14, -22], [11, -6], [8, 4], [0, 5], [-8, 5], [-15, 11]],
  // Madagascar
  [[44, -25], [49, -13], [50, -16], [47, -25]],
  // Asia / Eurasia (incl. India, Arabia, SE Asia)
  [[28, 41], [36, 37], [43, 36], [44, 41], [54, 47], [60, 55], [60, 68], [76, 73], [100, 76], [125, 73], [150, 70], [176, 66], [170, 60], [156, 51], [142, 54], [136, 43], [128, 35], [122, 40], [121, 31], [118, 24], [109, 20], [106, 10], [103, 1], [100, 6], [98, 16], [92, 22], [87, 22], [80, 14], [77, 8], [73, 17], [68, 23], [60, 25], [50, 29], [59, 22], [54, 16], [44, 13], [36, 28], [34, 34]],
  // Japan
  [[130, 31], [135, 34], [141, 36], [142, 41], [145, 44], [141, 45], [139, 39], [133, 35]],
  // Indonesia / Borneo / Sumatra hints
  [[95, 5], [105, -6], [106, -5], [97, 4]],
  [[109, 1], [118, 5], [117, -3], [110, -2]],
  [[120, -2], [125, -1], [123, -4], [119, -4]],
  [[131, -2], [149, -10], [147, -6], [134, -1]],
  // Philippines
  [[120, 14], [123, 18], [125, 13], [122, 8], [120, 12]],
  // Australia
  [[114, -22], [122, -17], [131, -12], [136, -12], [142, -11], [146, -18], [153, -27], [150, -37], [141, -38], [132, -32], [122, -34], [115, -34], [113, -26]],
  // New Zealand
  [[167, -46], [174, -41], [178, -37], [173, -35], [172, -41], [166, -45]],
  // Antarctica
  [[-180, -72], [-150, -75], [-110, -73], [-70, -68], [-45, -75], [0, -70], [45, -68], [90, -67], [135, -66], [180, -72], [180, -90], [-180, -90]],
];

function buildLandMask() {
  const w = 360;
  const h = 180;
  const off = document.createElement("canvas");
  off.width = w;
  off.height = h;
  const octx = off.getContext("2d");
  octx.fillStyle = "#000000";
  octx.fillRect(0, 0, w, h);
  octx.fillStyle = "#ffffff";
  for (const poly of CONTINENT_POLYGONS) {
    octx.beginPath();
    poly.forEach(([lon, lat], i) => {
      const x = lon + 180;
      const y = 90 - lat;
      if (i === 0) octx.moveTo(x, y);
      else octx.lineTo(x, y);
    });
    octx.closePath();
    octx.fill();
  }
  return { w, h, data: octx.getImageData(0, 0, w, h).data };
}

const landMask = buildLandMask();

function isLand(latDeg, lonDeg) {
  const x = Math.max(0, Math.min(359, Math.floor(((lonDeg + 180) % 360 + 360) % 360)));
  const y = Math.max(0, Math.min(179, Math.floor(90 - latDeg)));
  return landMask.data[(y * landMask.w + x) * 4] > 110;
}

// ---------------------------------------------------------------------------
// 2. Build 3D Halftone Dot Earth Lattice (inspired by reference wave matrix)
// ---------------------------------------------------------------------------
const earthDots = [];
function buildEarthDots() {
  earthDots.length = 0;
  // Crisp parallel latitude rows (matches reference halftone matrix aesthetic!)
  const latSteps = 54;
  for (let i = 1; i < latSteps; i++) {
    const phi = (i / latSteps) * Math.PI; // 0 (north pole) -> PI (south pole)
    const latDeg = 90 - (phi * 180) / Math.PI;
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);
    const lonSteps = Math.max(12, Math.round(sinPhi * 108));
    for (let j = 0; j < lonSteps; j++) {
      const theta = (j / lonSteps) * Math.PI * 2;
      const lonDeg = (theta * 180) / Math.PI - 180;
      const land = isLand(latDeg, lonDeg);
      const x = sinPhi * Math.cos(theta);
      const y = -cosPhi;
      const z = sinPhi * Math.sin(theta);

      // Deterministic radial blast state snapshot from the exact live rotating position
      earthDots.push({
        bx: x,
        by: y,
        bz: z,
        lat: latDeg,
        lon: lonDeg,
        land,
        phase: Math.random() * Math.PI * 2,
        blastSize: land ? 1.65 + Math.random() * 0.9 : 0.9 + Math.random() * 0.55,
        // Live last-rendered screen snapshot (guarantees 0.00px jump when clicking!)
        lastSX: 0,
        lastSY: 0,
        lastR: land ? 1.8 : 0.9,
        lastAlpha: land ? 0.8 : 0.25,
        lastZ: 0,
        // Frozen blast snapshot at click moment
        startX: 0,
        startY: 0,
        startR: 1.5,
        startAlpha: 0.8,
        dirX: 1,
        dirY: 0,
        edgeDist: 600,
        frontAtBlast: true,
        speedScale: 0.9 + (i % 7) * 0.032,
      });
    }
  }
}
buildEarthDots();

// Subtle tilted orbital ring dots (monochrome sci-fi touch)
const orbitalDots = [];
for (let i = 0; i < 96; i++) {
  const a = (i / 96) * Math.PI * 2;
  orbitalDots.push({
    angle: a,
    speed: 0.0022,
    bright: i % 16 === 0,
  });
}

// ---------------------------------------------------------------------------
// 3. Multi-Depth Starfield + Shooting Comets
// ---------------------------------------------------------------------------
const stars = [];
const STAR_COUNT = 420;
function initStars() {
  stars.length = 0;
  for (let i = 0; i < STAR_COUNT; i++) {
    // 3D coordinates centered at (0,0) for smooth hyperspace warp elongation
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
  const angle = Math.PI * (0.72 + Math.random() * 0.12); // crisp diagonal top-right -> bottom-left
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

// Spawn a couple right away so the sky feels alive immediately
spawnComet(true);
setTimeout(() => spawnComet(true), 900);

// ---------------------------------------------------------------------------
// 4. Thanos-Snap Text Dust Particles (pixel-sampled from real title & CTA)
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
  const octx = off.getContext("2d");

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

  // Shuffle slightly if over limit so distribution stays even across all letters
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
// 5. Viewport Sizing & Interactive Camera State
// ---------------------------------------------------------------------------
let W = 0;
let H = 0;
let DPR = 1;

function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = Math.floor(W * DPR);
  canvas.height = Math.floor(H * DPR);
  canvas.style.width = `${W}px`;
  canvas.style.height = `${H}px`;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
}
window.addEventListener("resize", resize);
resize();

// Rotation centered over Asia/India (~78E) initially — spins continuously left to right only
let rotY = -1.35;
const FIXED_ROT_X = 0.24;
const SPIN_SPEED = 0.0028; // negative rotY moves front-facing dots strictly left -> right
let zoomScale = 1.0;
let targetZoom = 1.0;

let pointerNormX = 0;
let pointerNormY = 0;
let pointerScreenX = -9999;
let pointerScreenY = -9999;

window.addEventListener("pointermove", (e) => {
  pointerScreenX = e.clientX;
  pointerScreenY = e.clientY;
  pointerNormX = (e.clientX / Math.max(1, W) - 0.5) * 2;
  pointerNormY = (e.clientY / Math.max(1, H) - 0.5) * 2;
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
// 6. Transition Sequence (Snap -> Dot Blast -> 1s Space Warp -> Dashboard)
// ---------------------------------------------------------------------------
let transitionState = "idle"; // "idle" | "warping" | "done"
let warpStart = 0;
let dashboardReady = false;
let splashDismissed = false;

function tryDismissDashboardSplash() {
  if (isEmbedded || !dashboardFrame) return true;
  try {
    const doc = dashboardFrame.contentDocument || dashboardFrame.contentWindow?.document;
    if (!doc) return false;
    // Suppress the legacy IntroSplash inside the same-origin iframe so the user lands
    // straight on the dashboard Earth right after our hyperspace warp!
    if (doc.head && !doc.getElementById("gd-hide-legacy-splash")) {
      const style = doc.createElement("style");
      style.id = "gd-hide-legacy-splash";
      style.textContent = ".intro-splash { display: none !important; opacity: 0 !important; pointer-events: none !important; }";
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
    // Suppress & dismiss dashboard's built-in splash immediately in background
    let attempts = 0;
    const timer = setInterval(() => {
      tryDismissDashboardSplash();
      attempts++;
      if (splashDismissed || attempts > 30) clearInterval(timer);
    }, 120);
  });
}

function captureRadialBlastVectors() {
  // Snapshot straight from each dot's EXACT last-rendered live screen position
  // (zero recomputation -> Earth explodes directly from its current rotating frame!)
  const cx = W * 0.5;
  const cy = H * 0.5;
  const halfW = W * 0.5 + 110;
  const halfH = H * 0.5 + 110;

  for (let i = 0; i < earthDots.length; i++) {
    const d = earthDots[i];
    const sx = d.lastSX;
    const sy = d.lastSY;
    const dx = sx - cx;
    const dy = sy - cy;
    const dist = Math.hypot(dx, dy);
    let ux;
    let uy;
    if (dist < 1e-3) {
      const a = Math.atan2(d.by, d.bx);
      ux = Math.cos(a);
      uy = Math.sin(a);
    } else {
      ux = dx / dist;
      uy = dy / dist;
    }

    // Exact distance from center to the nearest viewport edge/corner along ray (ux, uy)
    const tx = Math.abs(ux) > 1e-4 ? halfW / Math.abs(ux) : Infinity;
    const ty = Math.abs(uy) > 1e-4 ? halfH / Math.abs(uy) : Infinity;

    d.startX = sx;
    d.startY = sy;
    d.startR = d.lastR;
    d.startAlpha = d.lastAlpha;
    d.dirX = ux;
    d.dirY = uy;
    d.edgeDist = Math.min(tx, ty);
    d.frontAtBlast = d.lastZ >= -0.08;
  }
}

function startExplorationTransition() {
  if (transitionState !== "idle") return;
  // Lock exact radial rays directly from the current rotating frame
  captureRadialBlastVectors();
  transitionState = "warping";
  warpStart = performance.now();
  if (hudModeEl) hudModeEl.textContent = "HYPERSPACE ENGAGED";

  // Smooth Interstellar audio warp swell
  triggerWarpAudioSwell();

  // 1) Sample exact DOM glyphs to dust particles for Thanos snap effect
  captureElementToDust(heroTitleEl, 520, -0.5);
  captureElementToDust(exploreTextEl, 380, -0.25);

  // Trigger CSS mask fade on DOM text & HUD corners
  document.body.classList.add("warping");
  tryDismissDashboardSplash();

  // Trigger extra hyperspace comet burst
  spawnComet(true);
  spawnComet(true);

  // 2) Reveal center dashboard Earth smoothly at peak of ~1s warp zoom-in
  setTimeout(() => {
    warpFlashEl.classList.add("active");
    document.body.classList.add("reveal-center");
    if (isEmbedded) {
      window.parent.postMessage({ type: "gd:reveal-center" }, window.location.origin);
    } else {
      tryDismissDashboardSplash();
    }
  }, 980);

  // 3) Dissolve warp glow & float side panels smoothly in from left & right
  setTimeout(() => {
    warpFlashEl.classList.remove("active");
    document.body.classList.add("reveal-wings");
    if (isEmbedded) {
      window.parent.postMessage({ type: "gd:reveal-wings" }, window.location.origin);
    } else {
      tryDismissDashboardSplash();
    }
  }, 1340);

  // 4) Hand full pointer control to the live dashboard (zero nested iframe when embedded!)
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
  setTimeout(() => finalize(0), 2250);
}

exploreBtn.addEventListener("click", startExplorationTransition);
exploreBtn.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    startExplorationTransition();
  }
});

// ---------------------------------------------------------------------------
// 7. Render Loop (60 FPS Monochrome 3D Hologram + Comets + Snap + Warp)
// ---------------------------------------------------------------------------
let lastFrameTime = performance.now();
let cometCooldown = 2.6;

function render(now) {
  if (transitionState === "done") return;
  const dt = Math.min(0.05, (now - lastFrameTime) / 1000);
  lastFrameTime = now;
  const t = now * 0.001;

  const isWarping = transitionState === "warping";
  const warpElapsed = isWarping ? (now - warpStart) / 1000 : 0; // seconds
  const warpNorm = Math.min(1, warpElapsed / 1.05); // 0 -> 1 over ~1s hyperspace zoom

  // Clear to pure void black (transparent once center dashboard begins iris reveal)
  if (document.body.classList.contains("reveal-center")) {
    ctx.clearRect(0, 0, W, H);
  } else {
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, W, H);
  }

  const cx = W * 0.5;
  const cy = H * 0.5;
  const baseRadius = Math.min(W, H) * 0.255;
  zoomScale += (targetZoom - zoomScale) * 0.08;
  const globeRadius = baseRadius * zoomScale;

  // --- A) Deep-space starfield + hyperspace warp streaks ---
  const starOpacityScale = document.body.classList.contains("reveal-center")
    ? Math.max(0, 1 - (warpElapsed - 0.94) / 0.35)
    : 1;

  if (starOpacityScale > 0.01) {
    const warpFactor = isWarping ? Math.pow(warpNorm, 1.8) * 14 : 0;
    const parallaxX = pointerNormX * 26;
    const parallaxY = pointerNormY * 18;

    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      s.twinkle += s.twinkleSpeed;
      const speedZ = isWarping ? (0.35 + warpNorm * 3.8) * dt : 0.025 * dt;
      s.z -= speedZ;
      if (s.z <= 0.06) {
        s.z = 1.55;
        const angle = Math.random() * Math.PI * 2;
        const radius = Math.pow(Math.random(), 0.65) * 1.15;
        s.x = Math.cos(angle) * radius;
        s.y = Math.sin(angle) * radius;
      }

      const persp = 0.72 / s.z;
      const sx = W * 0.5 + s.x * W * 0.52 * persp - parallaxX * s.depth;
      const sy = H * 0.5 + s.y * H * 0.52 * persp - parallaxY * s.depth;
      const tw = 0.65 + 0.35 * Math.sin(s.twinkle);
      const alpha = Math.min(1, s.alpha * tw * (1.25 - s.z * 0.5)) * starOpacityScale;

      if (sx < -80 || sx > W + 80 || sy < -80 || sy > H + 80) continue;

      if (isWarping && warpFactor > 0.25) {
        const prevZ = s.z + 0.045 + warpNorm * 0.22;
        const prevPersp = 0.72 / prevZ;
        const px = W * 0.5 + s.x * W * 0.52 * prevPersp;
        const py = H * 0.5 + s.y * H * 0.52 * prevPersp;
        ctx.strokeStyle = `rgba(255,255,255,${alpha.toFixed(3)})`;
        ctx.lineWidth = Math.min(2.6, s.size * (0.8 + warpNorm * 1.1));
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(sx, sy);
        ctx.stroke();
      } else {
        ctx.fillStyle = `rgba(255,255,255,${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, s.size * (0.55 + persp * 0.22), 0, Math.PI * 2);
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
    c.x += c.vx * (isWarping ? 2.6 : 1);
    c.y += c.vy * (isWarping ? 2.6 : 1);
    c.life -= c.decay;
    if (c.life <= 0 || c.x < -220 || c.y > H + 220) {
      comets.splice(i, 1);
      continue;
    }
    const mag = Math.hypot(c.vx, c.vy) || 1;
    const tx = c.x - (c.vx / mag) * c.length;
    const ty = c.y - (c.vy / mag) * c.length;
    const grad = ctx.createLinearGradient(c.x, c.y, tx, ty);
    const a = c.life * starOpacityScale;
    grad.addColorStop(0, `rgba(255,255,255,${(a * 0.95).toFixed(3)})`);
    grad.addColorStop(0.22, `rgba(212,212,216,${(a * 0.45).toFixed(3)})`);
    grad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.strokeStyle = grad;
    ctx.lineWidth = c.width;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(c.x, c.y);
    ctx.lineTo(tx, ty);
    ctx.stroke();

    // Bright comet head
    ctx.fillStyle = `rgba(255,255,255,${a.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(c.x, c.y, c.width * 1.15, 0, Math.PI * 2);
    ctx.fill();
  }

  // --- C) Continuous left-to-right rotation & live telemetry ---
  if (!isWarping) {
    rotY -= SPIN_SPEED;
  }

  if (telemetryEl && !isWarping) {
    const degLon = (((-rotY * 180) / Math.PI) % 360 + 540) % 360 - 180;
    const degLat = (FIXED_ROT_X * 180) / Math.PI;
    telemetryEl.textContent = `LAT ${degLat.toFixed(2)}° · LON ${degLon.toFixed(2)}°`;
  }

  // Precompute rotation trig
  const cosY = Math.cos(rotY);
  const sinY = Math.sin(rotY);
  const cosX = Math.cos(FIXED_ROT_X);
  const sinX = Math.sin(FIXED_ROT_X);

  // Smoothly dissolve outer atmospheric halo & orbital ring instead of popping them off
  const coreFade = isWarping ? Math.max(0, 1 - warpElapsed / 0.38) : 1;

  if (coreFade > 0.01) {
    const halo = ctx.createRadialGradient(
      cx,
      cy,
      globeRadius * 0.88,
      cx,
      cy,
      globeRadius * 1.24
    );
    halo.addColorStop(0, `rgba(255,255,255,${(0.16 * coreFade).toFixed(3)})`);
    halo.addColorStop(0.28, `rgba(255,255,255,${(0.05 * coreFade).toFixed(3)})`);
    halo.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, globeRadius * 1.24, 0, Math.PI * 2);
    ctx.fill();
  }

  // --- D) Subtle Orbital Dot Ring ---
  if (coreFade > 0.01) {
    ctx.save();
    for (let i = 0; i < orbitalDots.length; i++) {
      const od = orbitalDots[i];
      od.angle += od.speed * (isWarping ? 2.5 : 1);
      const expand = isWarping ? 1 + (1 - coreFade) * 0.65 : 1;
      const rx = Math.cos(od.angle) * globeRadius * 1.26 * expand;
      const rz = Math.sin(od.angle) * globeRadius * 1.26 * expand;
      const ry = rx * 0.22 - rz * 0.14;
      const px = cx + rx;
      const py = cy + ry;
      const depthAlpha = (rz > 0 ? 0.34 : 0.1) * coreFade;
      ctx.fillStyle = `rgba(255,255,255,${Math.min(1, od.bright ? depthAlpha * 2.1 : depthAlpha).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(px, py, od.bright ? 1.55 : 0.75, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // --- E) Project 3D Halftone Dot Earth ---
  const backDots = [];
  const frontDots = [];
  const fov = globeRadius * 3.4;

  // Silky smooth center -> edge/corner radial blast curve:
  // holds exact position for 0ms, smoothly accelerates with zero snap!
  const blastT = isWarping ? Math.min(1, warpElapsed / 1.08) : 0;
  const blastEase = blastT * blastT * (0.45 + 0.55 * blastT);
  const streakRamp = isWarping ? Math.min(1, Math.max(0, (warpElapsed - 0.05) / 0.55)) : 0;

  if (isWarping) {
    for (let i = 0; i < earthDots.length; i++) {
      const d = earthDots[i];
      if (!d.frontAtBlast && !d.land) continue;
      const startDist = Math.hypot(d.startX - cx, d.startY - cy);
      const travel = Math.max(0, d.edgeDist - startDist) * blastEase * d.speedScale;
      const sx = d.startX + d.dirX * travel;
      const sy = d.startY + d.dirY * travel;
      const fade = Math.max(0, 1 - Math.pow(Math.max(0, warpElapsed - 0.28) / 0.88, 1.3));
      const alpha = d.startAlpha * fade;
      if (alpha <= 0.01 || sx < -160 || sx > W + 160 || sy < -160 || sy > H + 160) continue;
      frontDots.push({
        sx,
        sy,
        r: d.startR + blastEase * (d.land ? 1.55 : 0.7),
        alpha,
        isBlast: true,
        streak: streakRamp * streakRamp * 52 * d.speedScale,
        ux: d.dirX,
        uy: d.dirY,
      });
    }
  } else {
    for (let i = 0; i < earthDots.length; i++) {
      const d = earthDots[i];

      // Rotate base unit sphere coordinates
      const rx1 = d.bx * cosY - d.bz * sinY;
      const rz1 = d.bx * sinY + d.bz * cosY;
      const ry2 = d.by * cosX - rz1 * sinX;
      const rz2 = d.by * sinX + rz1 * cosX;

      // Traveling 3D halftone wave crest (echoes reference image's flowing dot relief!)
      const wave1 = Math.sin(d.by * 5.2 + d.bx * 2.4 - t * 1.85);
      const wave2 = Math.cos(d.bz * 4.4 - t * 1.25 + d.phase * 0.25);
      const crest = Math.max(0, wave1 * 0.65 + wave2 * 0.35 + 0.18);
      const lift = 1 + (d.land ? 0.018 : 0.0) + crest * (d.land ? 0.042 : 0.016);

      const px3 = rx1 * lift;
      const py3 = ry2 * lift;
      const pz3 = rz2 * lift;

      const zDist = fov - pz3 * globeRadius;
      if (zDist < 12) continue;
      const persp = fov / zDist;
      const sx = cx + px3 * globeRadius * persp;
      const sy = cy + py3 * globeRadius * persp;

      if (sx < -40 || sx > W + 40 || sy < -40 || sy > H + 40) continue;

      // Interactive cursor halftone ripple boost on front surface
      let cursorBoost = 0;
      if (rz2 > 0) {
        const distCursor = Math.hypot(sx - pointerScreenX, sy - pointerScreenY);
        if (distCursor < globeRadius * 0.42) {
          const waveCursor = Math.sin(distCursor / 18 - t * 6.5) * 0.5 + 0.5;
          cursorBoost = (1 - distCursor / (globeRadius * 0.42)) * (0.6 + waveCursor * 0.85);
        }
      }

      // Record exact live screen state so click-blast launches with 0.00px jump!
      d.lastSX = sx;
      d.lastSY = sy;
      d.lastZ = rz2;

      if (rz2 < 0) {
        // Subtle translucent back hemisphere ghost dots (shows hologram volume!)
        const alpha = 0.045 + (1 + rz2) * 0.055;
        const r = 0.72 * persp;
        d.lastR = r;
        d.lastAlpha = d.land ? alpha : 0;
        if (d.land) {
          backDots.push({ sx, sy, r, alpha });
        }
      } else {
        // Front hemisphere: crisp halftone dot sizing like uploaded reference!
        const facing = Math.pow(rz2, 0.72);
        const baseSize = d.land ? 1.55 : 0.78;
        const r =
          (baseSize + crest * (d.land ? 1.45 : 0.65) + cursorBoost * 1.65) *
          persp *
          (0.68 + facing * 0.48);
        const alpha = Math.min(
          1,
          (d.land ? 0.42 + facing * 0.58 : 0.09 + facing * 0.24) +
            crest * (d.land ? 0.25 : 0.16) +
            cursorBoost * 0.42
        );
        d.lastR = r;
        d.lastAlpha = alpha;
        frontDots.push({ sx, sy, r, alpha, land: d.land });
      }
    }
  }

  // Draw faint rear hologram dots
  for (let i = 0; i < backDots.length; i++) {
    const bd = backDots[i];
    ctx.fillStyle = `rgba(212,212,216,${bd.alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(bd.sx, bd.sy, bd.r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Draw pure black spherical Earth occluder core + crisp white rim arc (smooth fade on warp)
  if (coreFade > 0.01) {
    const coreGrad = ctx.createRadialGradient(
      cx - globeRadius * 0.24,
      cy - globeRadius * 0.24,
      globeRadius * 0.05,
      cx,
      cy,
      globeRadius
    );
    coreGrad.addColorStop(0, `rgba(22, 22, 24, ${(0.94 * coreFade).toFixed(3)})`);
    coreGrad.addColorStop(0.68, `rgba(5, 5, 6, ${(0.97 * coreFade).toFixed(3)})`);
    coreGrad.addColorStop(1, `rgba(0, 0, 0, ${(0.99 * coreFade).toFixed(3)})`);
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, globeRadius * 0.985, 0, Math.PI * 2);
    ctx.fill();

    // Subtle crisp white rim stroke
    ctx.strokeStyle = `rgba(255, 255, 255, ${(0.22 * coreFade).toFixed(3)})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, globeRadius * 0.99, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Draw front hologram white dots (smoothly morphing from round dots -> radial light streaks!)
  for (let i = 0; i < frontDots.length; i++) {
    const fd = frontDots[i];
    if (fd.isBlast) {
      if (fd.streak > 1.2) {
        const tailGrad = ctx.createLinearGradient(
          fd.sx - fd.ux * fd.streak,
          fd.sy - fd.uy * fd.streak,
          fd.sx,
          fd.sy
        );
        tailGrad.addColorStop(0, "rgba(255,255,255,0)");
        tailGrad.addColorStop(1, `rgba(255,255,255,${fd.alpha.toFixed(3)})`);
        ctx.strokeStyle = tailGrad;
        ctx.lineWidth = Math.max(1.0, fd.r * 0.95);
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(fd.sx - fd.ux * fd.streak, fd.sy - fd.uy * fd.streak);
        ctx.lineTo(fd.sx, fd.sy);
        ctx.stroke();
      }
      ctx.fillStyle = `rgba(255,255,255,${fd.alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(fd.sx, fd.sy, fd.r, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const shade = fd.land ? 255 : 200;
      ctx.fillStyle = `rgba(${shade},${shade},${shade},${fd.alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(fd.sx, fd.sy, fd.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // --- F) Thanos-Snap Disintegration Dust Particles ---
  for (let i = dustParticles.length - 1; i >= 0; i--) {
    const p = dustParticles[i];
    p.age += dt;
    if (p.age < p.delay) {
      ctx.fillStyle = `rgba(${p.shade},${p.shade},${p.shade},${p.alpha.toFixed(3)})`;
      ctx.fillRect(p.x, p.y, p.size, p.size);
      continue;
    }
    const localT = (p.age - p.delay) / p.life;
    if (localT >= 1) {
      dustParticles.splice(i, 1);
      continue;
    }
    p.wobble += dt * 7.5;
    p.x += p.vx * (1 + localT * 1.4);
    p.y += p.vy + Math.sin(p.wobble) * 1.1;
    const alpha = p.alpha * (1 - localT) * (1 - localT);
    const sz = Math.max(0.4, p.size * (1 - localT * 0.45));
    ctx.fillStyle = `rgba(${p.shade},${p.shade},${p.shade},${alpha.toFixed(3)})`;
    ctx.fillRect(p.x, p.y, sz, sz);
  }

  requestAnimationFrame(render);
}

requestAnimationFrame(render);
