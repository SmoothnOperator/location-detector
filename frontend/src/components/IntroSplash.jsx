import React, { useEffect, useState } from "react";
import { motion } from "framer-motion";
import DecryptedText from "./reactbits/DecryptedText.jsx";
import ShinyText from "./reactbits/ShinyText.jsx";

export default function IntroSplash({ onFinish }) {
  const [progress, setProgress] = useState(0);
  const [fading, setFading] = useState(false);

  const dismiss = () => setFading(true);

  useEffect(() => {
    const start = performance.now();
    const duration = 1200;
    let frameId;
    let endTimer;

    const tick = (now) => {
      const pct = Math.min(100, Math.round(((now - start) / duration) * 100));
      setProgress(pct);
      if (pct < 100) {
        frameId = requestAnimationFrame(tick);
      } else {
        endTimer = setTimeout(() => setFading(true), 120);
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
    const t = setTimeout(() => onFinish?.(), 320);
    return () => clearTimeout(t);
  }, [fading, onFinish]);

  useEffect(() => {
    const onKey = () => dismiss();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const statusText =
    progress < 40
      ? "INITIALIZING ENGINE"
      : progress < 85
      ? "SYNCING GLOBE"
      : "READY";

  return (
    <motion.div
      initial={{ opacity: 1 }}
      animate={{ opacity: fading ? 0 : 1 }}
      transition={{ duration: 0.3, ease: "easeInOut" }}
      onClick={dismiss}
      className="intro-splash"
      style={{ pointerEvents: fading ? "none" : "auto" }}
      role="dialog"
      aria-label="GeoDetector Intro"
    >
      <div className="intro-grid-bg" />

      <div className="intro-center">
        <motion.div
          initial={{ scale: 0.85, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ duration: 0.3 }}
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
              <path
                d="M60 42C54.2 42 49.5 46.7 49.5 52.5C49.5 60 60 72 60 72C60 72 70.5 60 70.5 52.5C70.5 46.7 65.8 42 60 42Z"
                fill="rgba(16, 185, 129, 0.2)"
                stroke="#10b981"
                strokeWidth="1.6"
                strokeLinejoin="round"
              />
              <circle cx="60" cy="52.5" r="3.5" fill="#f4f4f5" />
            </svg>
          </div>
        </motion.div>

        <div>
          <h1 className="intro-title">
            <DecryptedText text="GEODETECTOR" speed={35} maxIterations={8} />
          </h1>
          <div className="intro-subtitle">
            <ShinyText
              text="VISUAL GEOLOCATION & OSINT WORKSPACE"
              speed={3.2}
            />
          </div>
        </div>

        <div className="intro-progress-wrap">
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
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            dismiss();
          }}
          className="intro-skip-btn"
        >
          SKIP [ESC]
        </button>
      </div>
    </motion.div>
  );
}
