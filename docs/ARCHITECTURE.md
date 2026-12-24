# RAGFlow architecture

RAGFlow answers questions from PDFs you upload. "RAG" (Retrieval-Augmented Generation) means:
find the passages that matter first, then ask the AI to answer **from those passages only**.

## 1. The big picture

```
Browser (Next.js pages, React)
   |  /api/v1/*  JSON, httpOnly login cookie          | PDF bytes, one-time signed URL
   v                                                  v
Express app inside one Vercel function          Supabase Storage
   |            |              |                (private bucket "rag-documents")
   v            v              v
Supabase     Redis          Gemini API
Postgres     (BullMQ        (embeddings
+ pgvector    job queue)     + answers)
```

Everything ships as **one Vercel project**. `pages/api/[...path].ts` hands every `/api/*` request to
Express, so pages and API share one domain. That means no CORS setup and a simple, safe login cookie.

## 2. Decisions that come from running on Vercel

| Vercel fact | What we do |
| --- | --- |
| Function request bodies are capped at 4.5 MB | The browser uploads the PDF straight to Supabase Storage with a short-lived signed URL. The server then checks the real file before accepting it. |
| No always-on processes | The BullMQ worker runs in **bursts**: it starts after an upload, works until the queue is empty or its time budget is used up, then closes cleanly. |
| Functions stop after 300 s (Hobby) | Embeddings are saved batch by batch. A large PDF that runs out of time continues where it stopped, in the next burst. |
| Cron runs once per day on Hobby | Cron is only a safety net. While a document is pending, opening or polling the document list also wakes the worker. |
| No IPv6 | Use Supabase's transaction pooler (port 6543), with prepared statements turned off. Each connection waits for an answer before it sends the next query (`db/client.ts`), because the pooler can lose one otherwise and the page would load forever. |

If you later want a permanent worker (Railway, Fly.io, a VM), set `WORKER_MODE=external` and run
`npm run worker` there. It is the same worker code and shuts down gracefully on SIGTERM.

## 3. Folder structure

```
app/                    Next.js pages (App Router)
components/             React components (ui/ = shadcn)
lib/                    Browser-side API client and form schemas
pages/api/[...path].ts  Bridge: Vercel function -> Express
backend/src/
  config/               Environment variables, validated with Zod
  db/                   Drizzle schema, client, SQL migrations
  routes/               URL -> controller
  controllers/          HTTP only: read the request, call a service, send the response
  services/             Business logic (auth, documents, RAG)
  repositories/         Database queries only
  middleware/           Auth, validation, rate limits, error handler
  workers/              BullMQ worker
  utils/                Chunker, retry, errors
  container.ts          Creates every service and connects them
backend/tests/          Vitest
```

## 4. Database

```
users 1-* knowledge_bases 1-* documents 1-* document_chunks (embedding vector(768))
      1-* conversations (belongs to one knowledge base) 1-* messages
      1-* api_keys 1-1 api_key_secrets
      1-* api_usage, request_logs (keep their rows when the key is deleted)
      1-* subscriptions 1-* payments (payments stay when the account is deleted)
plans 1-* razorpay_plans 1-* subscriptions          webhook_events, gemini_usage (belong to nobody)
```

* Deleting a parent deletes its children (`ON DELETE CASCADE`).
* **The database itself blocks cross-user mixing.** A document stores both `knowledge_base_id` and
  `user_id`, and a composite foreign key requires that pair to exist in `knowledge_bases`. A bug
  in our code cannot attach a file to someone else's knowledge base. Conversations and chunks do the same.
* **Row Level Security is on for every table, with no policies.** Supabase publishes the `public` schema
  over a REST API, so without this anyone holding the public anon key might read `users`.
  Our server connects as the table owner, which is not affected.
* Three columns differ from the original spec: `messages.sources` (so old answers keep their citations),
  `users.google_id` (which replaces `password_hash`), and
  `users.token_version` (so "sign out everywhere" can cancel old logins).

**Why 768 numbers per vector?** `gemini-embedding-001` returns 3072 by default and supports 768.
768 takes a quarter of the space, and pgvector's HNSW index only supports up to 2000 dimensions.
Google only normalises the 3072 size, so we normalise the 768 vectors ourselves.

## 5. RAG workflow

**When a PDF is uploaded (background)**

1. **Extract**: download from private storage and read the text page by page with `unpdf`, a build of
   Mozilla's PDF.js made for serverless. Damaged, password-protected and scanned (no text) PDFs
   fail with a clear message.
2. **Chunk**: group whole sentences up to `CHUNK_SIZE` characters. Each chunk repeats the last
   sentences of the one before it (`CHUNK_OVERLAP`), so an idea on the border is not lost. A chunk never
   crosses a page, so its page number is always right.
3. **Embed**: Gemini turns each chunk into 768 numbers that represent its *meaning*.
4. **Store**: text, page number and vector go into `document_chunks`.

**When a question is asked**

The PDF is never read here. Everything comes from what was stored in Supabase after the upload.

Before these steps, the app looks in Redis for a saved answer to the same question about the same documents.
If there is one, it is shown at once, with no search and no Gemini request. Adding or deleting a document
makes older answers unusable, "not found" is never saved, and every saved answer expires after 24 hours.

