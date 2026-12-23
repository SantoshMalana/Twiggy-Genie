"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "./icons";

/**
 * A row of dish cards that scrolls sideways. On a phone you swipe it; with a
 * mouse there are arrows, which appear only while there is more to see.
 */
export function Carousel({ label, children }: { label: string; children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ before: false, after: false });

  const measure = useCallback(() => {
    const el = row.current;
    if (!el) return;
    setMore({ before: el.scrollLeft > 4, after: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
  }, []);

  useEffect(() => {
    const el = row.current;
    if (!el) return;
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [measure, children]);

  const move = (direction: 1 | -1) => {
    const el = row.current;
    el?.scrollBy({ left: direction * el.clientWidth * 0.8, behavior: "smooth" });
  };

  return (
    <div className="carousel-wrap">
      {more.before && (
        <button className="carousel-arrow before" aria-label="Show the previous dishes" onClick={() => move(-1)}>
          <Icon name="prev" size={20} />
        </button>
      )}
      <div ref={row} className="carousel" role="list" aria-label={label} onScroll={measure}>
        {children}
      </div>
      {more.after && (
        <button className="carousel-arrow after" aria-label="Show more dishes" onClick={() => move(1)}>
          <Icon name="next" size={20} />
        </button>
      )}
    </div>
  );
}
