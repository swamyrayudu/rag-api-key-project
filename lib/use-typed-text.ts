"use client";

import { useEffect, useRef, useState } from "react";
import type { AnswerProgress } from "@/lib/api";

const TICK_MS = 30;
/** Characters per tick when little text is waiting: about 65 per second. */
const MIN_STEP = 2;
/** The more text is waiting, the faster it types, so the screen never falls far behind. */
const CATCH_UP = 120;

/**
 * Text arrives from the AI in uneven bursts. This shows it at a steady typing pace.
 * "receive" resolves once everything has been typed, so the finished answer never cuts the typing short.
 */
export function useTypedText() {
  const [typed, setTyped] = useState("");
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => void (left.current = true);
  }, []);

  async function receive<T>(load: (progress: AnswerProgress) => Promise<T>): Promise<T> {
    setTyped("");
    const instant = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let received = "";
    let shown = 0;
    let onCaughtUp: (() => void) | null = null;
    const timer = setInterval(() => {
      const waiting = received.length - shown;
      if (waiting > 0) {
        const skip = instant || left.current || document.hidden;
        shown += skip ? waiting : Math.min(waiting, Math.max(MIN_STEP, Math.ceil(waiting / CATCH_UP)));
        // Do not cut an emoji in half.
        if (/[\uD800-\uDBFF]/.test(received.charAt(shown - 1))) shown = Math.min(shown + 1, received.length);
        setTyped(received.slice(0, shown));
      }
      if (shown === received.length) onCaughtUp?.();
    }, TICK_MS);
    try {
      const result = await load({
        text: (piece) => {
          received += piece;
        },
        restart: () => {
          received = "";
          shown = 0;
          setTyped("");
        },
      });
      await new Promise<void>((resolve) => (onCaughtUp = resolve));
      return result;
    } finally {
      clearInterval(timer);
    }
  }

  return { typed, receive };
}
