"use client";

import { useEffect, useRef, useState } from "react";
import credits from "@/public/food/credits.json";

/*
 * Real food photos, one per dish and one per cuisine, from Unsplash. They are
 * stored in public/food, so the live link does not depend on another site.
 * Who took each photo is in public/food/credits.json.
 */

const FILES = new Set(credits.map((photo) => photo.file));
const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** "Masala Dosa (Combo)" and "Masala Dosa" share one photo. */
export function dishPhoto(name: string): string | undefined {
  const base = name.replace(/ \((Regular|Large|Combo|Special|Small|Half|Full)\)$/, "");
  const file = `${slug(base)}.webp`;
  return FILES.has(file) ? `/food/${file}` : undefined;
}

export function cuisinePhoto(cuisine: string): string | undefined {
  const file = `cuisine-${slug(cuisine)}.webp`;
  return FILES.has(file) ? `/food/${file}` : undefined;
}

/** A photo that turns into a plain leaf-green tile if it cannot load. */
export function Photo({ src, label, className = "" }: { src?: string; label: string; className?: string }) {
  const [broken, setBroken] = useState(false);
  const image = useRef<HTMLImageElement>(null);
  // A photo that failed before the page became interactive never fires onError, so check once.
  useEffect(() => {
    const img = image.current;
    if (img?.complete && img.naturalWidth === 0) setBroken(true);
  }, [src]);
  if (!src || broken) {
    return (
      <span className={`photo photo-missing ${className}`} aria-hidden="true">
        {label.charAt(0)}
      </span>
    );
  }
  return (
    // Plain img: the files are already small WebP, so Next's image service is not needed.
    // eslint-disable-next-line @next/next/no-img-element
    <img ref={image} className={`photo ${className}`} src={src} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} />
  );
}
