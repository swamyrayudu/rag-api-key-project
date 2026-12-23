import type { Request, Response } from "express";
import { currentUser } from "../middleware/authenticate.ts";
import { idParam, parse } from "../middleware/validate.ts";
import { askSchema, renameConversationSchema, startConversationSchema } from "../schemas/conversation.schemas.ts";
import type { ConversationService } from "../services/conversation.service.ts";
import type { AnswerProgress } from "../services/gemini.service.ts";
import { sendEvent } from "../utils/event-stream.ts";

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
    await this.reply(req, res, (progress) => this.service.start(currentUser(req).id, knowledgeBaseId, question, progress));
  };

  ask = async (req: Request, res: Response) => {
    const { question } = parse(askSchema, req.body);
    await this.reply(req, res, (progress) => this.service.ask(currentUser(req).id, idParam(req), question, progress));
  };

  rename = async (req: Request, res: Response) => {
    const { title } = parse(renameConversationSchema, req.body);
    res.json({ conversation: await this.service.rename(currentUser(req).id, idParam(req), title) });
  };

  delete = async (req: Request, res: Response) => {
    await this.service.delete(currentUser(req).id, idParam(req));
    res.status(204).end();
  };

  /** The website asks for an event stream, to show the answer while it is written. Others get plain JSON. */
  private async reply(
    req: Request,
    res: Response,
    run: (progress?: AnswerProgress) => Promise<unknown>,
  ) {
    if (!req.get("accept")?.includes("text/event-stream")) {
      res.status(201).json(await run());
      return;
    }
    const answer = await run({
      text: (piece) => sendEvent(res, "text", piece),
      restart: () => sendEvent(res, "restart", null),
    });
    sendEvent(res, "done", answer);
    res.end();
  }
}
