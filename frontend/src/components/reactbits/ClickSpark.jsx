import React, { useEffect, useRef } from "react";

/**
 * React Bits-style ClickSpark: lightweight radial spark burst on clicks.
 * Only animates briefly during active sparks (0% idle CPU/GPU cost).
 */
export default function ClickSpark({
  sparkColor = "#38bdf8",
  sparkSize = 9,
  sparkRadius = 20,
  sparkCount = 8,
  duration = 380,
  children,
}) {
  const canvasRef = useRef(null);
  const sparksRef = useRef([]);
  const rafRef = useRef(null);

  const enabled = sparkCount > 0;

  useEffect(() => {
    if (!enabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [enabled]);

  const draw = (timestamp) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    sparksRef.current = sparksRef.current.filter((spark) => {
      const elapsed = timestamp - spark.startTime;
      if (elapsed >= duration) return false;
      const progress = elapsed / duration;
      const eased = 1 - Math.pow(1 - progress, 2);
      const dist = eased * sparkRadius;
      const len = sparkSize * (1 - eased);

      const x1 = spark.x + dist * Math.cos(spark.angle);
      const y1 = spark.y + dist * Math.sin(spark.angle);
      const x2 = spark.x + (dist + len) * Math.cos(spark.angle);
      const y2 = spark.y + (dist + len) * Math.sin(spark.angle);

      ctx.strokeStyle = sparkColor;
      ctx.globalAlpha = 1 - progress;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      return true;
    });

    if (sparksRef.current.length > 0) {
      rafRef.current = requestAnimationFrame(draw);
    } else {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      rafRef.current = null;
    }
  };

  const handleClick = (e) => {
    if (!enabled) return;
    const now = performance.now();
    for (let i = 0; i < sparkCount; i++) {
      sparksRef.current.push({
        x: e.clientX,
        y: e.clientY,
        angle: (2 * Math.PI * i) / sparkCount,
        startTime: now,
      });
    }
    if (!rafRef.current) {
      rafRef.current = requestAnimationFrame(draw);
    }
  };

  if (!enabled) {
    return <div className="relative h-full w-full">{children}</div>;
  }

  return (
    <div onClick={handleClick} className="relative h-full w-full">
      <canvas
        ref={canvasRef}
        className="pointer-events-none fixed inset-0 z-[2500]"
      />
      {children}
    </div>
  );
}
