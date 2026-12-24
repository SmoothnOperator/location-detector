import React, { useEffect, useState } from "react";

/**
 * React Bits-style CountUp: smoothly animates numeric values (e.g. km error, %).
 */
export default function CountUp({
  to = 0,
  decimals = 0,
  duration = 700,
  suffix = "",
  className = "",
}) {
  const [value, setValue] = useState(0);

  useEffect(() => {
    const target = Number(to);
    if (!Number.isFinite(target)) {
      setValue(0);
      return;
    }

    const start = performance.now();
    let rafId;

    const tick = (now) => {
      const t = Math.min(1, (now - start) / duration);
      // Ease-out cubic
      const eased = 1 - Math.pow(1 - t, 3);
      setValue(target * eased);
      if (t < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        setValue(target);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [to, duration]);

  return (
    <span className={className}>
      {value.toLocaleString(undefined, {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      })}
      {suffix}
    </span>
  );
}
