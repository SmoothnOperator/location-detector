"use client";

import React, { useEffect, useState } from "react";
import { motion } from "framer-motion";
import DecryptedText from "./reactbits/DecryptedText.jsx";
import ShinyText from "./reactbits/ShinyText.jsx";
import LightTunnel from "./reactbits/LightTunnel.jsx";
import AsciiStream from "./reactbits/AsciiStream.jsx";
import ParticleRays from "./reactbits/ParticleRays.jsx";

interface IntroSplashProps {
  onFinish?: () => void;
}

export default function IntroSplash({ onFinish }: IntroSplashProps) {
  const [progress, setProgress] = useState(0);
  const [fading, setFading] = useState(false);

  const dismiss = () => setFading(true);

  useEffect(() => {
    const start = performance.now();
    const duration = 2600;
    let frameId = 0;
    let endTimer: ReturnType<typeof setTimeout> | undefined;

    const tick = (now: number) => {
      const pct = Math.min(100, Math.round(((now - start) / duration) * 100));
      setProgress(pct);
      if (pct < 100) {
        frameId = requestAnimationFrame(tick);
      } else {
        endTimer = setTimeout(() => setFading(true), 160);
      }
    };

    frameId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frameId);
      if (endTimer) clearTimeout(endTimer);
    };
  }, []);

  useEffect(() => {
    if (!fading) return;
    const t = setTimeout(() => onFinish?.(), 400);
    return () => clearTimeout(t);
  }, [fading, onFinish]);

  useEffect(() => {
    const onKey = () => dismiss();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const statusText =
    progress < 35
      ? "INITIALIZING ENGINE"
      : progress < 75
      ? "LOADING MAPLIBRE GLOBE"
      : progress < 100
      ? "SYNCING OSINT FEEDS"
      : "READY";

  return (
    <motion.div
      initial={{ opacity: 1 }}
      animate={{ opacity: fading ? 0 : 1, scale: fading ? 1.03 : 1 }}
      transition={{ duration: 0.4, ease: "easeInOut" }}
      onClick={dismiss}
      className="intro-splash"
      style={{ pointerEvents: fading ? "none" : "auto" }}
      role="dialog"
      aria-label="GeoDetector Intro"
    >
      <div className="intro-grid-bg" />

      <div className="pointer-events-none absolute inset-0">
        <AsciiStream
          color="#38bdf8"
          highlightColor="#10b981"
          fontSize={13}
          speed={1}
          density={0.65}
          opacity={0.34}
        />
      </div>

      <div
        className="pointer-events-none absolute inset-0"
        style={{ mixBlendMode: "screen", opacity: 0.85 }}
      >
        <ParticleRays
          color="#38bdf8"
          particleColor="#10b981"
          angle={0}
          spread={1.15}
          particleCount={4500}
          sparkle={1}
          rippleStrength={1}
          intro={true}
          style={undefined}
        />
      </div>

      <div className="pointer-events-none absolute inset-0 opacity-85">
        <LightTunnel
          cableColor="#ffffff"
          pulseColor="#ffffff"
          cableCount={56}
          pulseDensity={0.5}
          flowDirection="inward"
          mouseInteraction
          clickSurge
          tunnelColor="#ffffff"
          tunnelOpacity={0}
          speed={0.1}
          pulseSpeed={2}
          pulseLength={0.28}
          pulseBlend={0.6}
          pulseWidth={1}
          thickness={0.35}
          rimWidth={0.15}
          waviness={0.3}
          sway={0.5}
          bend={0.4}
          glow={1}
          size={1}
          fadeNear={0.5}
          fadeFar={2}
          brightness={1}
          colorVariance
          grain={false}
          mouseStrength={0.1}
          intro
          lightMode={false}
          dpr={undefined}
          style={undefined}
        />
      </div>

      <div className="intro-center">
        <motion.div
          initial={{ scale: 0.72, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: "spring", stiffness: 180, damping: 18 }}
          className="intro-logo-wrap"
        >
          <div className="intro-ring-outer" />
          <div className="intro-ring-inner" />
          <div className="intro-core">
            <svg
              className="intro-svg"
              viewBox="0 0 120 120"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <polygon
                points="60,10 104,35 104,85 60,110 16,85 16,35"
                stroke="#3f3f46"
                strokeWidth="1.5"
                fill="rgba(24, 24, 27, 0.5)"
              />
              <circle cx="60" cy="60" r="28" stroke="#f4f4f5" strokeWidth="1.5" />
              <ellipse cx="60" cy="60" rx="13" ry="28" stroke="#71717a" strokeWidth="1" />
              <ellipse cx="60" cy="60" rx="28" ry="10" stroke="#71717a" strokeWidth="1" />
              <path
                d="M60 22V32M60 88V98M22 60H32M88 60H98"
                stroke="#38bdf8"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
              <motion.path
                initial={{ pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: 0.9, delay: 0.15, ease: "easeOut" }}
                d="M60 42C54.2 42 49.5 46.7 49.5 52.5C49.5 60 60 72 60 72C60 72 70.5 60 70.5 52.5C70.5 46.7 65.8 42 60 42Z"
                fill="rgba(16, 185, 129, 0.2)"
                stroke="#10b981"
                strokeWidth="1.6"
                strokeLinejoin="round"
              />
              <motion.circle
                initial={{ scale: 0 }}
                animate={{ scale: [0, 1.3, 1] }}
                transition={{ duration: 0.5, delay: 0.5 }}
                cx="60"
                cy="52.5"
                r="3.5"
                fill="#f4f4f5"
              />
            </svg>
          </div>
        </motion.div>

        <motion.div
          initial={{ y: 14, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ duration: 0.45, delay: 0.18 }}
        >
          <h1 className="intro-title">
            <DecryptedText text="GEODETECTOR" speed={42} maxIterations={12} />
          </h1>
          <div className="intro-subtitle">
            <ShinyText
              text="OSIRIS-STYLE NEXT.JS & MAPLIBRE PLATFORM"
              speed={3.2}
            />
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.3 }}
          className="intro-progress-wrap"
        >
          <div className="intro-progress-track">
            <div
              className="intro-progress-fill"
              style={{ width: `${progress}%` }}
            />
          </div>
          <div className="intro-progress-meta">
            <span>{statusText}</span>
            <span>{progress}%</span>
          </div>
        </motion.div>

        <motion.button
          whileHover={{ scale: 1.04 }}
          whileTap={{ scale: 0.96 }}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            dismiss();
          }}
          className="intro-skip-btn"
        >
          SKIP [ESC]
        </motion.button>
      </div>
    </motion.div>
  );
}
