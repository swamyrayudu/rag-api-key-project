# API platform: implementation plan

Adds API keys, a gateway, quotas and Razorpay billing on top of the existing RAG app.
Status: all phases are built and tested locally. Not done: the live database has not been migrated, and no real payment was made
in Razorpay Test Mode, because that needs your keys. The release checklist is in the [README](../README.md).

## 1. What exists today

| Area | Finding | Consequence |
| --- | --- | --- |
| Hosting | Express runs **inside one Vercel function** (`pages/api/[...path].ts`). `npm run api` can also run it on its own | New routes work on both without extra setup |
| Layers | routes, controllers, services, repositories, connected in `container.ts` | New code follows the same layers |
| RAG entry point | `AnswerService.answer({ userId, knowledgeBaseId, question, history })` | The gateway calls exactly this. No RAG code is copied |
| Sign-in | Google, then our own JWT in a cookie **or** `Authorization: Bearer` | API keys need their own middleware, mounted before the JWT check |
| Users | No role and no suspended flag | Two new columns are needed for the admin area |
| Database | Six tables, RLS on everywhere, ids are UUIDs. The live database matches both migrations | A normal Drizzle migration can be added |
| Redis | Upstash, Lua works, eviction is off | Suitable for atomic quota checks |
| Existing limit | 10 questions a minute per user on the website, and it lets requests through when Redis is down | Stays as it is. API quotas are separate and stricter |
| Baseline | Typecheck and lint clean, 62 tests pass, 3 skipped (they need a test Redis) | Every phase must keep this green |

## 2. Where the brief needs a decision

The "Plan" column is what will be built unless you say otherwise.

| # | Issue | Plan |
| --- | --- | --- |
| 1 | **Free's 1,000 per month can never be reached.** A calendar month touches at most 6 weeks, so 100 per week allows at most 600 | Build it as written. Limits are data, so they can be changed at any time |
| 2 | **Vercel Hobby is for personal or non-commercial use** (Vercel Terms, section 4). Selling Pro appears to fall outside that | Develop on Hobby. Change plan or host before taking live payments |
| 3 | **On unpaid Gemini, Google may use prompts and answers to improve its products, and people may review them.** Customers' document passages are part of the prompt | Enable Gemini billing before outside customers use the API, or tell them clearly |
| 4 | One Gemini key serves every customer, and its limits are separate from our quotas | A Gemini limit returns 503, never "your quota is used up" |
| 5 | The brief suggests Render for Express, but the app already runs on Vercel on one domain | Stay on one domain. Moving would mean reworking cookies, CORS and the proxy setting |
| 6 | The brief checks quota (7-9) before the body (10), but also says only valid requests count | Validate first, then check and count in one atomic step |
| 7 | The example id is `kb_123`, but real ids are UUIDs | Keep UUIDs and show them in the docs and dashboard |
| 8 | No Pro price is given | Pro cannot be bought until an admin sets a price |
| 9 | There is no email provider | Payment problems show as a dashboard banner. Razorpay also emails customers about failed charges |
| 10 | The app is called RAGFlow, the brief says AskDoc | Keys start with `askdoc_live_`. The app's name is not changed |

**Local development probably uses the live database.** `scripts/update-vercel-database.mjs` copies `DATABASE_URL` from
`.env` to production, so `npm run setup` on this computer would change production. Migrations will only run there
after you agree. Tests use an in-process Postgres.

## 3. Request flow

```
POST /api/v1/rag/query
  1. Read the key, hash it, find key + owner + subscription + plan (one query)     401 / 403
  2. Key active and not expired, account not suspended
  3. Validate the body, check the knowledge base belongs to the owner              422 / 404
  4. One Lua script: check minute, week and month for account AND key, then count  429
  5. Insert the api_usage row (request_id is unique)
  6. AnswerService.answer(...)                                                     existing code
  7. Update status and time, write the request log, send the answer
```

* The key lookup is not cached, so revoking a key works on the next request.
* Invalid keys are limited per IP address to stop guessing.
* API keys only work on the gateway. They cannot manage keys, billing or documents, and a login token does not work here.
* CORS stays off: a key used in browser code would be public.
* Existing Gemini error texts mention our key and quota, so the gateway replaces them with neutral ones.

## 4. API keys

* Format: `askdoc_live_` plus 32 random bytes (base64url). The owner can copy it at any time.
* Stored: SHA-256 hash (unique) and a short prefix for display. A slow password hash adds nothing to a 256-bit random value.
* Also stored: the full key, encrypted with AES-256-GCM, in its own table `api_key_secrets`. This replaces the first plan
  "store only hashes, show once", as decided on 24 December 2026. The price: someone with the database **and** the server's
  secret could read the keys.