1. Embed the question. For a follow-up ("and what about its price?") the previous question is added as a
   second search, in the same API call.
2. pgvector finds the closest chunks, only inside this user's selected knowledge base, and drops
   everything below `RETRIEVAL_MIN_SIMILARITY`.
3. Nothing relevant? Say so **without calling Gemini**. That saves quota and prevents invented answers.
4. Otherwise send numbered passages plus the question to Gemini Flash, with instructions to use only
   those passages and cite them as `[1]`, `[2]`.
5. While Gemini writes, each piece of text goes straight to the browser (Server-Sent Events), which types it out.
   A client that does not ask for `text/event-stream`, such as Postman, gets one JSON reply at the end instead.
6. Match the citations back to file names and page numbers and save the conversation. If Google breaks
   an answer off halfway, the text is cleared and written again. An unfinished answer is never saved.

**When another program asks (API gateway)**

`POST /api/v1/rag/query` with `Authorization: Bearer askdoc_live_...` and `{ "question", "knowledgeBaseId" }` returns
`{ success, requestId, answer, sources }`. It runs the same `AnswerService` as the website, without a conversation.

* It has its own router (`routes/gateway.ts`), mounted before the website's API: own sign-in, body parser and errors.
* A row in `api_usage` is written **before** the work starts, so no answer is given without a record. Rejected requests
  are only in `request_logs`. Neither table contains questions or answers.
* The log is saved before the response is sent, because Vercel may pause a function as soon as it has answered.
* Problems with our Gemini key or quota become a neutral 503. A 429 would look like the customer's own limit.

**Request limits.** Redis decides, Postgres remembers.

* One Lua script checks minute, week and month, for the account and for the key, and only then counts. Redis runs one
  script at a time, so parallel requests cannot slip through together.
* The minute is a rolling 60 seconds. Week (from Monday) and month follow the UTC calendar: their counters have the
  period in their name, so a reset is simply a new name.
* A missing counter is rebuilt from `api_usage`. That is also why deleting a key keeps its usage rows.
* If Redis is down the API answers 503. Letting requests through would mean unlimited use of a paid resource.
* If our side fails (500 and above), week and month are given back, but not the minute. That slows down retry storms.
* A repeat with the same `Idempotency-Key` within 24 hours gets the saved answer and does not count in week and month.
  What is not counted never reaches Gemini, otherwise one key would be a way around the limits. The key is kept in Redis
  with a hash of the request, so it cannot be reused for another question.

**Payments.** What a customer may use is calculated from the subscription and the clock. There is no "is Pro" switch.

* The browser and the webhooks are only a reason to look. Our server always asks Razorpay for the current state, so
  repeated, late and out-of-order messages are harmless, and nobody gets Pro because a browser says so.
* Razorpay moves a subscription's dates forward **before** a renewal is paid. The paid period therefore grows only
  when the number of paid cycles grows.
* Each webhook is stored under its unique event id. If handling it fails, we answer 500 and Razorpay sends it again.
  A daily job compares all open subscriptions, in case messages were lost.
* Payment and subscription are saved in one transaction, with the subscription row locked.
* Razorpay plans cannot be edited, so a new price creates a new one. Existing customers keep their price.
* Deleting an account cancels its subscription first. If Razorpay cannot be reached, the account is not deleted.

## 6. Security

* Sign-in: Google only (OpenID Connect, authorization code flow with PKCE, `state` and `nonce`). We never see or
  store a password. People are matched by Google's permanent account id, not by email.
* Login token: after Google confirms who you are, we issue our own JWT in an `httpOnly`, `SameSite=Lax` cookie that page scripts cannot read. Postman can send
  the same token as `Authorization: Bearer`.
* Every query filters by the signed-in user's id. Someone else's item returns 404, not 403, so ids leak nothing.
* Uploads: the server picks the storage path. The bucket enforces size and type, and the server checks
  the file really starts with `%PDF-`.
* Text inside a PDF is treated as data. The prompt tells Gemini to ignore instructions found in documents.
* API keys (`askdoc_live_...`) are 256 random bits. Every use is checked against the database with
  a SHA-256 hash, so revoking a key works at once. The full key is also saved,
  encrypted (AES-256-GCM), so that its owner can copy it. It has its own table, `api_key_secrets`, which only that one
  route reads. The secret is in the server settings (`API_KEY_ENCRYPTION_SECRET`, or `JWT_SECRET`), not in the database.
* An API key cannot be used as a login, and a login token cannot be used as an API key. Managing keys needs a login.
* Failed database queries are logged without their values, which could be questions, email addresses or key hashes.
* Administrators are checked in the API on every request. The role can only be given with `npm run admin:grant`.
* A suspended account loses the website and all its API keys with the next request. Its subscription is not cancelled.
* Webhooks need Razorpay's signature over the exact bytes received. Card details never reach us.
* Test and live payments are kept apart: a test subscription gives nobody Pro in live mode.
* All keys stay on the server.

## 7. Free-tier quotas

Google shows your limits in AI Studio rather than publishing fixed numbers, so nothing here assumes one.
Embeddings go in small, spaced-out batches. A short rate limit (HTTP 429) or a 5xx error is retried with growing
waits that respect Google's suggested delay. A used-up *daily* quota is not hammered: it fails with a clear message, and
"Retry" later reuses the embeddings already paid for.
