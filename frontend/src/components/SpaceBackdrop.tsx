"use client";

import React, { useEffect, useRef } from "react";
import type { ResolvedPerf } from "@/lib/perfMode";
import Particles from "./reactbits/Particles.jsx";

function createRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function drawStaticGalaxy(width: number, height: number): HTMLCanvasElement {
  const off = document.createElement("canvas");
  off.width = width;
  off.height = height;
  const ctx = off.getContext("2d");
  if (!ctx) return off;

  const rng = createRng(42069);

  // 1. Deep void radial vignette
  const bg = ctx.createRadialGradient(
    width * 0.52,
    height * 0.48,
    0,
    width * 0.5,
    height * 0.5,
    Math.hypot(width, height) * 0.65
  );
  bg.addColorStop(0, "#0b0b10");
  bg.addColorStop(0.55, "#050508");
  bg.addColorStop(1, "#020203");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // 2. Diagonal Milky Way galaxy band (bottom-left -> top-right)
  ctx.save();
  ctx.translate(width * 0.54, height * 0.46);
  ctx.rotate(-0.46);
  const bandLen = Math.hypot(width, height) * 1.15;
  const bandH = Math.min(width, height) * 0.44;

  const mwGlow = ctx.createRadialGradient(0, 0, 0, 0, 0, bandLen * 0.48);
  mwGlow.addColorStop(0, "rgba(228, 228, 231, 0.24)");
  mwGlow.addColorStop(0.26, "rgba(161, 161, 170, 0.14)");
  mwGlow.addColorStop(0.58, "rgba(113, 113, 122, 0.07)");
  mwGlow.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.scale(1, bandH / (bandLen * 0.48));
  ctx.fillStyle = mwGlow;
  ctx.beginPath();
  ctx.arc(0, 0, bandLen * 0.48, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Secondary wispy monochrome nebula pockets along the galactic plane
  const pockets = [
    { x: 0.38, y: 0.68, r: 0.24, c: "rgba(161, 161, 170, 0.11)" },
    { x: 0.52, y: 0.48, r: 0.22, c: "rgba(228, 228, 231, 0.12)" },
    { x: 0.64, y: 0.26, r: 0.2, c: "rgba(186, 200, 224, 0.11)" },
    { x: 0.32, y: 0.22, r: 0.17, c: "rgba(148, 163, 184, 0.09)" },
  ];
  for (const p of pockets) {
    const px = width * p.x;
    const py = height * p.y;
    const pr = Math.max(width, height) * p.r;
    const g = ctx.createRadialGradient(px, py, 0, px, py, pr);
    g.addColorStop(0, p.c);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, Math.PI * 2);
    ctx.fill();
  }

  // Dark cosmic dust lane cutting delicately through Milky Way core
  ctx.save();
  ctx.translate(width * 0.54, height * 0.46);
  ctx.rotate(-0.46);
  const dust = ctx.createLinearGradient(0, -32, 0, 32);
  dust.addColorStop(0, "rgba(0,0,0,0)");
  dust.addColorStop(0.5, "rgba(2,2,4,0.34)");
  dust.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = dust;
  ctx.fillRect(-bandLen * 0.48, -32, bandLen * 0.96, 64);
  ctx.restore();

  // 3. Distant tilted spiral galaxy cleanly visible in the upper-right sky lane
  const gx = width * 0.62;
  const gy = height * 0.16;
  const gScale = Math.min(width, height) * 0.11;
  ctx.save();
  ctx.translate(gx, gy);
  ctx.rotate(-0.32);
  ctx.scale(1, 0.42);
  const core = ctx.createRadialGradient(0, 0, 0, 0, 0, gScale * 0.95);
  core.addColorStop(0, "rgba(255, 255, 255, 0.85)");
  core.addColorStop(0.2, "rgba(228, 228, 231, 0.38)");
  core.addColorStop(0.55, "rgba(148, 163, 184, 0.16)");
  core.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(0, 0, gScale * 0.95, 0, Math.PI * 2);
  ctx.fill();

  for (let arm = 0; arm < 2; arm++) {
    const baseAngle = arm * Math.PI;
    for (let i = 0; i < 160; i++) {
      const t = i / 160;
      const r = t * gScale * 1.25;
      const angle = baseAngle + t * 4.4 + (rng() - 0.5) * (0.4 + t * 0.55);
      const sx = Math.cos(angle) * r;
      const sy = Math.sin(angle) * r;
      const alpha = (1 - t) * 0.78 * (0.5 + rng() * 0.5);
      const size = rng() < 0.18 ? 1.5 : 0.85;
      ctx.fillStyle = `rgba(244, 244, 245, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, size, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  // 4. Concentrated Milky Way micro-star cluster along the diagonal axis
  const cosR = Math.cos(-0.46);
  const sinR = Math.sin(-0.46);
  const cx = width * 0.54;
  const cy = height * 0.46;
  for (let i = 0; i < 650; i++) {
    const u = (rng() - 0.5) * bandLen * 0.95;
    // Gaussian-like spread perpendicular to galactic plane
    const spread = ((rng() + rng() + rng()) / 3 - 0.5) * bandH * 1.15;
    const x = cx + u * cosR - spread * sinR;
    const y = cy + u * sinR + spread * cosR;
    if (x < 0 || x > width || y < 0 || y > height) continue;
    const r = rng() < 0.08 ? 1.2 : 0.55 + rng() * 0.45;
    const alpha = 0.16 + rng() * 0.45;
    ctx.fillStyle =
      rng() < 0.7
        ? `rgba(244, 244, 245, ${alpha.toFixed(3)})`
        : `rgba(186, 200, 224, ${alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // 5. Crisp full-sky background stars with subtle diffraction crosses on brightest ones
  const tints = [
    "255,255,255",
    "228,228,231",
    "203,213,225",
    "226,232,240",
    "245,240,225",
  ];
  for (let i = 0; i < 360; i++) {
    const x = rng() * width;
    const y = rng() * height;
    const bright = rng() > 0.97;
    const r = bright ? 1.6 + rng() * 0.9 : 0.5 + rng() * 0.95;
    const alpha = bright ? 0.85 + rng() * 0.15 : 0.28 + rng() * 0.55;
    const tint = tints[Math.floor(rng() * tints.length)];

    if (bright) {
      const glow = ctx.createRadialGradient(x, y, 0, x, y, r * 4.5);
      glow.addColorStop(0, `rgba(${tint}, 0.55)`);
      glow.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(x, y, r * 4.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = `rgba(${tint}, 0.35)`;
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(x - r * 3.8, y);
      ctx.lineTo(x + r * 3.8, y);
      ctx.moveTo(x, y - r * 3.8);
      ctx.lineTo(x, y + r * 3.8);
      ctx.stroke();
    }

    ctx.fillStyle = `rgba(${tint}, ${alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  return off;
}

export default function SpaceBackdrop({
  lowPower = false,
  perfTier,
}: {
  lowPower?: boolean;
  perfTier?: ResolvedPerf;
}) {
  const tier: ResolvedPerf = perfTier ?? (lowPower ? "lite" : "full");
  const isLite = tier === "lite";
  const isFull = tier === "full";
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = isLite ? 1 : tier === "balanced" ? Math.min(window.devicePixelRatio || 1, 1.25) : Math.min(window.devicePixelRatio || 1, 1.5);
    let width = 0;
    let height = 0;
    let staticLayer: HTMLCanvasElement | null = null;
    let rafId = 0;

    const rng = createRng(9917);
    const twinklers = isLite
      ? []
      : Array.from({ length: isFull ? 64 : 28 }, () => ({
          nx: rng(),
          ny: rng(),
          r: 0.9 + rng() * 1.25,
          phase: rng() * Math.PI * 2,
          speed: 0.7 + rng() * 1.6,
        }));

    const resize = () => {
      const nextW = window.innerWidth;
      const nextH = window.innerHeight;
      if (nextW < 2 || nextH < 2) {
        width = 0;
        height = 0;
        staticLayer = null;
        return;
      }
      width = nextW;
      height = nextH;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      staticLayer = drawStaticGalaxy(width, height);
      // Paint static frame immediately (and stop completely in lowPower mode: 0% ongoing CPU/GPU!)
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(staticLayer, 0, 0, width, height);
    };
    resize();
    window.addEventListener("resize", resize);

    if (isLite) {
      return () => {
        window.removeEventListener("resize", resize);
      };
    }

    let lastDraw = 0;
    const frameGapMs = isFull ? 80 : 140;
    const draw = (now: number) => {
      if (width < 2 || height < 2 || !staticLayer || staticLayer.width < 1 || staticLayer.height < 1) {
        resize();
        rafId = requestAnimationFrame(draw);
        return;
      }
      // Pause twinkling completely while tab is hidden; throttle by tier otherwise
      if (!document.hidden && now - lastDraw >= frameGapMs) {
        lastDraw = now;
        const t = now * 0.001;
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(staticLayer, 0, 0, width, height);

        for (const s of twinklers) {
          const a = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(t * s.speed + s.phase));
          ctx.fillStyle = `rgba(255, 255, 255, ${a.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(s.nx * width, s.ny * height, s.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
    };
  }, [isLite, isFull, tier]);

  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#030306]">
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      {isFull && (
        <>
          <div className="space-dot-grid opacity-25" />
          <div className="absolute inset-0 opacity-45">
            <Particles
              particleColors={["#f4f4f5", "#a1a1aa", "#71717a"]}
              particleCount={55}
              particleSpread={12}
              speed={0.04}
              particleBaseSize={48}
              glow={0.3}
              twinkle={0.45}
              connections={false}
              moveParticlesOnHover
              hoverEffect="parallax"
              pixelRatio={1}
              style={undefined}
            />
          </div>
          <div className="space-reticle-wrap opacity-55">
            <svg
              className="space-reticle-svg"
              viewBox="0 0 600 600"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <circle
                cx="300"
                cy="300"
                r="272"
                stroke="rgba(161,161,170,0.12)"
                strokeWidth="1"
                strokeDasharray="6 10"
              />
              <circle
                cx="300"
                cy="300"
                r="242"
                stroke="rgba(113,113,122,0.08)"
                strokeWidth="1"
              />
            </svg>
          </div>
        </>
      )}
    </div>
  );
}
