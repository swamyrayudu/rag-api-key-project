import { ApiError, FinishReason, GoogleGenAI, type Content } from "@google/genai";
import { EMBEDDING_DIMENSIONS } from "../config/constants.ts";
import { AppError } from "../utils/errors.ts";
import { withRetry } from "../utils/retry.ts";

export interface Embedder {
  embedDocuments(texts: string[]): Promise<number[][]>;
  embedQueries(texts: string[]): Promise<number[][]>;
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface AnswerGenerator {
  generate(input: { system: string; history: ChatTurn[]; prompt: string }): Promise<string>;
}

type GeminiErrorKind = "rate_limit" | "daily_quota" | "unavailable" | "configuration" | "blocked";

const USER_MESSAGES: Record<GeminiErrorKind, string> = {
  rate_limit: "The AI service is busy. Please wait a minute and try again.",
  daily_quota: "Today's Gemini quota is used up. It resets at midnight Pacific time. Please try again after that.",
  unavailable: "The AI service is not responding right now. Please try again shortly.",
  configuration: "The AI service rejected our request. Please check the Gemini API key and model names.",
  blocked: "Gemini declined to answer this question. Try rephrasing it.",
};
const HTTP_STATUS: Record<GeminiErrorKind, number> = {
  rate_limit: 429,
  daily_quota: 429,
  unavailable: 503,
  configuration: 502,
  blocked: 422,
};

export class GeminiError extends AppError {
  constructor(
    readonly kind: GeminiErrorKind,
    readonly retryAfterMs = 0,
    options?: ErrorOptions,
  ) {
    super(HTTP_STATUS[kind], `AI_${kind.toUpperCase()}`, USER_MESSAGES[kind], undefined, options);
    this.name = "GeminiError";
  }

  /** Whether waiting a short while can help. */
  get isTemporary() {
    return this.kind === "rate_limit" || this.kind === "unavailable";
  }
}

interface GeminiOptions {
  apiKey: string;
  chatModel: string;
  fallbackChatModel: string;
  embeddingModel: string;
  maxOutputTokens: number;
}

/** A person is waiting for the answer, so an overloaded model is given up on quickly. */
const ANSWER_TIMEOUT_MS = 25_000;

export class GeminiService implements Embedder, AnswerGenerator {
  private readonly ai: GoogleGenAI;

  constructor(private readonly options: GeminiOptions) {
    this.ai = new GoogleGenAI({
      apiKey: options.apiKey,
      // Our own retry below understands Gemini's quota errors, so the SDK's is switched off.
      httpOptions: { retryOptions: { attempts: 1 } },
    });
  }

  embedDocuments(texts: string[]) {
    return this.embed(texts, "RETRIEVAL_DOCUMENT");
  }

  embedQueries(texts: string[]) {
    return this.embed(texts, "RETRIEVAL_QUERY");
  }

  /** Documents and questions are embedded differently, so that a question lands near its answer. */
  private async embed(texts: string[], taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY") {
    const response = await this.call(() =>
      this.ai.models.embedContent({
        model: this.options.embeddingModel,
        contents: texts,
        config: { taskType, outputDimensionality: EMBEDDING_DIMENSIONS, httpOptions: { timeout: 30_000 } },
      }),
    );
    const vectors = (response.embeddings ?? []).map((e) => e.values ?? []);
    if (vectors.length !== texts.length || vectors.some((v) => v.length !== EMBEDDING_DIMENSIONS)) {
      throw new GeminiError("configuration", 0, {
        cause: new Error(
          `Expected ${texts.length} vectors of ${EMBEDDING_DIMENSIONS} numbers, got ${vectors.length} of ${vectors[0]?.length}`,
        ),
      });
    }
    return vectors.map(normalize);
  }

  /** Tries the main model once. If it is overloaded or out of quota, the backup model answers instead. */
  async generate(input: { system: string; history: ChatTurn[]; prompt: string }) {
    const { chatModel, fallbackChatModel } = this.options;
    if (chatModel === fallbackChatModel) return this.generateWith(chatModel, input, 2);
    try {
      return await this.generateWith(chatModel, input, 1);
    } catch (err) {
      const canFallBack = err instanceof GeminiError && (err.isTemporary || err.kind === "daily_quota");
      if (!canFallBack) throw err;
      return this.generateWith(fallbackChatModel, input, 2);
    }
  }

  private async generateWith(
    model: string,
    { system, history, prompt }: { system: string; history: ChatTurn[]; prompt: string },
    attempts: number,
  ) {
    const contents: Content[] = [...history, { role: "user" as const, content: prompt }].map((turn) => ({
      role: turn.role === "assistant" ? "model" : "user",
      parts: [{ text: turn.content }],
    }));
    const response = await this.call(() =>
      this.ai.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction: system,
          maxOutputTokens: this.options.maxOutputTokens,
          httpOptions: { timeout: ANSWER_TIMEOUT_MS },
        },
      }),
      attempts,
    );
    const text = response.text?.trim();
    if (!text) {
      const reason = response.candidates?.[0]?.finishReason;
      const temporary = !response.promptFeedback?.blockReason && (!reason || reason === FinishReason.STOP);
      throw new GeminiError(temporary ? "unavailable" : "blocked", 0, {
        cause: new Error(`Empty answer, finish reason: ${reason ?? response.promptFeedback?.blockReason}`),
      });
    }
    return text;
  }

  private call<T>(request: () => Promise<T>, attempts = 3): Promise<T> {
    return withRetry(
      () =>
        request().catch((err: unknown) => {
          throw toGeminiError(err);
        }),
      {
        attempts,
        baseDelayMs: 1500,
        maxDelayMs: 12_000,
        retryAfter: (err) => (err instanceof GeminiError && err.isTemporary ? err.retryAfterMs : null),
      },
    );
  }
}

/** Google only normalises the full 3072 size. Without this, similarity scores would be wrong. */
export function normalize(vector: number[]): number[] {
  const length = Math.hypot(...vector);
  return length === 0 ? vector : vector.map((v) => v / length);
}

export function toGeminiError(err: unknown): GeminiError {
  if (err instanceof GeminiError) return err;
  // Anything without an HTTP status is a network problem or a timeout.
  if (!(err instanceof ApiError)) return new GeminiError("unavailable", 0, { cause: err });
  if (err.status === 429) {
    // The error text is JSON that names the exhausted quota and often how long to wait.
    if (/PerDay/i.test(err.message)) return new GeminiError("daily_quota", 0, { cause: err });
    const seconds = Number(/"retryDelay"\s*:\s*"([\d.]+)s"/.exec(err.message)?.[1] ?? 0);
    return new GeminiError("rate_limit", seconds * 1000, { cause: err });
  }
  const kind = err.status >= 500 || err.status === 408 ? "unavailable" : "configuration";
  return new GeminiError(kind, 0, { cause: err });
}
