import type { MetadataRoute } from "next";

/** Lets phones install Twiggy Genie like an app, with its own icon. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Twiggy Genie",
    short_name: "Twiggy",
    description: "Tell Genie what you feel like eating. It finds the dish, checks your diet and allergies, and shows you the bill.",
    start_url: "/",
    display: "standalone",
    background_color: "#0f5132",
    theme_color: "#0f5132",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
