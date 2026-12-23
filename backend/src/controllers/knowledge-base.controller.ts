import type { Request, Response } from "express";
import { currentUser } from "../middleware/authenticate.ts";
import { idParam, parse } from "../middleware/validate.ts";
import { createKnowledgeBaseSchema, updateKnowledgeBaseSchema } from "../schemas/knowledge-base.schemas.ts";
import type { KnowledgeBaseService } from "../services/knowledge-base.service.ts";

export class KnowledgeBaseController {
  constructor(private readonly service: KnowledgeBaseService) {}

  list = async (req: Request, res: Response) => {
    res.json({ knowledgeBases: await this.service.list(currentUser(req).id) });
  };

  get = async (req: Request, res: Response) => {
    res.json({ knowledgeBase: await this.service.get(currentUser(req).id, idParam(req)) });
  };

  create = async (req: Request, res: Response) => {
    const input = parse(createKnowledgeBaseSchema, req.body);
    res.status(201).json({ knowledgeBase: await this.service.create(currentUser(req).id, input) });
  };

  update = async (req: Request, res: Response) => {
    const input = parse(updateKnowledgeBaseSchema, req.body);
    res.json({ knowledgeBase: await this.service.update(currentUser(req).id, idParam(req), input) });
  };

  delete = async (req: Request, res: Response) => {
    await this.service.delete(currentUser(req).id, idParam(req));
    res.status(204).end();
  };
}
