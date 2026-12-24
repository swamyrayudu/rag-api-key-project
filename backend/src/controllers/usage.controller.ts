import type { Request, Response } from "express";
import { currentUser } from "../middleware/authenticate.ts";
import { parse } from "../middleware/validate.ts";
import { analyticsQuerySchema, requestLogsQuerySchema } from "../schemas/usage.schemas.ts";
import type { UsageReportService } from "../services/usage-report.service.ts";

export class UsageController {
  constructor(private readonly service: UsageReportService) {}

  overview = async (req: Request, res: Response) => {
    res.json(await this.service.overview(currentUser(req).id));
  };

  analytics = async (req: Request, res: Response) => {
    const { days } = parse(analyticsQuerySchema, req.query);
    res.json(await this.service.analytics(currentUser(req).id, days));
  };

  logs = async (req: Request, res: Response) => {
    res.json(await this.service.logs(currentUser(req).id, parse(requestLogsQuerySchema, req.query)));
  };
}
