"use client";

import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { ChevronLeft, ChevronRight, Compass, Loader2, X } from "lucide-react";
import { fetchNearbyPanoramas } from "@/lib/traveller/streetView";
import { formatCoord } from "@/lib/traveller/geo";
import { isLowPowerDevice } from "@/lib/perfMode";
import type { StreetPanoramaItem } from "@/lib/traveller/types";

interface TravellerStreetViewProps {
  lat: number;
  lon: number;
  initialHeadingDeg?: number;
  onExitTo3D: (lat?: number, lon?: number) => void;
}

export default function TravellerStreetView({
  lat,
  lon,
  initialHeadingDeg = 0,
  onExitTo3D,
}: TravellerStreetViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [items, setItems] = useState<StreetPanoramaItem[]>([]);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [texQuality, setTexQuality] = useState<"loading" | "preview" | "hd" | "error">("loading");
  const yawRef = useRef((initialHeadingDeg * Math.PI) / 180);
  const pitchRef = useRef(0);
  const fovRef = useRef(74);
  const textureRef = useRef<THREE.Texture | null>(null);
  const matRef = useRef<THREE.MeshBasicMaterial | null>(null);

  const active = items[index] ?? null;

  // Fetch nearby open 360° street panoramas
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setItems([]);
    setIndex(0);
    fetchNearbyPanoramas(lat, lon, 320, controller.signal)
      .then((list) => {
        if (!controller.signal.aborted) {
          setItems(list);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [lat, lon]);

  // Mount Three.js inverted sphere viewer
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x05080f);
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const camera = new THREE.PerspectiveCamera(fovRef.current, width / height, 1, 1200);
    camera.position.set(0, 0, 0);

    const lite = isLowPowerDevice();
    const renderer = new THREE.WebGLRenderer({
      antialias: !lite,
      powerPreference: lite ? "low-power" : "high-performance",
    });
    renderer.setPixelRatio(lite ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(width, height);
    container.appendChild(renderer.domElement);

    const sphereGeo = new THREE.SphereGeometry(500, 48, 32);
    sphereGeo.scale(-1, 1, 1); // Render interior
    const sphereMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    matRef.current = sphereMat;
    const sphere = new THREE.Mesh(sphereGeo, sphereMat);
    scene.add(sphere);

    let dragging = false;
    let lx = 0;
    let ly = 0;
    const onDown = (e: MouseEvent) => {
      dragging = true;
      lx = e.clientX;
      ly = e.clientY;
    };
    const onUp = () => {
      dragging = false;
    };
    const onMove = (e: MouseEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lx;
      const dy = e.clientY - ly;
      lx = e.clientX;
      ly = e.clientY;
      yawRef.current += dx * 0.004;
      pitchRef.current = Math.max(-1.25, Math.min(1.25, pitchRef.current - dy * 0.004));
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      fovRef.current = Math.max(38, Math.min(95, fovRef.current + Math.sign(e.deltaY) * 3));
      camera.fov = fovRef.current;
      camera.updateProjectionMatrix();
    };
    renderer.domElement.addEventListener("mousedown", onDown);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("mousemove", onMove);
    renderer.domElement.addEventListener("wheel", onWheel, { passive: false });

    const resizeObs = new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObs.observe(container);

    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      camera.rotation.order = "YXZ";
      camera.rotation.y = yawRef.current;
      camera.rotation.x = pitchRef.current;
      renderer.render(scene, camera);
    };
    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObs.disconnect();
      renderer.domElement.removeEventListener("mousedown", onDown);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("mousemove", onMove);
      renderer.domElement.removeEventListener("wheel", onWheel);
      sphereGeo.dispose();
      sphereMat.dispose();
      textureRef.current?.dispose();
      textureRef.current = null;
      matRef.current = null;
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Progressive texture loader: thumbnail first (fast on 5-15 Mbps), then sharp full frame
  useEffect(() => {
    if (!active || !matRef.current) return;
    let cancelled = false;
    setTexQuality("loading");
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin("anonymous");

    const applyTex = (tex: THREE.Texture, quality: "preview" | "hd") => {
      if (cancelled || !matRef.current) {
        tex.dispose();
        return;
      }
      tex.colorSpace = THREE.SRGBColorSpace;
      textureRef.current?.dispose();
      textureRef.current = tex;
      matRef.current.map = tex;
      matRef.current.needsUpdate = true;
      setTexQuality(quality);
    };

    loader.load(
      active.thumbUrl,
      (thumbTex) => {
        applyTex(thumbTex, "preview");
        if (active.fullUrl !== active.thumbUrl && !cancelled) {
          loader.load(
            active.fullUrl,
            (hdTex) => applyTex(hdTex, "hd"),
            undefined,
            () => {}
          );
        }
      },
      undefined,
      () => {
        if (!cancelled) setTexQuality("error");
      }
    );

    return () => {
      cancelled = true;
    };
  }, [active]);

  return (
    <div className="fixed inset-0 z-[2015] bg-[#04070d] text-zinc-100 select-none">
      <div
        ref={containerRef}
        className="absolute inset-0 h-full w-full cursor-grab active:cursor-grabbing"
      />

      {/* Empty / Loading Overlay */}
      {(loading || !active || texQuality === "error") && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-zinc-950/75 px-6 text-center">
          <div className="pointer-events-auto max-w-sm rounded-2xl border border-cyan-400/25 bg-zinc-950/95 p-5 shadow-2xl backdrop-blur-md">
            {loading ? (
              <div className="flex flex-col items-center gap-2">
                <Loader2 className="h-5 w-5 animate-spin text-cyan-400" />
                <div className="font-mono text-xs text-zinc-200">
                  Searching nearby 360° street imagery...
                </div>
                <div className="font-mono text-[10px] text-zinc-500">
                  Panoramax open global network
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <Compass className="mx-auto h-6 w-6 text-amber-400" />
                <div className="text-sm font-semibold text-zinc-100">
                  No street panorama found nearby
                </div>
                <p className="text-xs text-zinc-400">
                  Try jumping closer to a main street or city center, or return to the 3D game world.
                </p>
                <button
                  type="button"
                  onClick={() => onExitTo3D(lat, lon)}
                  className="mt-2 rounded-lg border border-cyan-400/40 bg-cyan-500/20 px-4 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-cyan-200 hover:bg-cyan-500/30"
                >
                  Back to 3D View
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Top Street View Bar */}
      <div className="pointer-events-none fixed inset-x-3 top-3 z-[2020] flex items-center justify-between gap-2">
        <div className="pointer-events-auto flex items-center gap-2 rounded-xl border border-emerald-400/30 bg-zinc-950/85 px-3 py-1.5 font-mono text-[10px] backdrop-blur-md">
          <span className="h-2 w-2 rounded-full bg-emerald-400" />
          <span className="uppercase tracking-[0.18em] text-emerald-300">
            360° Street View
          </span>
          {active && (
            <>
              <span className="text-zinc-600">·</span>
              <span className="text-zinc-300 uppercase">{active.provider}</span>
              <span className="text-zinc-600">·</span>
              <span className="text-cyan-300 uppercase">{texQuality}</span>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => onExitTo3D(active?.lat ?? lat, active?.lon ?? lon)}
          className="pointer-events-auto flex items-center gap-1 rounded-xl border border-cyan-400/40 bg-zinc-950/85 px-3 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-cyan-200 backdrop-blur-md transition hover:bg-cyan-500/20"
        >
          <X className="h-3.5 w-3.5" />
          Back to 3D
        </button>
      </div>

      {/* Bottom Sequence Navigation Controls */}
      {items.length > 0 && (
        <div className="pointer-events-none fixed inset-x-3 bottom-4 z-[2020] flex items-center justify-center gap-2">
          <div className="pointer-events-auto flex items-center gap-2 rounded-xl border border-white/15 bg-zinc-950/85 px-3 py-1.5 font-mono text-[10px] backdrop-blur-md">
            <button
              type="button"
              disabled={index <= 0}
              onClick={() => setIndex((i) => Math.max(0, i - 1))}
              className="rounded-lg border border-white/10 p-1 text-zinc-200 hover:bg-white/10 disabled:opacity-35"
              aria-label="Previous street panorama"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="px-2 text-zinc-300">
              {index + 1} / {items.length}
              {active && (
                <span className="ml-2 text-zinc-500">
                  {formatCoord(active.lat, "N", "S")} · {formatCoord(active.lon, "E", "W")}
                </span>
              )}
            </span>
            <button
              type="button"
              disabled={index >= items.length - 1}
              onClick={() => setIndex((i) => Math.min(items.length - 1, i + 1))}
              className="rounded-lg border border-white/10 p-1 text-zinc-200 hover:bg-white/10 disabled:opacity-35"
              aria-label="Next street panorama"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
