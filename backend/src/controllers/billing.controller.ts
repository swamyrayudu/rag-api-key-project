import type { Request, Response } from "express";
import { currentUser } from "../middleware/authenticate.ts";
import { parse } from "../middleware/validate.ts";
import { verifyCheckoutSchema } from "../schemas/billing.schemas.ts";
import type { BillingService } from "../services/billing.service.ts";
import type { BillingWebhookService } from "../services/billing-webhook.service.ts";

export class BillingController {
  constructor(
    private readonly service: BillingService,
    private readonly webhooks: BillingWebhookService,
  ) {}

  plans = async (_req: Request, res: Response) => {
    res.json({ plans: await this.service.listPlans() });
  };

  overview = async (req: Request, res: Response) => {
    res.json(await this.service.overview(currentUser(req).id));
  };

  checkout = async (req: Request, res: Response) => {
    res.status(201).json(await this.service.checkout(currentUser(req)));
  };

  verify = async (req: Request, res: Response) => {
    res.json(await this.service.verify(currentUser(req).id, parse(verifyCheckoutSchema, req.body)));
  };

  refresh = async (req: Request, res: Response) => {
    res.json(await this.service.refresh(currentUser(req).id));
  };

  cancel = async (req: Request, res: Response) => {
    res.json(await this.service.cancel(currentUser(req).id));
  };

  webhook = async (req: Request, res: Response) => {
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const signature = req.get("x-razorpay-signature") ?? "";
    res.json({ status: await this.webhooks.handle(body, signature, req.get("x-razorpay-event-id")) });
  };
}
