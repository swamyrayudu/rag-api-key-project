import type { NextApiRequest, NextApiResponse, PageConfig } from "next";
import { EnvError, parseEnv } from "@/backend/src/config/env.ts";
import { createProductionContainer } from "@/backend/src/container.ts";

// Hands every /api/* request to the Express app in backend/.
export const config: PageConfig = {
  // Express reads the body and finishes the response itself.
  api: { bodyParser: false, externalResolver: true },
  // Seconds. Leaves room to process documents after the response is sent.
  maxDuration: 300,
};

type Create = typeof createProductionContainer;
// Kept on globalThis so that recompiling this file in development does not open new connections each time.
const store = globalThis as typeof globalThis & {
  ragflowApi?: { createdBy: Create; container: ReturnType<Create> };
};

function getContainer() {
  // After a backend file is edited, "next dev" loads a new createProductionContainer: start again with that one.
  if (store.ragflowApi?.createdBy !== createProductionContainer) {
    const container = createProductionContainer(parseEnv(process.env));
    void store.ragflowApi?.container.close().catch(() => undefined);
    store.ragflowApi = { createdBy: createProductionContainer, container };
  }
  return store.ragflowApi.container;
}

// Next.js adds its own versions of these to every request and response, which would shadow Express's.
const NEXT_REQUEST_HELPERS = ["query", "cookies", "body", "preview", "previewData", "draftMode"];
const NEXT_RESPONSE_HELPERS = ["status", "send", "json", "redirect"];

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  // Created on the first request, not on import: "next build" imports this file without any secrets.
  let container: ReturnType<Create>;
  try {
    container = getContainer();
  } catch (err) {
    if (!(err instanceof EnvError)) throw err;
    console.error(err.message);
    // Visitors of the live site only learn that something is wrong. The details are in the logs.
    const message =
      process.env.NODE_ENV === "development"
        ? `${err.message}\nFix these in the .env file.`
        : "The server is not set up correctly. Please contact the site owner.";
    return res.status(500).json({ error: { code: "SERVER_CONFIG", message } });
  }
  for (const key of NEXT_REQUEST_HELPERS) Reflect.deleteProperty(req, key);
  for (const key of NEXT_RESPONSE_HELPERS) Reflect.deleteProperty(res, key);
  container.app(req, res);
}
