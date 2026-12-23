import type { Response } from "express";

/**
 * Sends one Server-Sent Event: a named piece of JSON on a response that stays open.
 * The first event also sends the headers, so anything that fails before it is still a normal HTTP error.
 */
export function sendEvent(res: Response, event: "text" | "restart" | "done" | "error", data: unknown) {
  if (res.destroyed || res.writableEnded) return; // the person closed the page
  if (!res.headersSent) {
    // "no-transform" stops Next.js and proxies from collecting the text to compress it.
    res.status(200).set({ "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store, no-transform" });
  }
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export const isEventStream = (res: Response) => String(res.getHeader("Content-Type")).startsWith("text/event-stream");
