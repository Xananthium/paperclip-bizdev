import type { Metadata, Viewport } from "next";
import { Space_Grotesk, JetBrains_Mono } from "next/font/google";
import { DEFAULT_PRODUCT_NAME } from "@/branding";
import "./globals.css";

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  variable: "--font-space-grotesk",
});
const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
});

export const metadata: Metadata = {
  // Per-tenant `<title>` overrides aren't practical here — metadata is
  // resolved before the request has a session, so the tenant's own
  // branding.productName (see app/(app)/layout.tsx) isn't known yet. This
  // is the browser-tab default shown pre-auth and for any tenant that
  // hasn't set a custom product name.
  title: DEFAULT_PRODUCT_NAME,
  description: "Sales intelligence & bizdev platform",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${spaceGrotesk.variable} ${jetbrainsMono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
