import React, { useEffect, useRef } from "react";

const GLYPHS = "0123456789ABCDEFNSEW°.:+-/*#@";

/**
 * Custom open-source AsciiStream canvas backdrop for IntroSplash.
 * Renders crisp drifting ASCII coordinate/telemetry streams with glowing lead glyphs.
 * Disposes cleanly when unmounted so the main 3D globe uses 0% background CPU/GPU.
 */
export default function AsciiStream({
  color = "#38bdf8",
  highlightColor = "#10b981",
  fontSize = 13,
  speed = 1,
  density = 0.72,
  opacity = 0.32,
  className = "",
}) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");

    let width = 0;
    let height = 0;
    let cols = 0;
    let drops = [];
    let speeds = [];
    let rafId;
    let last = performance.now();

    const resize = () => {
      const parent = canvas.parentElement;
      width = parent ? parent.clientWidth : window.innerWidth;
      height = parent ? parent.clientHeight : window.innerHeight;
      canvas.width = width;
      canvas.height = height;
      cols = Math.max(8, Math.floor(width / fontSize));
      drops = Array.from({ length: cols }, () => Math.random() * (height / fontSize));
      speeds = Array.from({ length: cols }, () => 0.45 + Math.random() * 1.15);
    };

    resize();
    window.addEventListener("resize", resize);

    ctx.font = `${fontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;

    const draw = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;

      // Soft trail fade
      ctx.fillStyle = "rgba(9, 9, 11, 0.16)";
      ctx.fillRect(0, 0, width, height);

      ctx.font = `${fontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;

      for (let i = 0; i < cols; i++) {
        // Sparse columns based on density
        if ((i * 37) % 100 > density * 100) continue;

        const x = i * fontSize;
        const y = drops[i] * fontSize;
        const ch = GLYPHS[Math.floor(Math.random() * GLYPHS.length)];

        // Glowing lead glyph
        ctx.globalAlpha = Math.min(1, opacity * 1.85);
        ctx.fillStyle = i % 5 === 0 ? highlightColor : color;
        ctx.fillText(ch, x, y);

        // Trailing muted glyph
        const trail = GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
        ctx.globalAlpha = opacity * 0.6;
        ctx.fillStyle = color;
        ctx.fillText(trail, x, y - fontSize);

        drops[i] += dt * speeds[i] * 8.5 * speed;
        if (y > height + fontSize * 2 && Math.random() > 0.94) {
          drops[i] = -Math.random() * 8;
        }
      }

      ctx.globalAlpha = 1;
      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
    };
  }, [color, highlightColor, fontSize, speed, density, opacity]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none block h-full w-full ${className}`}
    />
  );
}
