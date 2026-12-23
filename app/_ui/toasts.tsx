"use client";

import { useCallback, useMemo, useRef, useState } from "react";

interface Toast {
  id: number;
  text: string;
  kind: "done" | "problem";
}

/** Short confirmations such as "Added Kadai Paneer". Problems stay a little longer. */
export function useToasts() {
  const [list, setList] = useState<Toast[]>([]);
  const next = useRef(0);
  const show = useCallback((text: string, kind: Toast["kind"] = "done") => {
    const id = next.current++;
    setList((all) => [...all.slice(-2), { id, text, kind }]);
    setTimeout(() => setList((all) => all.filter((toast) => toast.id !== id)), kind === "problem" ? 6000 : 2600);
  }, []);
  return useMemo(() => ({ list, show }), [list, show]);
}

export function Toasts({ toasts }: { toasts: Toast[] }) {
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((toast) => (
        <p key={toast.id} className={`toast ${toast.kind}`} role={toast.kind === "problem" ? "alert" : "status"}>
          {toast.text}
        </p>
      ))}
    </div>
  );
}
