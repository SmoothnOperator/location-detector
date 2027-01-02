import type { Metadata, Viewport } from "next";
import { Space_Grotesk } from "next/font/google";
import { META_CONTENT_SECURITY_POLICY } from "@/lib/security";
import "./globals.css";

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-space-grotesk",
  display: "swap",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#09090b",
};

export const metadata: Metadata = {
  title: "GeoDetector — Global OSINT 3D Globe",
  description:
    "OSIRIS-style global OSINT 3D globe powered by Next.js, TypeScript, MapLibre GL JS, and GeoCLIP photo geolocation.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${spaceGrotesk.variable} dark`}>
      <head>
        <meta
          httpEquiv="Content-Security-Policy"
          content={META_CONTENT_SECURITY_POLICY}
        />
        <meta name="referrer" content="no-referrer" />
      </head>
      <body className="bg-zinc-950 font-sans text-zinc-100 antialiased">
        {children}
      </body>
    </html>
  );
}
