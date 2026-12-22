import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/baloo-2";
import "@fontsource/mukta/400.css";
import "@fontsource/mukta/600.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Twiggy Genie",
  description: "Tell Genie what you feel like eating. It finds the dish, checks your diet and allergies, and shows you the bill.",
};

export const viewport: Viewport = { themeColor: "#0f5132" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