* States: `active`, `disabled` (can be enabled again), `revoked` (final). Expiry is a date, checked on each request.
* Regenerate replaces the hash on the same row: the old key stops at once and its usage history stays.
* **Deleting a key keeps its usage rows** (`ON DELETE SET NULL`). Otherwise deleting a key would reset the quota.
* `last_used_at` is written at most once a minute per key.

## 5. Quotas

**Redis decides, Postgres remembers.**

* Minute: a sorted set covering a rolling 60 seconds, using Redis's own clock.
* Week and month: counters named after the UTC week (from Monday) and month, so a reset is simply a new name.
* One script checks everything and only then counts, so parallel requests cannot slip through.
* Account limits come from the plan. A key can have its own lower limits. New keys never add quota.
* If a counter is missing, it is rebuilt from `api_usage`.
* **If Redis is down, the gateway answers 503.** Letting requests through would mean unlimited use.

| Case | Counted? |
| --- | --- |
| Answer sent, including a saved answer or "not found in the documents" | Yes |
| Rejected: bad key, invalid body, unknown knowledge base, over quota | No |
| Gemini unavailable or out of quota, or our own error | Week and month are given back once. The minute is not, to protect Gemini from retry storms |
| Gemini declined the question | Yes |
| Retry with the same `Idempotency-Key` and same body within 24 hours | Gets the saved answer without asking Gemini. Not counted in week and month, still uses the minute limit. Without a saved answer (the first try failed or still runs) it counts normally |
| Same `Idempotency-Key`, different body | Rejected with 409 |

A subscription change takes effect at once, but **counters continue**: windows follow the UTC calendar, not the billing
date. Someone who used 2,500 requests on Pro and returns to Free waits for the next month.

## 6. Billing

**What a customer may use is calculated from the subscription and the clock, never stored as a flag.**
A missed webhook therefore cannot leave Pro switched on forever.

| Razorpay status | Plan in effect |
| --- | --- |
| none, `created`, `authenticated`, `expired` | Free |
| `active` | Pro until the paid period ends, plus the grace period |
| `active` with cancellation requested | Pro until the paid period ends |
| `pending` (renewal failed, Razorpay is retrying) | Pro until the paid period ends, plus the grace period (default 3 days) |
| `halted`, `paused`, `completed` | Pro until the paid period ends, then Free |
| `cancelled` | Free at once if ended immediately, otherwise at the end of the period |

* **Checkout:** the server creates the subscription, then checks `HMAC(payment_id|subscription_id)` using its own
  subscription id. That only shows "confirming". Pro starts when Razorpay reports the subscription as active.
* **Webhook:** `POST /api/webhooks/razorpay` is mounted before `express.json()` because the signature covers the raw body.
  1. Verify the signature and store `x-razorpay-event-id` (unique).
  2. Ask Razorpay for the subscription's current state, because events can arrive twice or out of order.
  3. In one transaction, lock the row, save subscription and payment, and mark the event processed.
  4. On failure answer 500, so Razorpay tries again. It waits only 5 seconds, so a request to Razorpay is stopped after 4 seconds.
* A manual resend from Razorpay has a new event id, so payments are also unique by `razorpay_payment_id`.
* **Daily check:** compares open subscriptions with Razorpay, in case webhooks were missed. Razorpay disables a webhook
  that fails for 24 hours.
* **Price changes** create a new Razorpay plan, because its API has no call to edit one. Existing customers keep their price.
* Razorpay settings are optional in `env.ts`. If they were required, a missing one would take the whole site down.

**Deleting an account must cancel its Razorpay subscription first.** Today's delete would leave the customer being charged.
If Razorpay cannot be reached, the deletion stops with a clear message.

## 7. Database changes

New tables follow section 7 of the brief, all with RLS on. Additions to it:

| Table | Addition | Why |
| --- | --- | --- |
| `users` | `role`, `status` (Phase 7) | Admin access, suspension. Not added earlier, because sign-in reads every column of `users` and would fail until the database is migrated |
| `api_keys` | limits per minute, week, month | Per-key limits on the Free plan: 5, 50, 500. Set by the server, customers cannot change them |
| `plans` | price in paise, `features` with key count, log retention and grace days | No amounts or limits in code |
| `razorpay_plans` (new) | plan, mode, amount, Razorpay id | Price changes, separate test and live plans |
| `subscriptions` | `mode`, `paid_count`, `ended_at`, `short_url`; only one open subscription per user (partial unique index) | A double click cannot create two |
| `payments` | `razorpay_invoice_id`; user link becomes empty on account deletion | Invoices, bookkeeping |
| `api_usage` | `counted` | Give-backs, safe retries, rebuilding counters. The `Idempotency-Key` and its answer are kept in Redis for 24 hours |
| `webhook_events` | `error`, `attempts` | Admin view of failures |
| `gemini_usage` (new) | daily tokens and requests per model | Admin view of Gemini use |

