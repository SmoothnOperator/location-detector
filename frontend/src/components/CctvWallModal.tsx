"use client";

import React, { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Camera,
  ExternalLink,
  Maximize2,
  Minimize2,
  Navigation,
  RefreshCw,
  Video,
  X,
} from "lucide-react";
import type { CctvFeed } from "@/types/osint";
import { safeHttpUrl, sanitizeText } from "@/lib/security";

interface CctvWallModalProps {
  cameras: CctvFeed[];
  onRemove: (camId: string) => void;
  onClear: () => void;
  onFlyTo: (cam: CctvFeed) => void;
}

function synthCamId(cam: CctvFeed): string {
  const latTag = Math.abs(Math.round(cam.lat * 100)).toString().padStart(4, "0").slice(-4);
  const lonTag = Math.abs(Math.round(cam.lon * 100)).toString().padStart(4, "0").slice(-4);
  return `CAM-${latTag}-${lonTag}`;
}

function withCacheBust(url: string, nonce: number): string {
  if (!nonce) return url;
  return `${url}${url.includes("?") ? "&" : "?"}_t=${nonce}`;
}

function HlsVideoPlayer({
  src,
  poster,
  onError,
}: {
  src: string;
  poster?: string;
  onError: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let destroyed = false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let hlsInstance: any = null;

    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = src;
      video.play().catch(() => {});
    } else {
      import("hls.js")
        .then((mod) => {
          if (destroyed) return;
          const Hls = mod.default;
          if (Hls && Hls.isSupported()) {
            hlsInstance = new Hls({
              enableWorker: true,
              lowLatencyMode: true,
              capLevelToPlayerSize: true,
              startLevel: -1,
              maxBufferLength: 8,
              maxMaxBufferLength: 16,
              backBufferLength: 8,
            });
            hlsInstance.loadSource(src);
            hlsInstance.attachMedia(video);
            hlsInstance.on(Hls.Events.MANIFEST_PARSED, () => {
              if (!document.hidden) video.play().catch(() => {});
            });
            hlsInstance.on(Hls.Events.ERROR, (_ev: unknown, data: { fatal?: boolean }) => {
              if (data?.fatal && !destroyed) onError();
            });
          } else {
            onError();
          }
        })
        .catch(() => {
          if (!destroyed) onError();
        });
    }

    const onVisibility = () => {
      if (document.hidden) {
        video.pause();
      } else if (!destroyed) {
        video.play().catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      destroyed = true;
      document.removeEventListener("visibilitychange", onVisibility);
      if (hlsInstance) {
        try {
          hlsInstance.destroy();
        } catch {
          // Ignore teardown error
        }
      }
    };
  }, [src, onError]);

  return (
    <video
      ref={videoRef}
      poster={poster}
      autoPlay
      loop
      muted
      playsInline
      onError={onError}
      className="h-full w-full object-cover"
    />
  );
}

