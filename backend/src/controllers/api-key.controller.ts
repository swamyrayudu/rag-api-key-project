import type { Request, Response } from "express";
import { currentUser } from "../middleware/authenticate.ts";
import { idParam, parse } from "../middleware/validate.ts";
import { createApiKeySchema, updateApiKeySchema } from "../schemas/api-key.schemas.ts";
import type { ApiKeyService } from "../services/api-key.service.ts";

export class ApiKeyController {
  constructor(private readonly service: ApiKeyService) {}

  list = async (req: Request, res: Response) => {
    res.json({ apiKeys: await this.service.list(currentUser(req).id) });
  };

  /** "key" is the full key. */
  create = async (req: Request, res: Response) => {
    const input = parse(createApiKeySchema, req.body);
    res.status(201).json(await this.service.create(currentUser(req).id, input));
  };

  update = async (req: Request, res: Response) => {
    const input = parse(updateApiKeySchema, req.body);
    res.json({ apiKey: await this.service.update(currentUser(req).id, idParam(req), input) });
  };

  regenerate = async (req: Request, res: Response) => {
    res.json(await this.service.regenerate(currentUser(req).id, idParam(req)));
  };

  reveal = async (req: Request, res: Response) => {
    res.json({ key: await this.service.reveal(currentUser(req).id, idParam(req)) });
  };

  revoke = async (req: Request, res: Response) => {
    res.json({ apiKey: await this.service.revoke(currentUser(req).id, idParam(req)) });
  };

  delete = async (req: Request, res: Response) => {
    await this.service.delete(currentUser(req).id, idParam(req));
    res.status(204).end();
  };
}
