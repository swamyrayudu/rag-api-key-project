# RAGFlow

Upload PDFs, ask questions in plain words, and get answers that show the exact document and page they came from.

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
   | `JWT_SECRET`, `CRON_SECRET` | Make them up with the command shown in the file |

3. Create the tables and the private storage bucket, and test every connection: `npm run setup`
4. Check the Gemini key and models with two tiny real requests: `npm run check:gemini`
5. Start: `npm run dev`, then open http://localhost:3000

## Deploy to Vercel

1. Push this repository to GitHub and import it in Vercel. No build settings need changing.
2. In Vercel > Settings > Environment Variables, add everything from your `.env`. Set `APP_URL` to your real address,
   for example `https://your-app.vercel.app`, and use a new `JWT_SECRET`.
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
| `npm run db:generate` | Create a migration after editing `backend/src/db/schema.ts` |
| `npm run api`, `npm run worker` | Optional: API and permanent worker for hosting outside Vercel |

The queue tests need a real, otherwise unused Redis. Set `TEST_REDIS_URL` to include them.
To try the API by hand, import [the Postman collection](docs/ragflow.postman_collection.json).

## Tuning answers

* **"I couldn't find an answer" too often:** lower `RETRIEVAL_MIN_SIMILARITY`. If unrelated passages show up, raise it.
  `npm run check:gemini` prints example scores to compare with.
* **Quota errors while processing:** lower `EMBEDDING_BATCH_SIZE` or raise `EMBEDDING_BATCH_DELAY_MS`.
* Changing `CHUNK_SIZE` affects new uploads only.

## Limits

* Scanned PDFs without a text layer are rejected, because there is no text recognition (OCR).
* If someone closes the browser while a very large PDF is processing, it may pause until they, or anyone with a pending
  document, open the app again, or until the daily job runs.