function CameraTile({
  cam,
  index,
  globalNonce,
  onRemove,
  onFlyTo,
}: {
  cam: CctvFeed;
  index: number;
  globalNonce: number;
  onRemove: () => void;
  onFlyTo: () => void;
}) {
  const [localNonce, setLocalNonce] = useState(0);
  const [failed, setFailed] = useState(false);

  const streamUrl = safeHttpUrl(cam.stream_url);
  const previewUrl = safeHttpUrl(cam.preview_url);
  const rawUrl = safeHttpUrl(cam.url) || streamUrl || previewUrl;
  const isHls =
    cam.media_type === "hls" ||
    Boolean(streamUrl && streamUrl.toLowerCase().includes(".m3u8"));
  const isMp4 =
    !isHls &&
    (cam.media_type === "mp4" ||
      Boolean(streamUrl && streamUrl.toLowerCase().includes(".mp4")));
  const isMjpeg = cam.media_type === "mjpeg" && Boolean(streamUrl || previewUrl);
  const hasSnapshot = !isHls && !isMp4 && !isMjpeg && Boolean(previewUrl);
  const mjpegUrl = isMjpeg ? previewUrl || streamUrl : null;
  const nonce = hasSnapshot ? globalNonce + localNonce : localNonce;
  const safeName = sanitizeText(cam.name, 140) || "Camera";
  const safeCity = sanitizeText(cam.city, 80);
  const safeCountry = sanitizeText(cam.country, 80);
  const safeSource = sanitizeText(cam.source, 60) || "public";
  const mapTargetUrl =
    Number.isFinite(cam.lat) && Number.isFinite(cam.lon)
      ? safeHttpUrl(`https://www.google.com/maps/@${cam.lat.toFixed(5)},${cam.lon.toFixed(5)},17z`)
      : null;

  useEffect(() => {
    setFailed(false);
  }, [nonce, cam.id]);

  const badgeLabel = failed
    ? "OFFLINE"
    : isHls
      ? "LIVE HLS"
      : isMp4
        ? "LIVE MP4"
        : isMjpeg
          ? "LIVE MJPEG"
          : hasSnapshot
            ? "LIVE CAM"
            : "DIRECTORY";

  return (
    <div className="group relative flex flex-col overflow-hidden rounded-xl border border-emerald-500/30 bg-zinc-950/95 shadow-lg">
      {/* Tile Header */}
      <div className="flex items-center justify-between gap-2 border-b border-emerald-500/20 bg-zinc-950/95 px-2.5 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-4 min-w-[16px] shrink-0 items-center justify-center rounded bg-amber-400/20 px-1 font-mono text-[9px] font-bold text-amber-300 ring-1 ring-amber-400/40">
            {index + 1}
          </span>
          <div className="min-w-0">
            <div className="truncate font-mono text-[10px] font-semibold uppercase tracking-wide text-zinc-100">
              {safeName}
            </div>
            <div className="truncate font-mono text-[8.5px] uppercase tracking-wider text-zinc-400">
              {safeCity || "Global"}
              {safeCountry ? `, ${safeCountry}` : ""} · {safeSource}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {(hasSnapshot || isHls || isMp4 || isMjpeg) && (
            <button
              type="button"
              onClick={() => setLocalNonce(Date.now())}
              title="Refresh stream / snapshot"
              className="rounded p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-emerald-300"
            >
              <RefreshCw className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            onClick={onFlyTo}
            title="Fly camera to location"
            className="rounded p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-sky-300"
          >
            <Navigation className="h-3 w-3" />
          </button>
          {mapTargetUrl && (
            <a
              href={mapTargetUrl}
              target="_blank"
              rel="noopener noreferrer"
              title="Open target in Google Maps"
              className="rounded p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-amber-300"
            >
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
          <button
            type="button"
            onClick={onRemove}
            title="Remove from wall"
            className="rounded p-1 text-zinc-500 transition hover:bg-rose-500/20 hover:text-rose-300"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Live Feed Frame */}
      <div className="relative aspect-video w-full overflow-hidden bg-black">
        <span className="pointer-events-none absolute left-1.5 top-1.5 z-20 h-2.5 w-2.5 border-l-2 border-t-2 border-emerald-400/70" />
        <span className="pointer-events-none absolute right-1.5 top-1.5 z-20 h-2.5 w-2.5 border-r-2 border-t-2 border-emerald-400/70" />
        <span className="pointer-events-none absolute bottom-1.5 left-1.5 z-20 h-2.5 w-2.5 border-b-2 border-l-2 border-emerald-400/70" />
        <span className="pointer-events-none absolute bottom-1.5 right-1.5 z-20 h-2.5 w-2.5 border-b-2 border-r-2 border-emerald-400/70" />

        <div className="pointer-events-none absolute left-2.5 top-2 z-20 flex items-center gap-1 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[8px] font-semibold uppercase tracking-wider text-zinc-100 ring-1 ring-white/10">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              failed
                ? "bg-amber-400"
                : isHls || isMp4 || isMjpeg || hasSnapshot
                  ? "animate-pulse bg-red-500"
                  : "bg-sky-400"
            }`}
          />
          {badgeLabel}
        </div>

        <div className="pointer-events-none absolute right-2.5 top-2 z-20 rounded bg-black/65 px-1.5 py-0.5 font-mono text-[7.5px] text-emerald-300/90">
          {synthCamId(cam)}
        </div>

        <div
          className="pointer-events-none absolute inset-0 z-10 opacity-20"
          style={{
            backgroundImage:
              "repeating-linear-gradient(0deg, rgba(0,0,0,0.45) 0px, rgba(0,0,0,0.45) 1px, transparent 1px, transparent 3px)",
          }}
        />

        {isHls && streamUrl && !failed ? (
          <HlsVideoPlayer
            key={`${cam.id}-${localNonce}`}
            src={streamUrl}
            poster={previewUrl || undefined}
            onError={() => setFailed(true)}
          />
        ) : isMp4 && streamUrl && !failed ? (
          <video
            key={`${cam.id}-${localNonce}`}
            src={withCacheBust(streamUrl, localNonce)}
            poster={previewUrl || undefined}
            autoPlay
            loop
            muted
            playsInline
            onError={() => setFailed(true)}
            className="h-full w-full object-cover"
          />
        ) : isMjpeg && mjpegUrl && !failed ? (
          <img
            key={`${cam.id}-${localNonce}`}
            src={mjpegUrl}
            alt={safeName}
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
            className="h-full w-full object-cover"
          />
        ) : hasSnapshot && previewUrl && !failed ? (
          <img
            key={`${cam.id}-${nonce}`}
            src={withCacheBust(previewUrl, nonce)}
            alt={safeName}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-3 text-center">
            <Camera className="h-6 w-6 text-zinc-600" />
            <div className="font-mono text-[9.5px] uppercase tracking-wider text-zinc-400">
              {failed
                ? "Feed unavailable — offline or blocked"
                : "External live stream directory"}
            </div>
            <div className="flex items-center gap-1.5">
              {failed && (
                <button
                  type="button"
                  onClick={() => setLocalNonce(Date.now())}
                  className="rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 font-mono text-[9px] text-emerald-300 transition hover:bg-emerald-500/25"
                >
                  RETRY
                </button>
              )}
              {rawUrl && (
                <a
                  href={rawUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/15 px-2 py-1 font-mono text-[9px] text-sky-200 transition hover:bg-sky-500/25"
                >
                  <ExternalLink className="h-2.5 w-2.5" />
                  RAW FEED
                </a>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Tile Footer */}
      <div className="flex items-center justify-between border-t border-zinc-800/80 bg-zinc-950/90 px-2.5 py-1 font-mono text-[8.5px] text-zinc-400">
        <span>
          {cam.lat.toFixed(4)}, {cam.lon.toFixed(4)}
        </span>
        {rawUrl && (
          <a
            href={rawUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1 text-emerald-300 transition hover:text-emerald-200"
          >
            RAW FEED
            <ExternalLink className="h-2.5 w-2.5" />
          </a>
        )}
      </div>
    </div>
  );
}

export default function CctvWallModal({
  cameras,
  onRemove,
  onClear,
  onFlyTo,
}: CctvWallModalProps) {
  const [minimized, setMinimized] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [globalNonce, setGlobalNonce] = useState(0);

  useEffect(() => {
    if (cameras.length === 0 || minimized) return;
    const id = setInterval(() => {
      if (!document.hidden) setGlobalNonce(Date.now());
    }, 15000);
    return () => clearInterval(id);
  }, [cameras.length, minimized]);

  const gridCols =
    cameras.length <= 1
      ? "grid-cols-1"
      : cameras.length <= 4
        ? "grid-cols-1 sm:grid-cols-2"
        : "grid-cols-2 lg:grid-cols-4";

  const widthClass = expanded
    ? "w-[min(1080px,calc(100vw-80px))]"
    : cameras.length <= 1
      ? "w-[min(420px,calc(100vw-80px))]"
      : "w-[min(740px,calc(100vw-80px))]";

  return (
    <AnimatePresence>
      {cameras.length > 0 && (
        <motion.section
          key="cctv-wall"
          aria-label="Live CCTV Camera Wall"
          initial={{ opacity: 0, y: 18, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 18, scale: 0.98 }}
          transition={{ duration: 0.18 }}
          className={`fixed bottom-16 right-[60px] z-[1040] overflow-hidden rounded-2xl border border-emerald-500/35 bg-zinc-950/95 shadow-2xl backdrop-blur-md transition-[width] duration-200 ${widthClass}`}
        >
          <div className="flex items-center justify-between gap-2 border-b border-emerald-500/20 bg-zinc-950 px-3 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <Video className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span className="truncate font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                Camera Wall {cameras.length}/8
              </span>
              <span className="hidden truncate font-mono text-[9px] text-zinc-500 sm:inline">
                Click green dots to add up to 8 live feeds
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => setGlobalNonce(Date.now())}
                className="flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 font-mono text-[9px] text-zinc-300 transition hover:border-emerald-500/40 hover:text-emerald-300"
                title="Refresh all live snapshots"
              >
                <RefreshCw className="h-2.5 w-2.5" />
                Refresh
              </button>
              <button
                type="button"
                onClick={() => setMinimized((v) => !v)}
                className="rounded p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
                title={minimized ? "Restore wall" : "Minimize wall"}
              >
                <Minimize2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setMinimized(false);
                  setExpanded((v) => !v);
                }}
                className="rounded p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
                title={expanded ? "Compact wall" : "Expand wall"}
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={onClear}
                className="rounded p-1 text-zinc-400 transition hover:bg-rose-500/20 hover:text-rose-300"
                title="Close Camera Wall"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {!minimized && (
            <div
              className={`slim-scroll grid max-h-[58vh] gap-2 overflow-y-auto p-2.5 ${gridCols}`}
            >
              {cameras.map((cam, idx) => (
                <CameraTile
                  key={cam.id || `${cam.lat}-${cam.lon}-${idx}`}
                  cam={cam}
                  index={idx}
                  globalNonce={globalNonce}
                  onRemove={() => onRemove(cam.id || `${cam.lat}-${cam.lon}`)}
                  onFlyTo={() => onFlyTo(cam)}
                />
              ))}
            </div>
          )}
        </motion.section>
      )}
    </AnimatePresence>
  );
}
