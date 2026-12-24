import React from "react";

/**
 * React Bits-style StarBorder: subtle orbiting glow border around key CTAs.
 */
export default function StarBorder({
  children,
  className = "",
  color = "#38bdf8",
  speed = "5s",
}) {
  return (
    <div className={`rb-star-border ${className}`}>
      <div
        className="rb-star-glow-top"
        style={{
          background: `radial-gradient(circle, ${color}, transparent 14%)`,
          animationDuration: speed,
        }}
      />
      <div
        className="rb-star-glow-bottom"
        style={{
          background: `radial-gradient(circle, #10b981, transparent 14%)`,
          animationDuration: speed,
        }}
      />
      <div className="relative z-10">{children}</div>
    </div>
  );
}
