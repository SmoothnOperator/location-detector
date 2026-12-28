"use client";

import React, { useEffect, useRef } from "react";

interface LiteParticles2DProps {
  colors?: string[];
  count?: number;
  speed?: number;
  connections?: boolean;
  connectionDistance?: number;
  driftUp?: boolean;
  parallax?: boolean;
  className?: string;
}

function makeRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Zero-WebGL 2D Canvas particle layer matching the visual look of <Particles />
 * (twinkling dots, soft parallax, optional constellation lines) without creating
 * extra WebGL contexts that stall integrated / low-config GPUs.
 */
export default function LiteParticles2D({
  colors = ["#f4f4f5", "#a1a1aa", "#71717a"],
  count = 55,
  speed = 0.14,
  connections = false,
  connectionDistance = 85,
  driftUp = false,
  parallax = true,
  className = "",
}: LiteParticles2DProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const colorsKey = colors.join(",");

  useEffect(() => {
    const canvas = canvasRef.current;
    const parent = canvas?.parentElement;
    if (!canvas || !parent) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const palette = colorsKey ? colorsKey.split(",") : ["#f4f4f5"];
    const rng = makeRng(4241 + count * 17 + (connections ? 911 : 0));
    const maxConnDistSq = connectionDistance * connectionDistance;

    let width = 1;
    let height = 1;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.25);

    const particles = Array.from({ length: count }, (_, i) => ({
      x: rng(),
      y: rng(),
      vx: (rng() - 0.5) * speed * 0.0012,
      vy: driftUp ? -(0.35 + rng() * 0.65) * speed * 0.0024 : (rng() - 0.5) * speed * 0.0012,
      r: 0.8 + rng() * 1.65,
      color: palette[i % palette.length],
      phase: rng() * Math.PI * 2,
      twinkleSpeed: 0.9 + rng() * 1.6,
      alphaBase: 0.35 + rng() * 0.45,
    }));

    const resize = () => {
      const rect = parent.getBoundingClientRect();
      width = Math.max(1, Math.floor(rect.width));
      height = Math.max(1, Math.floor(rect.height));
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const ro = new ResizeObserver(resize);
    ro.observe(parent);

    let mx = 0;
    let my = 0;
    const onPointerMove = (e: PointerEvent) => {
      if (!parallax || !window.innerWidth || !window.innerHeight) return;
      mx = (e.clientX / window.innerWidth - 0.5) * 2;
      my = (e.clientY / window.innerHeight - 0.5) * 2;
    };
    if (parallax) {
      window.addEventListener("pointermove", onPointerMove, { passive: true });
    }

    let rafId = 0;
    let lastDraw = 0;
    const frameIntervalMs = 34; // ~30 FPS cap keeps particles silky with low CPU cost

    const render = (now: number) => {
      if (!document.hidden && now - lastDraw >= frameIntervalMs) {
        const dt = lastDraw ? Math.min(80, now - lastDraw) : 34;
        lastDraw = now;
        const t = now * 0.001;
        const pxShift = parallax ? -mx * 10 : 0;
        const pyShift = parallax ? -my * 10 : 0;

        ctx.clearRect(0, 0, width, height);

        const coords: { x: number; y: number; a: number; r: number; color: string }[] = [];
        for (const p of particles) {
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          if (p.x < -0.02) p.x += 1.04;
          else if (p.x > 1.02) p.x -= 1.04;
          if (p.y < -0.02) p.y += 1.04;
          else if (p.y > 1.02) p.y -= 1.04;

          const x = p.x * width + pxShift * (0.4 + p.r * 0.25);
          const y = p.y * height + pyShift * (0.4 + p.r * 0.25);
          const a = p.alphaBase * (0.62 + 0.38 * Math.sin(t * p.twinkleSpeed + p.phase));
          coords.push({ x, y, a, r: p.r, color: p.color });
        }

        if (connections) {
          ctx.lineWidth = 0.7;
          for (let i = 0; i < coords.length; i++) {
            const a = coords[i];
            for (let j = i + 1; j < coords.length; j++) {
              const b = coords[j];
              const dx = a.x - b.x;
              const dy = a.y - b.y;
              const dSq = dx * dx + dy * dy;
              if (dSq < maxConnDistSq) {
                const lineAlpha = (1 - Math.sqrt(dSq) / connectionDistance) * 0.22;
                ctx.strokeStyle = `rgba(148, 163, 184, ${lineAlpha.toFixed(3)})`;
                ctx.beginPath();
                ctx.moveTo(a.x, a.y);
                ctx.lineTo(b.x, b.y);
                ctx.stroke();
              }
            }
          }
        }

        for (const c of coords) {
          ctx.globalAlpha = c.a;
          ctx.fillStyle = c.color;
          ctx.beginPath();
          ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      if (parallax) {
        window.removeEventListener("pointermove", onPointerMove);
      }
    };
  }, [colorsKey, count, speed, connections, connectionDistance, driftUp, parallax]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none block h-full w-full ${className}`}
    />
  );
}
