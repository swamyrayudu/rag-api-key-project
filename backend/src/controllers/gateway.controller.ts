import type { Request, Response } from "express";
import { gatewayRequest, setRateLimitHeaders, type GatewayResponder } from "../middleware/gateway-request.ts";
import { parse } from "../middleware/validate.ts";
import { ragQueryHeadersSchema, ragQuerySchema } from "../schemas/gateway.schemas.ts";
import type { GatewayService } from "../services/gateway.service.ts";

export class GatewayController {
  constructor(
    private readonly service: GatewayService,
    private readonly responder: GatewayResponder,
  ) {}

  query = async (req: Request, res: Response) => {
    const input = parse(ragQuerySchema, req.body);
    const { "idempotency-key": idempotencyKey } = parse(ragQueryHeadersSchema, req.headers);
    const { content, sources } = await this.service.query(gatewayRequest(req, res), input, {
      idempotencyKey,
      onAdmitted: (state) => setRateLimitHeaders(res, state),
    });
    await this.responder.send(req, res, { status: 200, body: { answer: content, sources } });
  };
}
