import React from "react";

/**
 * Calm matte-dark tactical backdrop rendered behind the transparent 3D globe.
 * All moving light effects (auroras, shooting stars, particles, radar sweep) removed.
 */
export default function SpaceBackdrop() {
  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#06070a]">
      <div className="space-dot-grid" />
    </div>
  );
}
