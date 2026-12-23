import type { Request, Response } from "express";
import { currentUser } from "../middleware/authenticate.ts";
import { idParam, parse } from "../middleware/validate.ts";
import { askSchema, renameConversationSchema, startConversationSchema } from "../schemas/conversation.schemas.ts";
import type { ConversationService } from "../services/conversation.service.ts";

export class ConversationController {
  constructor(private readonly service: ConversationService) {}

  list = async (req: Request, res: Response) => {
    res.json({ conversations: await this.service.list(currentUser(req).id) });
  };

  get = async (req: Request, res: Response) => {
    res.json(await this.service.get(currentUser(req).id, idParam(req)));
  };

  start = async (req: Request, res: Response) => {
    const { knowledgeBaseId, question } = parse(startConversationSchema, req.body);
    res.status(201).json(await this.service.start(currentUser(req).id, knowledgeBaseId, question));
  };

  ask = async (req: Request, res: Response) => {
    const { question } = parse(askSchema, req.body);
    res.status(201).json(await this.service.ask(currentUser(req).id, idParam(req), question));
  };

  rename = async (req: Request, res: Response) => {
    const { title } = parse(renameConversationSchema, req.body);
    res.json({ conversation: await this.service.rename(currentUser(req).id, idParam(req), title) });
  };

  delete = async (req: Request, res: Response) => {
    await this.service.delete(currentUser(req).id, idParam(req));
    res.status(204).end();
  };
}
