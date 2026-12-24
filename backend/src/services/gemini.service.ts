import { ApiError, FinishReason, GoogleGenAI, type Content, type GenerateContentResponseUsageMetadata } from "@google/genai";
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

export interface GenerateInput {
  system: string;
  history: ChatTurn[];
  prompt: string;
}

/** Follows an answer while it is being written. */
export interface AnswerProgress {
  text(piece: string): void;
  /** The answer broke off and is written again: forget the text so far. */
  restart(): void;
}

export interface AnswerGenerator {
  generate(input: GenerateInput, progress?: AnswerProgress): Promise<string>;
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

export interface GeminiUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
}

interface GeminiOptions {
  apiKey: string;
  chatModel: string;
  fallbackChatModel: string;
  embeddingModel: string;
  maxOutputTokens: number;
  /** Called for every request to Google, also failed ones. Must not throw. */
  onUsage?: (usage: GeminiUsage) => void;
}

/** A person is waiting, so a model that does not start answering is given up on quickly. */
const FIRST_TEXT_TIMEOUT_MS = 12_000;
/** How long to go straight to the backup model after the main one failed, so not every question waits for it. */
const SKIP_MAIN_MODEL_MS = 5 * 60_000;
/** The longest silence allowed in the middle of an answer. */
const NEXT_TEXT_TIMEOUT_MS = 20_000;

export class GeminiService implements Embedder, AnswerGenerator {
  private readonly ai: GoogleGenAI;
  private skipMainModelUntil = 0;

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
    const model = this.options.embeddingModel;
    const response = await this.call(() => {
      this.options.onUsage?.({ model, inputTokens: 0, outputTokens: 0 }); // Google does not report tokens here
      return this.ai.models.embedContent({
        model,
        contents: texts,
        config: { taskType, outputDimensionality: EMBEDDING_DIMENSIONS, httpOptions: { timeout: 30_000 } },
      });
    });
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

  /**
   * Tries the main model once. If it is overloaded or out of quota, the backup model answers instead.
   * Google also breaks answers off halfway when it is busy. Then the answer starts over from the beginning.
   */
  async generate(input: GenerateInput, progress?: AnswerProgress) {
    const { chatModel, fallbackChatModel } = this.options;
    let started = false;
    const attempt = (model: string, attempts?: number) =>
      this.call(() => {
        if (started) progress?.restart();
        started = false;
        return this.streamAnswer(model, input, (text) => {
          started = true;
          progress?.text(text);
        });
      }, attempts);
    if (chatModel === fallbackChatModel || Date.now() < this.skipMainModelUntil) return attempt(fallbackChatModel);
    try {
      return await attempt(chatModel, 1);
    } catch (err) {
      const canFallBack = err instanceof GeminiError && (err.isTemporary || err.kind === "daily_quota");
      if (!canFallBack) throw err;
      this.skipMainModelUntil = Date.now() + SKIP_MAIN_MODEL_MS;
      return attempt(fallbackChatModel);
    }
  }

  /** Passes on each piece of the answer as Gemini writes it, and returns the whole answer at the end. */
  private async streamAnswer(
    model: string,
    { system, history, prompt }: GenerateInput,
    onText: (text: string) => void,
  ): Promise<string> {
    const contents: Content[] = [...history, { role: "user" as const, content: prompt }].map((turn) => ({
      role: turn.role === "assistant" ? "model" : "user",
      parts: [{ text: turn.content }],
    }));
    const giveUp = new AbortController();
    let timer = setTimeout(() => giveUp.abort(), FIRST_TEXT_TIMEOUT_MS);
    let answer = "";
    let blockReason: string | undefined;
    let finishReason: FinishReason | undefined;
    let tokens: GenerateContentResponseUsageMetadata | undefined;
    try {
      const stream = await this.ai.models.generateContentStream({
        model,
        contents,
        config: {
          systemInstruction: system,
          maxOutputTokens: this.options.maxOutputTokens,
          abortSignal: giveUp.signal,
        },
      });
      for await (const chunk of stream) {
        clearTimeout(timer);
        timer = setTimeout(() => giveUp.abort(), NEXT_TEXT_TIMEOUT_MS);
        blockReason = chunk.promptFeedback?.blockReason ?? blockReason;
        tokens = chunk.usageMetadata ?? tokens; // totals so far, so the last one counts
        finishReason = chunk.candidates?.[0]?.finishReason ?? finishReason;
        if (!chunk.text) continue;
        answer += chunk.text;
        onText(chunk.text);
      }
    } finally {
      clearTimeout(timer);
      this.options.onUsage?.({
        model,
        inputTokens: tokens?.promptTokenCount ?? 0,
        outputTokens: (tokens?.candidatesTokenCount ?? 0) + (tokens?.thoughtsTokenCount ?? 0),
      });
    }
    if (!answer.trim()) {
      const temporary = !blockReason && (!finishReason || finishReason === FinishReason.STOP);
      throw new GeminiError(temporary ? "unavailable" : "blocked", 0, {
        cause: new Error(`Empty answer, finish reason: ${finishReason ?? blockReason}`),
      });
    }
    return answer.trim();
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
