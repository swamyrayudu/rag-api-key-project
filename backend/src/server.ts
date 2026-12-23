import { parseEnv } from "./config/env.ts";
import { createProductionContainer } from "./container.ts";

// Optional: the API without Next.js, for hosting it outside Vercel.
const env = parseEnv(process.env);
const container = createProductionContainer(env);
const server = container.app.listen(env.PORT, () => container.logger.info(`API listening on port ${env.PORT}`));

const stop = () => {
  server.close(() => void container.close().finally(() => process.exit(0)));
};
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
