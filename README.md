# RAGFlow

Upload PDFs, ask questions in plain words, and get answers that show the exact document and page they came from.

Developers can use the same answers in their own programs, with API keys, request limits and a paid plan through Razorpay.

Next.js, Express, Supabase (Postgres, pgvector, Storage), BullMQ on Redis, and Google Gemini, deployed as one Vercel
project. [How it works, and why it is built this way](docs/ARCHITECTURE.md).

## Set up

You need Node.js 22 or newer and four free accounts.

1. Install the packages: `npm install`
2. Copy `.env.example` to `.env` and fill it in:

   | What | Where |
   | --- | --- |
   | Gemini key | [AI Studio](https://aistudio.google.com/apikey) |
   | Supabase URL and keys | Your Supabase project, Settings > API |
   | `DATABASE_URL` | Supabase > Connect > **Transaction pooler** (port 6543) |
   | `REDIS_URL` | [Upstash](https://upstash.com): create a database with **eviction off**, copy the `rediss://` URL |
   | Google sign-in | [Google Cloud Console](https://console.cloud.google.com/auth/clients) > Create client > Web application. Add the redirect address `http://localhost:3000/api/auth/callback/google` |
   | `JWT_SECRET`, `API_KEY_ENCRYPTION_SECRET`, `CRON_SECRET` | Make them up with the command shown in the file |

3. Create the tables and the private storage bucket, and test every connection: `npm run setup`
4. Check the Gemini key and models with two tiny real requests: `npm run check:gemini`
5. Start: `npm run dev`, then open http://localhost:3000

## The API

Every account can create API keys at **API keys** and call:

```
curl -X POST https://YOUR-APP/api/v1/rag/query \
  -H "Authorization: Bearer YOUR_API_KEY" -H "Content-Type: application/json" \
  -d '{ "question": "How long is the warranty?", "knowledgeBaseId": "ID" }'
```

The public documentation, with JavaScript and Python examples, is at `/docs`. The website itself has a playground.
Both offer a prompt to copy into an AI coding agent, which then adds the API to the developer's own project. Its text is in
`lib/agent-prompt.ts`: change it together with the API.

| Plan | Price | Per minute | Per week | Per month | API keys |
| --- | --- | --- | --- | --- | --- |
| Free | ₹0 | 5 | 50 | 500 | 3 |
| Pro | ₹399 a month | 30 | 1,000 | 3,000 | 20 |

On the Free plan, one key can use at most 5 requests a minute, 50 a week and 500 a month. That is fixed in
`FREE_KEY_LIMITS` in `backend/src/config/constants.ts`: a change applies to keys created after it.

The values in the table are only the starting values. An administrator changes limits and the Pro price at `/admin/plans`.
The limits belong to the account, so more keys do not give more requests. Free's 500 a month can never be reached,
because 50 a week allows about 300.

**Administrators:** sign in once, then run `npm run admin:grant -- you@example.com`. Add `--remove` to take it away.
There is deliberately no way to do this on the website.

## Payments (Razorpay)

Pro can be bought when all three `RAZORPAY_...` settings are filled in **and** an administrator has set a price.

1. In the Razorpay Dashboard switch to **Test Mode**. Subscriptions must be enabled for your account.
2. Create an API key and put it into `.env` as `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`.
3. Create a webhook for `https://YOUR-APP/api/webhooks/razorpay`. Make up a long random secret and use it there and as
   `RAZORPAY_WEBHOOK_SECRET`. Choose these events: `subscription.authenticated`, `.activated`, `.charged`, `.pending`,
   `.halted`, `.cancelled`, `.paused`, `.resumed`, `.completed`.
4. The Pro price is ₹399. Change it at `/admin/plans` if you like. Existing customers keep the price they bought at.
5. Buy Pro with one of [Razorpay's test cards](https://razorpay.com/docs/payments/payments/test-card-details/), then
   try a cancellation. [Razorpay's guide](https://razorpay.com/docs/payments/subscriptions/test/) shows how to test more.

Razorpay cannot reach `localhost`. Buying still works there, because the page also asks our server to check with
Razorpay. Renewals and failed payments then show up after the daily job, or when an administrator clicks **Check**.

**Going live:** use the `rzp_live_...` key, create the webhook again in Live Mode, and redeploy. Test subscriptions give
nobody Pro in live mode, and the other way round.

## Deploy to Vercel

**Update the database first, then deploy.** Sign-in reads new columns, so new code on an old database cannot sign
anyone in. `npm run setup` updates the database that `.env` points to. It only adds things, so the old version keeps
working in the meantime.

1. Push this repository to GitHub and import it in Vercel. No build settings need changing.
2. In Vercel > Settings > Environment Variables, add everything from your `.env`. Set `APP_URL` to your real address,
   for example `https://your-app.vercel.app`, and use a new `JWT_SECRET`. Set `API_KEY_ENCRYPTION_SECRET` to the same value
   as in your `.env` if both use the same database, or API keys made in one place cannot be copied in the other.
3. In the Google client, add the redirect address `https://your-app.vercel.app/api/auth/callback/google`.
   While the Google app is in "Testing" mode, only the test users you list can sign in. Publish it to allow everyone.
4. Redeploy so the variables take effect.

Google sign-in works only on the address in `APP_URL`, so preview deployments cannot sign in.
Pick a Vercel region close to your Supabase project (Settings > Functions) for faster answers.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Website, API and document processing together |
| `npm test` | All tests, using an in-process Postgres with pgvector. No accounts needed |
| `npm run typecheck`, `npm run lint` | Code checks |
| `npm run admin:grant -- EMAIL` | Make someone an administrator |
| `npm run db:generate` | Create a migration after editing `backend/src/db/schema.ts` |
| `npm run api`, `npm run worker` | Optional: API and permanent worker for hosting outside Vercel |

Some tests run only with extra settings. `TEST_REDIS_URL` (a real, otherwise unused Redis) adds the queue tests and the
request limits on a real Redis. `TEST_RAZORPAY_KEY_ID` and `TEST_RAZORPAY_KEY_SECRET` add a check against Razorpay Test Mode.
To try the API by hand, import [the Postman collection](docs/ragflow.postman_collection.json).

## Tuning answers

* **"I couldn't find an answer" too often:** lower `RETRIEVAL_MIN_SIMILARITY`. If unrelated passages show up, raise it.
  `npm run check:gemini` prints example scores to compare with.
* **Quota errors while processing:** lower `EMBEDDING_BATCH_SIZE` or raise `EMBEDDING_BATCH_DELAY_MS`.
* Changing `CHUNK_SIZE` affects new uploads only.

## Release checklist

- [ ] `npm run typecheck`, `npm run lint` and `npm test` pass, also with `TEST_REDIS_URL` and the Razorpay test keys
- [ ] The database is updated with `npm run setup`, before the new version is deployed
- [ ] `APP_URL`, `JWT_SECRET`, `API_KEY_ENCRYPTION_SECRET`, `CRON_SECRET` and the Razorpay settings are in Vercel
- [ ] Upstash: eviction is off. If Redis is unavailable, the API answers 503 instead of allowing unlimited use
- [ ] In Test Mode: buy Pro, see a renewal, a failed payment and a cancellation. `/admin/webhooks` shows no failed events
- [ ] The first administrator exists and the Pro price is right
- [ ] The Vercel plan allows commercial use. Hobby is for personal projects
- [ ] Billing is enabled for the Gemini key. Without it, Google may use questions and document passages to improve its
      products, and its limits are low
- [ ] Terms, privacy and refund pages exist, because Razorpay asks for them before Live Mode
- [ ] Live Razorpay key and live webhook are set, then one real purchase and cancellation

## Limits

* Deleting an account and signing up again gives a fresh Free quota.
* Refunds made in the Razorpay Dashboard do not show up here. To end Pro as well, use **End now** at `/admin/subscriptions`.
* Suspending an account does not cancel its subscription. Cancel it at `/admin/subscriptions` too, or charges go on.
* There is no email service. Payment problems are shown on the dashboard, and Razorpay emails customers about failed charges.
* Scanned PDFs without a text layer are rejected, because there is no text recognition (OCR).
* If someone closes the browser while a very large PDF is processing, it may pause until they, or anyone with a pending
  document, open the app again, or until the daily job runs.
