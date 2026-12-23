export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

interface Options {
  method?: string;
  body?: unknown;
}

/** Calls our API. The login cookie is sent automatically because the API is on the same domain. */
export async function api<T>(path: string, options: Options = {}): Promise<T> {
  return readJson<T>(await send(path, options));
}

export interface AnswerProgress {
  text(piece: string): void;
  /** The answer broke off and is written again: forget the text so far. */
  restart(): void;
}

/** Like api(), but "progress" receives the answer piece by piece while the AI is still writing it. */
export async function apiStream<T>(path: string, body: unknown, progress: AnswerProgress): Promise<T> {
  const response = await send(path, { method: "POST", body }, "text/event-stream");
  if (!response.body || !response.headers.get("content-type")?.startsWith("text/event-stream")) {
    return readJson<T>(response);
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
    if (done) throw new ApiError(0, "NETWORK", "The connection was lost before the answer was complete. Please try again.");
    buffer += value;
    const blocks = buffer.split("\n\n");
    buffer = blocks.pop()!; // may still be incomplete
    for (const block of blocks) {
      const [event, data] = parseEvent(block);
      if (event === "text") progress.text(data as string);
      if (event === "restart") progress.restart();
      if (event === "done") return data as T;
      if (event === "error") {
        const { code, message } = data as { code: string; message: string };
        throw new ApiError(response.status, code, message);
      }
    }
  }
}

/** One block is "event: <name>", a line break, and "data: <JSON>". */
function parseEvent(block: string): [event: string, data: unknown] {
  const [event = "", data = ""] = block.split("\n");
  return [event.slice("event: ".length), JSON.parse(data.slice("data: ".length))];
}

async function send(path: string, options: Options, accept = "application/json"): Promise<Response> {
  try {
    return await fetch(`/api/v1${path}`, {
      method: options.method ?? "GET",
      headers: {
        Accept: accept,
        ...(options.body !== undefined && { "Content-Type": "application/json" }),
      },
      ...(options.body !== undefined && { body: JSON.stringify(options.body) }),
    });
  } catch {
    throw new ApiError(0, "NETWORK", "You seem to be offline. Check your connection and try again.");
  }
}

async function readJson<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(
      response.status,
      data?.error?.code ?? "UNKNOWN",
      data?.error?.message ?? "Something went wrong. Please try again.",
    );
  }
  return data as T;
}

export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong. Please try again.";

/** After signing out. A full page load on purpose: it wipes the previous person's data from memory. */
export function goToLogin() {
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign("/login");
}
