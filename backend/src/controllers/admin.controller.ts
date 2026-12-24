import type { Request, Response } from "express";
import { currentUser } from "../middleware/authenticate.ts";
import { idParam, parse } from "../middleware/validate.ts";
import {
  cancelSubscriptionSchema,
  listPaymentsSchema,
  listSubscriptionsSchema,
  listUsersSchema,
  listWebhookEventsSchema,
  updatePlanSchema,
  updateUserSchema,
} from "../schemas/admin.schemas.ts";
import type { AdminService } from "../services/admin.service.ts";
import type { BillingService } from "../services/billing.service.ts";

export class AdminController {
  constructor(
    private readonly service: AdminService,
    private readonly billing: BillingService,
  ) {}

  overview = async (_req: Request, res: Response) => {
    res.json(await this.service.overview());
  };

  listUsers = async (req: Request, res: Response) => {
    const { page, search } = parse(listUsersSchema, req.query);
    res.json(await this.service.listUsers(page, search));
  };

  getUser = async (req: Request, res: Response) => {
    res.json(await this.service.getUser(idParam(req)));
  };

  updateUser = async (req: Request, res: Response) => {
    const { status } = parse(updateUserSchema, req.body);
    await this.service.setUserStatus(currentUser(req).id, idParam(req), status);
    res.json(await this.service.getUser(idParam(req)));
  };

  revokeApiKey = async (req: Request, res: Response) => {
    const apiKey = await this.service.revokeApiKey(currentUser(req).id, idParam(req), idParam(req, "keyId"));
    res.json({ apiKey });
  };

  listSubscriptions = async (req: Request, res: Response) => {
    const { page, status } = parse(listSubscriptionsSchema, req.query);
    res.json(await this.service.listSubscriptions(page, status));
  };

  refreshSubscription = async (req: Request, res: Response) => {
    const { status } = await this.billing.refreshById(idParam(req));
    res.json({ status });
  };

  cancelSubscription = async (req: Request, res: Response) => {
    const { atOnce } = parse(cancelSubscriptionSchema, req.body);
    const { status } = await this.billing.cancelById(idParam(req), atOnce);
    this.service.record(currentUser(req).id, "cancel subscription", { subscriptionId: idParam(req), atOnce });
    res.json({ status });
  };

  listPayments = async (req: Request, res: Response) => {
    const { page, status } = parse(listPaymentsSchema, req.query);
    res.json(await this.service.listPayments(page, status));
  };

  listWebhookEvents = async (req: Request, res: Response) => {
    const { page, status } = parse(listWebhookEventsSchema, req.query);
    res.json(await this.service.listWebhookEvents(page, status));
  };

  listPlans = async (_req: Request, res: Response) => {
    res.json({ plans: await this.service.listPlans() });
  };

  updatePlan = async (req: Request, res: Response) => {
    const changes = parse(updatePlanSchema, req.body);
    res.json({ plan: await this.service.updatePlan(currentUser(req).id, idParam(req), changes) });
  };
}
