import type { Request, Response } from "express";
import { currentUser } from "../middleware/authenticate.ts";
import { idParam, parse } from "../middleware/validate.ts";
import { completeUploadSchema, listDocumentsSchema, requestUploadSchema } from "../schemas/document.schemas.ts";
import type { DocumentService } from "../services/document.service.ts";

export class DocumentController {
  constructor(private readonly service: DocumentService) {}

  requestUpload = async (req: Request, res: Response) => {
    const input = parse(requestUploadSchema, req.body);
    res.status(201).json(await this.service.requestUpload(currentUser(req).id, idParam(req), input));
  };

  completeUpload = async (req: Request, res: Response) => {
    const { ticket } = parse(completeUploadSchema, req.body);
    res.status(201).json({ document: await this.service.completeUpload(currentUser(req).id, ticket) });
  };

  list = async (req: Request, res: Response) => {
    const { knowledgeBaseId } = parse(listDocumentsSchema, req.query);
    res.json({ documents: await this.service.list(currentUser(req).id, knowledgeBaseId) });
  };

  get = async (req: Request, res: Response) => {
    res.json({ document: await this.service.get(currentUser(req).id, idParam(req)) });
  };

  retry = async (req: Request, res: Response) => {
    res.status(202).json({ document: await this.service.retry(currentUser(req).id, idParam(req)) });
  };

  delete = async (req: Request, res: Response) => {
    await this.service.delete(currentUser(req).id, idParam(req));
    res.status(204).end();
  };
}
