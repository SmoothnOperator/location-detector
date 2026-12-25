"use client";

import dynamic from "next/dynamic";

const OsirisWorkspace = dynamic(() => import("@/components/OsirisWorkspace"), {
  ssr: false,
  loading: () => (
    <div className="flex h-screen w-screen items-center justify-center bg-zinc-950 font-mono text-xs tracking-widest text-zinc-500">
      INITIALIZING MAPLIBRE OSINT ENGINE...
    </div>
  ),
});

export default function HomePage() {
  return <OsirisWorkspace />;
}
