import React, { useEffect, useRef } from "react";
import Particles from "./reactbits/Particles.jsx";

/**
 * Animated deep-space tactical backdrop rendered behind the transparent 3D globe:
 * - Subtle dot-grid vignette
 * - Slow-drifting aurora/nebula glows (pure CSS)
 * - Rotating orbital reticle with compass degree ticks (pure SVG/CSS)
 * - Twinkling React Bits <Particles /> starfield with parallax
 * - Occasional shooting star / comet trails (lightweight 2D canvas)
 */
export default function SpaceBackdrop() {
  const canvasRef = useRef(null);

  // Occasional shooting star / comet trails (very cheap 2D canvas)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");

    let width = 0;
    let height = 0;
    let rafId;
    let nextSpawn = performance.now() + 1400;
    const meteors = [];

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = width;
      canvas.height = height;
    };
    resize();
    window.addEventListener("resize", resize);

    const draw = (now) => {
      ctx.clearRect(0, 0, width, height);

      if (now >= nextSpawn && meteors.length < 3) {
        meteors.push({
          x: Math.random() * width * 0.85,
          y: Math.random() * height * 0.45,
          vx: 380 + Math.random() * 260,
          vy: 170 + Math.random() * 140,
          len: 75 + Math.random() * 90,
          life: 0,
          maxLife: 0.75 + Math.random() * 0.45,
        });
        nextSpawn = now + 2200 + Math.random() * 2800;
      }

      for (let i = meteors.length - 1; i >= 0; i--) {
        const m = meteors[i];
        m.life += 1 / 60;
        if (m.life >= m.maxLife) {
          meteors.splice(i, 1);
          continue;
        }
        const progress = m.life / m.maxLife;
        const alpha = Math.sin(progress * Math.PI) * 0.75;
        const x = m.x + m.vx * m.life;
        const y = m.y + m.vy * m.life;
        const mag = Math.hypot(m.vx, m.vy);
        const tx = x - (m.vx / mag) * m.len;
        const ty = y - (m.vy / mag) * m.len;

        const grad = ctx.createLinearGradient(x, y, tx, ty);
        grad.addColorStop(0, `rgba(224, 242, 254, ${alpha})`);
        grad.addColorStop(0.35, `rgba(56, 189, 248, ${alpha * 0.65})`);
        grad.addColorStop(1, "rgba(16, 185, 129, 0)");

        ctx.strokeStyle = grad;
        ctx.lineWidth = 1.6;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(tx, ty);
        ctx.stroke();
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
    };
  }, []);

  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#06070a]">
      {/* 1. Subtle tactical dot-grid vignette */}
      <div className="space-dot-grid" />

      {/* 2. Slow-drifting Aurora / Nebula glow clouds */}
      <div className="space-nebula space-nebula-sky" />
      <div className="space-nebula space-nebula-emerald" />
      <div className="space-nebula space-nebula-violet" />

      {/* 3. Twinkling parallax starfield (React Bits Particles) */}
      <div className="absolute inset-0 opacity-75">
        <Particles
          particleColors={["#ffffff", "#bae6fd", "#a7f3d0"]}
          particleCount={130}
          particleSpread={12}
          speed={0.07}
          particleBaseSize={65}
          glow={0.55}
          twinkle={0.55}
          connections={false}
          moveParticlesOnHover
          hoverEffect="parallax"
          pixelRatio={1}
        />
      </div>

      {/* 4. Occasional shooting stars / comet trails */}
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />

      {/* 5. Rotating orbital reticle & compass ticks behind Earth */}
      <div className="space-reticle-wrap">
        <svg
          className="space-reticle-svg"
          viewBox="0 0 600 600"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <circle
            cx="300"
            cy="300"
            r="270"
            stroke="rgba(56,189,248,0.16)"
            strokeWidth="1"
            strokeDasharray="6 10"
          />
          <circle
            cx="300"
            cy="300"
            r="242"
            stroke="rgba(16,185,129,0.12)"
            strokeWidth="1"
          />
          {/* Compass degree ticks */}
          <path
            d="M300 20V40M300 560V580M20 300H40M560 300H580"
            stroke="rgba(56,189,248,0.38)"
            strokeWidth="1.5"
          />
          <text
            x="300"
            y="14"
            textAnchor="middle"
            fill="rgba(148,163,184,0.4)"
            fontSize="10"
            fontFamily="ui-monospace, monospace"
          >
            000°
          </text>
          <text
            x="588"
            y="304"
            textAnchor="middle"
            fill="rgba(148,163,184,0.4)"
            fontSize="10"
            fontFamily="ui-monospace, monospace"
          >
            090°
          </text>
          <text
            x="300"
            y="596"
            textAnchor="middle"
            fill="rgba(148,163,184,0.4)"
            fontSize="10"
            fontFamily="ui-monospace, monospace"
          >
            180°
          </text>
          <text
            x="12"
            y="304"
            textAnchor="middle"
            fill="rgba(148,163,184,0.4)"
            fontSize="10"
            fontFamily="ui-monospace, monospace"
          >
            270°
          </text>
        </svg>
        <div className="space-radar-sweep" />
      </div>
    </div>
  );
}
