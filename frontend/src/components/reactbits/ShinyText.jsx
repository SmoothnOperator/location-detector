import React from "react";

/**
 * React Bits-style ShinyText: smooth metallic shimmer sweep over text.
 */
export default function ShinyText({
  text,
  className = "",
  speed = 4,
  disabled = false,
}) {
  return (
    <span
      className={`rb-shiny-text ${disabled ? "" : "rb-shiny-animate"} ${className}`}
      style={{ animationDuration: `${speed}s` }}
    >
      {text}
    </span>
  );
}
