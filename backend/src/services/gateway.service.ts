import { createHash } from "node:crypto";
import type { RagQueryInput } from "../schemas/gateway.schemas.ts";
import { AppError } from "../utils/errors.ts";
import type { Answer, AnswerService } from "./answer.service.ts";
import type { ApiRequest, ApiUsageService } from "./api-usage.service.ts";
import type { EntitlementService } from "./entitlement.service.ts";
import { GeminiError } from "./gemini.service.ts";
import type { KnowledgeBaseService } from "./knowledge-base.service.ts";
import type { QuotaService, QuotaState, Reservation } from "./quota.service.ts";

/** Lets other programs use the same question answering as the website. It adds no RAG logic of its own. */
export class GatewayService {
  constructor(
    private readonly knowledgeBases: KnowledgeBaseService,
    private readonly answers: AnswerService,
    private readonly usage: ApiUsageService,
    private readonly entitlements: EntitlementService,
    private readonly quota: QuotaService,
  ) {}

  async query(
    request: ApiRequest,
    { knowledgeBaseId, question }: RagQueryInput,
    options: { idempotencyKey?: string; onAdmitted?: (state: QuotaState) => void } = {},
  ): Promise<Answer> {
    const { userId } = request.caller;
    const [{ plan }] = await Promise.all([
      this.entitlements.resolve(userId),
      this.knowledgeBases.get(userId, knowledgeBaseId), // someone else's knowledge base is "not found"
    ]);
    const reservation = await this.quota.admit(
      request.caller,
      request.requestId,
      plan,
      options.idempotencyKey ? { key: options.idempotencyKey, hash: fingerprint(knowledgeBaseId, question) } : undefined,
    );
    options.onAdmitted?.(reservation.tightest);

    try {
      await this.usage.start(request, reservation);
    } catch (err) {
      if (reservation.counted) await this.quota.giveBack(reservation);
      throw err;
    }
    try {
      if (!reservation.counted) return await this.savedAnswer(reservation);
      const answer = await this.answers.answer({ userId, knowledgeBaseId, question, history: [] });
      await this.quota.saveAnswer(reservation, JSON.stringify(answer));
      return answer;
    } catch (err) {
      // The database decides whether it is given back, so this can happen only once.
      if (isOurProblem(err) && (await this.usage.uncount(request.requestId))) await this.quota.giveBack(reservation);
      throw err;
    }
  }

  /** A request that is not counted must never reach the AI, or it would be a way around the limits. */
  private async savedAnswer(reservation: Reservation): Promise<Answer> {
    const saved = await this.quota.findAnswer(reservation);
    // It expired a moment ago. The next try is a normal request again.
    if (!saved) throw new AppError(503, "SERVICE_UNAVAILABLE", "The service is temporarily unavailable. Please try again later.");
    return JSON.parse(saved) as Answer;
  }
}

/** A question the AI declines still used the service. Everything else that fails here is not the customer's fault. */
function isOurProblem(err: unknown): boolean {
  if (err instanceof GeminiError) return err.kind !== "blocked";
  return !(err instanceof AppError) || err.status >= 500;
}

const fingerprint = (...parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
