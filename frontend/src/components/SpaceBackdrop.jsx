import React from "react";

/**
 * Deep-space radial gradient backdrop behind the 3D globe / canvas.
 * Zero heavy blur filters or expensive CSS animations; paired with the
 * single-draw-call WebGL starfield inside MapView.
 */
export default function SpaceBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
      style={{
        background:
          "radial-gradient(ellipse 90% 80% at 52% 48%, #0e1829 0%, #070b13 55%, #030509 100%)",
      }}
    >
      <div className="space-dot-grid" />
    </div>
  );
}
