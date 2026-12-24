import { API_ERRORS } from "./api-errors";

/** Instructions for a developer's AI coding agent. It never contains an API key: people paste this into chats. */
export function agentPrompt(origin: string, knowledgeBaseId?: string): string {
  const errors = API_ERRORS.map(([status, code, meaning, action]) => `- ${status} ${code}: ${meaning} ${action}`).join("\n");
  return `Add the document question API described below to this project. It answers questions from my own PDF documents and names the pages it used.

## How to work
1. Look at this project first. Use its language, framework, HTTP client, folder structure, code style and test tools. Do not add a dependency if the project can already send HTTP requests.
2. Find where this feature belongs. If that is not clear, ask me before you write code.
3. Write one small server-side module with a function that takes a question and returns the answer with its sources. Then use it where the feature belongs.
4. Do not change unrelated code.

## API key and settings
- Read the key from the environment variable ASKDOC_API_KEY and the knowledge base from ASKDOC_KNOWLEDGE_BASE_ID.
- ASKDOC_KNOWLEDGE_BASE_ID is ${knowledgeBaseId ?? "the ID of my knowledge base. I will fill it in"}.
- Add both names to the example environment file if there is one, without the real key. I will set the key myself. Do not ask me for it, and never print, log or commit it.
- Call the API only from the server. The key must never reach a browser or a mobile app. If a web page needs answers, add a server route that calls the API, and protect it with this project's sign-in or a rate limit, because every call uses up my quota.
- If a setting is missing, fail with a clear message that names it.

## Request
POST ${origin}/api/v1/rag/query
Authorization: Bearer <ASKDOC_API_KEY>
Content-Type: application/json
Idempotency-Key: <a new UUID for each question>

{ "question": "How long is the warranty?", "knowledgeBaseId": "<ASKDOC_KNOWLEDGE_BASE_ID>" }

- question: 1 to 2,000 characters. knowledgeBaseId: a UUID.
- Every question stands alone. The API does not remember earlier ones.
- There is no streaming. Use a timeout of 60 seconds.

## Response with status 200
{
  "success": true,
  "requestId": "req_...",
  "answer": "The warranty lasts 24 months [1].",
  "sources": [
    { "citation": 1, "documentId": "...", "filename": "laptop-manual.pdf", "pageNumber": 12, "excerpt": "...", "similarity": 0.83 }
  ]
}

- [1] in the answer points to the source whose citation is 1. Show the file name and page to the user where that makes sense.
- An empty sources list means that the documents do not contain the answer. This is not an error.
- The answer can contain Markdown. Treat it as untrusted text: never insert it into a page as raw HTML, and never run it.

## Errors
{ "success": false, "requestId": "req_...", "error": { "code": "...", "message": "..." } }

${errors}

- Decide by error.code, not by the message. Log the requestId, but not the key.
- Retry only after RATE_LIMIT_EXCEEDED, RATE_LIMITED, status 500, status 503, a timeout or a broken connection. Try at most 3 times in total, wait longer each time, and wait at least as many seconds as the Retry-After header says.
- Use the same Idempotency-Key for all tries of one question. If its answer was already ready, I get it again without using up my quota.
- Never retry QUOTA_EXCEEDED automatically. The reset can be days away, see usage.resetAt in the response.
- Show the user a short, friendly message when it fails.

## When you are done
- Add tests with a fake HTTP response: a normal answer, empty sources, QUOTA_EXCEEDED, and a 503 that succeeds on the second try. Tests must not call the real API.
- Run the project's tests and checks.
- Tell me which files you changed, which environment variables I have to set, and how to try it with one real question.
`;
}
