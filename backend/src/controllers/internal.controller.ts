import { createHash, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import type { DocumentQueue } from "../services/document-queue.service.ts";
import { unauthorized } from "../utils/errors.ts";

const digest = (value: string) => createHash("sha256").update(value).digest();

export class InternalController {
  constructor(
    private readonly queue: DocumentQueue,
    private readonly cronSecret: string | undefined,
  ) {}

  /** Called by Vercel Cron once a day to finish anything that was left behind. */
  processDocuments = (req: Request, res: Response) => {
    const expected = this.cronSecret && digest(`Bearer ${this.cronSecret}`);
    if (!expected || !timingSafeEqual(expected, digest(req.get("authorization") ?? ""))) {
      throw unauthorized("Not allowed.");
    }
    this.queue.wake();
    res.status(202).json({ status: "started" });
  };
}
