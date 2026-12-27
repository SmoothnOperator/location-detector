"use client";

import React, { useEffect, useState } from "react";
import dynamic from "next/dynamic";

const OsirisWorkspace = dynamic(() => import("@/components/OsirisWorkspace"), {
  ssr: false,
  loading: () => (
    <div className="flex h-screen w-screen items-center justify-center bg-black font-mono text-xs tracking-widest text-zinc-500">
      INITIALIZING MAPLIBRE OSINT ENGINE...
    </div>
  ),
});

type Phase = "landing" | "reveal-center" | "reveal-wings" | "live";

export default function LandingGate() {
  const [phase, setPhase] = useState<Phase>("landing");
  const [homeSrc, setHomeSrc] = useState<string>("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const skipForDeepLink =
      (params.has("lat") && params.has("lng")) ||
      params.has("layers") ||
      params.get("dashboard") === "1";

    if (skipForDeepLink) {
      setPhase("live");
      return;
    }

    const cleanPath = window.location.pathname.endsWith("/")
      ? window.location.pathname
      : `${window.location.pathname}/`;
    setHomeSrc(`${cleanPath}home/?embedded=1`);
  }, []);

  useEffect(() => {
    if (phase === "live") return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const type = event.data?.type;
      if (type === "gd:reveal-center") {
        setPhase("reveal-center");
      } else if (type === "gd:reveal-wings") {
        setPhase("reveal-wings");
      } else if (type === "gd:done") {
        setPhase("live");
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [phase]);

  const isLanding = phase === "landing";
  const isCenter = phase === "reveal-center";
  const isWings = phase === "reveal-wings";
  const isLive = phase === "live";

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-black">
      {/* Live dashboard pre-mounted underneath (zero IntroSplash replay!) */}
      <div
        style={{
          position: "fixed",
          inset: 0,
          zIndex: isLive ? 20 : 1,
          transform: isLanding ? "scale(0.42)" : "scale(1)",
          transformOrigin: "center center",
          clipPath: isLanding
            ? "circle(0% at 50% 50%)"
            : isCenter
            ? "circle(36% at 50% 50%)"
            : "circle(150% at 50% 50%)",
          opacity: isLanding ? 0 : 1,
          pointerEvents: isLive ? "auto" : "none",
          transition: isLive
            ? "none"
            : "opacity 0.68s cubic-bezier(0.22, 1, 0.36, 1), transform 1.15s cubic-bezier(0.16, 1, 0.3, 1), clip-path 1.05s cubic-bezier(0.16, 1, 0.3, 1)",
          willChange: isLive ? "auto" : "transform, opacity, clip-path",
        }}
      >
        <OsirisWorkspace skipIntro />
      </div>

      {/* Monochrome side-wing reveal curtains */}
      {!isLive && (
        <div
          aria-hidden="true"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 30,
            pointerEvents: "none",
            opacity: isCenter ? 1 : 0,
            transition: isWings ? "opacity 0.65s ease 0.18s" : "opacity 0.35s ease",
          }}
        >
          <div
            style={{
              position: "absolute",
              top: 0,
              bottom: 0,
              left: 0,
              width: "31%",
              background:
                "linear-gradient(90deg, rgba(0,0,0,0.96) 0%, rgba(10,10,10,0.82) 72%, rgba(0,0,0,0) 100%)",
              borderRight: "1px solid rgba(255,255,255,0.18)",
              transform: isWings ? "translateX(-105%)" : "translateX(0)",
              opacity: isWings ? 0 : 1,
              transition: "transform 0.72s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.65s ease",
            }}
          />
          <div
            style={{
              position: "absolute",
              top: 0,
              bottom: 0,
              right: 0,
              width: "31%",
              background:
                "linear-gradient(270deg, rgba(0,0,0,0.96) 0%, rgba(10,10,10,0.82) 72%, rgba(0,0,0,0) 100%)",
              borderLeft: "1px solid rgba(255,255,255,0.18)",
              transform: isWings ? "translateX(105%)" : "translateX(0)",
              opacity: isWings ? 0 : 1,
              transition: "transform 0.72s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.65s ease",
            }}
          />
        </div>
      )}

      {/* Standalone 3D Dot-Hologram Earth Homepage overlay (unmounted once dashboard is live) */}
      {!isLive && homeSrc && (
        <iframe
          src={homeSrc}
          title="GEO DETECTOR — Explore the Planet Like Never Before"
          allow="autoplay"
          sandbox="allow-scripts allow-same-origin allow-popups allow-forms allow-downloads"
          referrerPolicy="no-referrer"
          style={{
            position: "fixed",
            inset: 0,
            width: "100vw",
            height: "100vh",
            border: 0,
            zIndex: 40,
            background: isLanding ? "#000000" : "transparent",
            pointerEvents: isLanding ? "auto" : "none",
          }}
        />
      )}
    </div>
  );
}
