import { createHash, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import type { DocumentQueue } from "../services/document-queue.service.ts";
import type { MaintenanceService } from "../services/maintenance.service.ts";
import { unauthorized } from "../utils/errors.ts";

const digest = (value: string) => createHash("sha256").update(value).digest();

export class InternalController {
  constructor(
    private readonly queue: DocumentQueue,
    private readonly maintenance: MaintenanceService,
    private readonly cronSecret: string | undefined,
  ) {}

  /** Called by Vercel Cron once a day to finish anything that was left behind. */
  processDocuments = (req: Request, res: Response) => {
    this.assertCron(req);
    this.queue.wake();
    res.status(202).json({ status: "started" });
  };

  /** Also daily: compares subscriptions with Razorpay and removes old logs. */
  runMaintenance = async (req: Request, res: Response) => {
    this.assertCron(req);
    res.json(await this.maintenance.run());
  };

  private assertCron(req: Request) {
    const expected = this.cronSecret && digest(`Bearer ${this.cronSecret}`);
    if (!expected || !timingSafeEqual(expected, digest(req.get("authorization") ?? ""))) {
      throw unauthorized("Not allowed.");
    }
  }
}
