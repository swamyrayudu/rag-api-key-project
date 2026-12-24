import cookieParser from "cookie-parser";
import express, { type Express } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { API_PREFIX, GATEWAY_PREFIX, GOOGLE_CALLBACK_PATH, RAZORPAY_WEBHOOK_PATH } from "./config/constants.ts";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.ts";
import { createGatewayRouter } from "./routes/gateway.ts";
import { createApiRouter, type ApiDeps } from "./routes/index.ts";

export function createApp(deps: ApiDeps): Express {
  const app = express();
  app.disable("x-powered-by");
  // Exactly one proxy (Vercel) sits in front, so req.ip is the visitor's real address.
  app.set("trust proxy", 1);
  app.use(helmet());
  app.use(
    pinoHttp({
      logger: deps.logger,
      autoLogging: { ignore: (req) => req.url?.endsWith("/health") ?? false },
      // Log only what is needed: URLs of the Google sign-in and headers can contain secrets.
      serializers: {
        req: (req: { method: string; url: string }) => ({ method: req.method, path: req.url.split("?")[0] }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
    }),
  );
  app.use((_req, res, next) => {
    res.set("Cache-Control", "no-store"); // responses are personal
    next();
  });
  // Before the website's API, which accepts only signed-in people.
  app.use(GATEWAY_PREFIX, createGatewayRouter(deps));
  // Its signature covers the exact bytes, so this body must not be parsed as JSON first.
  app.post(RAZORPAY_WEBHOOK_PATH, express.raw({ type: () => true, limit: "256kb" }), deps.billing.webhook);
  app.use(express.json({ limit: "100kb" })); // PDFs never pass through here
  app.use(cookieParser());
  app.get(GOOGLE_CALLBACK_PATH, deps.limits.auth, deps.auth.googleCallback);
  app.use(API_PREFIX, createApiRouter(deps));
  app.use(notFoundHandler);
  app.use(errorHandler(deps.logger));
  return app;
}
