import React, { useEffect, useState } from "react";

const CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%&*";

/**
 * React Bits-style DecryptedText: scrambles characters before resolving cleanly.
 */
export default function DecryptedText({
  text = "",
  className = "",
  speed = 32,
  maxIterations = 10,
}) {
  const [display, setDisplay] = useState(text);

  useEffect(() => {
    if (!text) {
      setDisplay("");
      return;
    }

    let iteration = 0;
    const interval = setInterval(() => {
      iteration += 1;
      const revealed = Math.floor((iteration / maxIterations) * text.length);

      const next = text
        .split("")
        .map((ch, idx) => {
          if (ch === " " || ch === "," || ch === "." || ch === "-") return ch;
          if (idx < revealed) return ch;
          return CHARS[Math.floor(Math.random() * CHARS.length)];
        })
        .join("");

      setDisplay(next);

      if (iteration >= maxIterations) {
        setDisplay(text);
        clearInterval(interval);
      }
    }, speed);

    return () => clearInterval(interval);
  }, [text, speed, maxIterations]);

  return <span className={className}>{display}</span>;
}
