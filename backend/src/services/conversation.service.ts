import { HISTORY_MESSAGES } from "../config/constants.ts";
import type { ConversationRepository } from "../repositories/conversation.repository.ts";
import { notFound } from "../utils/errors.ts";
import type { AnswerService } from "./answer.service.ts";
import type { AnswerProgress } from "./gemini.service.ts";
import type { KnowledgeBaseService } from "./knowledge-base.service.ts";

const TITLE_LENGTH = 80;

export class ConversationService {
  constructor(
    private readonly repo: ConversationRepository,
    private readonly knowledgeBases: KnowledgeBaseService,
    private readonly answers: AnswerService,
  ) {}

  list(userId: string) {
    return this.repo.list(userId);
  }

  async get(userId: string, id: string) {
    const conversation = await this.findOwned(userId, id);
    return { conversation, messages: await this.repo.listMessages(id) };
  }

  async start(userId: string, knowledgeBaseId: string, question: string, progress?: AnswerProgress) {
    await this.knowledgeBases.get(userId, knowledgeBaseId);
    const askedAt = new Date();
    const answer = await this.answers.answer({ userId, knowledgeBaseId, question, history: [] }, progress);
    const title = question.length > TITLE_LENGTH ? `${question.slice(0, TITLE_LENGTH - 1).trimEnd()}…` : question;
    return this.repo.createWithExchange(
      { userId, knowledgeBaseId, title },
      { question, askedAt, answer: answer.content, sources: answer.sources },
    );
  }

  async ask(userId: string, id: string, question: string, progress?: AnswerProgress) {
    const conversation = await this.findOwned(userId, id);
    const askedAt = new Date();
    const history = await this.repo.listRecentMessages(id, HISTORY_MESSAGES);
    const answer = await this.answers.answer(
      {
        userId,
        knowledgeBaseId: conversation.knowledgeBaseId,
        question,
        history: history.map(({ role, content }) => ({ role, content })),
      },
      progress,
    );
    const messages = await this.repo.addExchange(id, {
      question,
      askedAt,
      answer: answer.content,
      sources: answer.sources,
    });
    return { conversation, messages };
  }

  async rename(userId: string, id: string, title: string) {
    const conversation = await this.repo.rename(userId, id, title);
    if (!conversation) throw notFound("Conversation");
    return conversation;
  }

  async delete(userId: string, id: string) {
    if (!(await this.repo.delete(userId, id))) throw notFound("Conversation");
  }

  private async findOwned(userId: string, id: string) {
    const conversation = await this.repo.find(userId, id);
    if (!conversation) throw notFound("Conversation");
    return conversation;
  }
}
