"use client";

import React from "react";
import Particles from "./reactbits/Particles.jsx";

export default function SpaceBackdrop() {
  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#06070a]">
      <div className="space-dot-grid" />
      <div className="space-nebula space-nebula-sky" />
      <div className="space-nebula space-nebula-emerald" />
      <div className="absolute inset-0 opacity-60">
        <Particles
          particleColors={["#ffffff", "#bae6fd", "#a7f3d0"]}
          particleCount={95}
          particleSpread={12}
          speed={0.06}
          particleBaseSize={58}
          glow={0.45}
          twinkle={0.45}
          connections={false}
          moveParticlesOnHover
          hoverEffect="parallax"
          pixelRatio={1}
          style={undefined}
        />
      </div>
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
            r="272"
            stroke="rgba(56,189,248,0.12)"
            strokeWidth="1"
            strokeDasharray="6 10"
          />
          <circle
            cx="300"
            cy="300"
            r="242"
            stroke="rgba(16,185,129,0.09)"
            strokeWidth="1"
          />
        </svg>
      </div>
    </div>
  );
}