`api_usage` has one row per accepted request and is the quota record. `request_logs` also holds rejected requests from known
keys. Repeated 429s are logged once a minute per key, so hammering the API cannot fill the database. Old logs are
removed daily.

**Release order: migrate first, then deploy.** Without the new table only the API key routes fail. From Phase 7 on,
sign-in would fail too.
`docs/supabase.sql` is updated together with each migration.

## 8. Pages

| Page | Address |
| --- | --- |
| Overview, API keys, usage, logs, billing, playground | `/dashboard/api`, `/dashboard/api-keys`, `/dashboard/usage`, `/dashboard/logs`, `/dashboard/billing`, `/dashboard/playground` |
| Documentation (public) | `/docs` |
| Account settings | `/settings` (exists) |
| Admin | `/admin`, checked by the server on every request |

The current `/dashboard` stays. The playground calls the real gateway with a key you paste. The key stays in memory and
the request counts, so it behaves exactly as it does for customers.

## 9. Phases

Each phase ends with typecheck, lint, all old tests and its own new tests passing.

| Phase | Work | Done when |
| --- | --- | --- |
| 2. Keys (done) | Migration for `api_keys`, key service, key routes, key middleware | Create, list, rename, disable, regenerate, revoke, expire and delete work. No response or log contains a full key or hash. Other users get 404 |
| 3. Gateway (done) | `/api/v1/rag/query`, error format, request ids, `api_usage`, `request_logs`. **Not deployed before Phase 4**, because it has no limits yet | A key gets the same answer as the website. All existing chat tests pass unchanged |
| 4. Quotas (done, real Redis not tested) | `plans` table, Lua script, rebuild, give-back, headers, idempotency, limits for invalid keys and for rejected requests | 100 parallel requests at a limit of 10 let exactly 10 through on a **real Redis**. Monday, month end and leap day resets pass |
| 5. Dashboard (done) | Plan lookup, overview, keys, usage charts, logs, playground, docs | Checked in the browser on desktop and mobile, with 80% and 100% warnings |
| 6. Razorpay (done, real Test Mode not tested) | Plans, checkout, verification, webhooks, daily check | A real Test Mode payment turns Pro on. Fake signatures, duplicates and wrong order are handled |
| 7. Billing and admin (done) | `users.role` and `users.status`, cancel, failed payments, account deletion, admin area, Gemini usage | Cancelled users keep Pro until the period ends. Non-admins get 403 on every admin route |
| 8. Release (checklist open) | Security review, load test with a stand-in for Gemini, README, release checklist | Checklist complete. Live keys are added by you |

## 10. What is needed from you

| Before | Needed |
| --- | --- |
| Phase 4 | A Redis used only for tests, without Docker: for example a second free Upstash database, with its address in `TEST_REDIS_URL` |
| First deployment | Your go-ahead to migrate the live database |
| Phase 6 | Razorpay Test Mode key id, secret and webhook secret, added to `.env` by you. A public address (tunnel or preview) for webhooks |
| Phase 6 | The Pro price in rupees |
| Phase 7 | The email address of the first admin |
| Live payments | Decisions on rows 2 and 3 in section 2, and an activated Razorpay account with Subscriptions enabled |

## 11. Known limits

* Deleting an account and signing up again gives a fresh Free quota.
* If a function dies halfway through a request, that request stays counted.
* Razorpay requires a number of billing cycles (`total_count`), and its documentation gives two different maximums
  (10 and 100 years). Phase 6 will use a value within both.

## Measured locally

One computer, in-process Postgres and Redis, and a stand-in for Gemini that takes 0.5 seconds. These numbers show that the
counting is right under load. They do not predict production speed.

| Test | Result |
| --- | --- |
| 2,513 requests, 20 and then 100 at a time | All answered. 95% within 0.5 and 1.1 seconds. Usage rows, logs and the Redis counter all say 2,513 |
| 150 requests at once with a limit of 30 a minute | Exactly 30 answered, 120 refused with 429 |

Not measured: a real Redis, a real Gemini key and real Razorpay.
