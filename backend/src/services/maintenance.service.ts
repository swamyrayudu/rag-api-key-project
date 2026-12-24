import type { ApiUsageRepository } from "../repositories/api-usage.repository.ts";
import type { WebhookEventRepository } from "../repositories/webhook-event.repository.ts";
import type { Logger } from "../utils/logger.ts";
import type { BillingService } from "./billing.service.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Usage records are kept, because quotas and charts are calculated from them. */
const KEEP_LOGS_DAYS = 90;
const MAX_SUBSCRIPTIONS = 300;

export class MaintenanceService {
  constructor(
    private readonly billing: BillingService,
    private readonly usage: ApiUsageRepository,
    private readonly webhookEvents: WebhookEventRepository,
    private readonly logger: Logger,
  ) {}

  async run() {
    const old = new Date(Date.now() - KEEP_LOGS_DAYS * DAY_MS);
    // Cleaning up is quick and goes first, because Razorpay can be slow.
    const deletedLogs = await this.usage.deleteLogsBefore(old);
    const deletedWebhookEvents = await this.webhookEvents.deleteFinishedBefore(old);
    const result = { deletedLogs, deletedWebhookEvents, subscriptions: await this.billing.syncAll(MAX_SUBSCRIPTIONS) };
    this.logger.info(result, "Daily maintenance finished");
    return result;
  }
}
