import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import { site } from "@/lib/site";
import "./globals.css";
import { Analytics } from "@vercel/analytics/next";

const familjen = localFont({
  src: "./fonts/FamiljenGrotesk.woff2",
  weight: "400 700",
  display: "swap",
});

export const metadata: Metadata = {
  title: `${site.name}: ${site.tagline}`,
  description: site.description,
};

export const viewport: Viewport = { themeColor: "#0b5fe8" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className={familjen.className}>
        {children}
        <Analytics />
      </body>
    </html>
  );
}
