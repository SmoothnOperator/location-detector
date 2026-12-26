import React, { useRef, useState } from "react";

/**
 * React Bits-style SpotlightCard: subtle radial light follows cursor inside the card.
 * Skips pointer tracking on touch/coarse-pointer devices to avoid scroll/tap lag.
 */
export default function SpotlightCard({
  children,
  className = "",
  spotlightColor = "rgba(56, 189, 248, 0.14)",
  onClick,
}) {
  const ref = useRef(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [opacity, setOpacity] = useState(0);
  const canHover =
    typeof window !== "undefined" &&
    window.matchMedia?.("(hover: hover) and (pointer: fine)").matches;

  const handleMove = (e) => {
    if (!canHover) return;
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
  };

  return (
    <div
      ref={ref}
      onMouseMove={canHover ? handleMove : undefined}
      onMouseEnter={canHover ? () => setOpacity(1) : undefined}
      onMouseLeave={canHover ? () => setOpacity(0) : undefined}
      onClick={onClick}
      className={`relative overflow-hidden ${className}`}
    >
      {canHover && (
        <div
          className="pointer-events-none absolute inset-0 transition-opacity duration-300"
          style={{
            opacity,
            background: `radial-gradient(240px circle at ${pos.x}px ${pos.y}px, ${spotlightColor}, transparent 75%)`,
          }}
        />
      )}
      <div className="relative z-10">{children}</div>
    </div>
  );
}
