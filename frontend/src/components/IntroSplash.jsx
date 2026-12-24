import React, { useEffect, useState } from "react";

const BOOT_STEPS = [
  { at: 0, text: "> [SYS_INIT] Booting GEO-DETECTOR Command Kernel v2.0..." },
  { at: 26, text: "> [GEOCLIP] Linking visual coordinate encoder..." },
  { at: 54, text: "> [OSINT_GRID] Mounting global USGS & ISS layer hooks..." },
  { at: 80, text: "> [MAP_CORE] Calibrating 3D orbital viewport..." },
  { at: 100, text: "> [READY] Global visual geolocation online." },
];

export default function IntroSplash({ onFinish }) {
  const [progress, setProgress] = useState(0);
  const [fading, setFading] = useState(false);

  const dismiss = () => {
    setFading(true);
  };

  // Drive smooth boot progress (~3.0s total)
  useEffect(() => {
    const start = performance.now();
    const duration = 2900;
    let frameId;

    const tick = (now) => {
      const pct = Math.min(100, Math.round(((now - start) / duration) * 100));
      setProgress(pct);
      if (pct < 100) {
        frameId = requestAnimationFrame(tick);
      } else {
        setTimeout(() => setFading(true), 220);
      }
    };

    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, []);

  // Unmount cleanly after fade-out
  useEffect(() => {
    if (!fading) return;
    const t = setTimeout(() => onFinish?.(), 480);
    return () => clearTimeout(t);
  }, [fading, onFinish]);

  // Allow instant skip with any key
  useEffect(() => {
    const onKey = () => dismiss();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const visibleLogs = BOOT_STEPS.filter((s) => progress >= s.at);
  const currentStatus =
    progress < 30
      ? "INITIALIZING CORE..."
      : progress < 65
      ? "CALIBRATING GEOCLIP ENGINE..."
      : progress < 100
      ? "SYNCING GLOBAL GRID..."
      : "SYSTEM ONLINE";

  return (
    <div
      onClick={dismiss}
      className={`intro-splash ${fading ? "intro-splash-fade" : ""}`}
      role="dialog"
      aria-label="Geo-Detector Intro"
    >
      <div className="intro-grid-bg" />

      <div className="intro-center">
        {/* Holographic Spinning Logo Emblem */}
        <div className="intro-logo-wrap">
          <div className="intro-ring-outer" />
          <div className="intro-ring-inner" />
          <div className="intro-radar-sweep" />

          <div className="intro-core">
            <svg
              className="intro-svg"
              viewBox="0 0 120 120"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              {/* Outer hexagonal tactical frame */}
              <polygon
                points="60,8 106,34 106,86 60,112 14,86 14,34"
                stroke="var(--accent)"
                strokeWidth="2"
                strokeOpacity="0.85"
                fill="rgba(0, 240, 255, 0.05)"
              />
              {/* Globe outline */}
              <circle
                cx="60"
                cy="60"
                r="30"
                stroke="var(--accent)"
                strokeWidth="2"
              />
              {/* Latitude & longitude ellipses */}
              <ellipse
                cx="60"
                cy="60"
                rx="14"
                ry="30"
                stroke="var(--green)"
                strokeWidth="1.3"
                strokeDasharray="4 3"
              />
              <ellipse
                cx="60"
                cy="60"
                rx="30"
                ry="11"
                stroke="var(--accent)"
                strokeWidth="1.2"
                strokeOpacity="0.65"
              />
              {/* Crosshair ticks */}
              <path
                d="M60 18V30M60 90V102M18 60H30M90 60H102"
                stroke="var(--accent)"
                strokeWidth="2"
                strokeLinecap="round"
              />
              {/* Glowing target GPS pin center */}
              <path
                d="M60 41C53.4 41 48 46.4 48 53C48 61.5 60 75 60 75C60 75 72 61.5 72 53C72 46.4 66.6 41 60 41Z"
                fill="rgba(0, 255, 136, 0.22)"
                stroke="var(--green)"
                strokeWidth="2"
                strokeLinejoin="round"
              />
              <circle cx="60" cy="53" r="4.5" fill="var(--accent)" />
              {/* Corner telemetry nodes */}
              <circle cx="60" cy="8" r="2.8" fill="var(--green)" />
              <circle cx="106" cy="34" r="2.5" fill="var(--gold)" />
              <circle cx="14" cy="86" r="2.5" fill="var(--purple)" />
            </svg>
          </div>
        </div>

        {/* Title & Subtitle */}
        <div className="intro-title-block">
          <h1 className="intro-title">GEO-DETECTOR</h1>
          <div className="intro-subtitle">
            GLOBAL VISUAL GEOLOCATION // OSINT COMMAND GRID
          </div>
        </div>

        {/* Progress Bar */}
        <div className="intro-progress-wrap">
          <div className="intro-progress-track">
            <div
              className="intro-progress-fill"
              style={{ width: `${progress}%` }}
            />
          </div>
          <div className="intro-progress-meta">
            <span>{currentStatus}</span>
            <span>{progress}%</span>
          </div>
        </div>

        {/* Boot Log Box */}
        <div className="intro-log-box">
          {visibleLogs.slice(-3).map((step, i, arr) => (
            <div
              key={step.at}
              className={
                i === arr.length - 1 ? "intro-log-active" : "intro-log-dim"
              }
            >
              {step.text}
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            dismiss();
          }}
          className="intro-skip-btn"
        >
          CLICK ANYWHERE OR PRESS ANY KEY TO SKIP [ESC]
        </button>
      </div>
    </div>
  );
}
