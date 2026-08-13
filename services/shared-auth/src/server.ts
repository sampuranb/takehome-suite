import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import { getMigrations } from "better-auth/db/migration";
import { fromNodeHeaders, toNodeHandler } from "better-auth/node";
import { auth, database } from "./auth.js";
import { config } from "./config.js";

const app = express();

app.disable("x-powered-by");
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || config.trustedOrigins.includes(origin)) {
        callback(null, true);
        return;
      }

      callback(new Error(`Origin ${origin} is not allowed by CORS.`));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }),
);

app.get("/health", async (_request, response) => {
  try {
    await database.query("SELECT 1");
    response.json({ status: "ok", service: "shared-auth", database: "ready" });
  } catch {
    response.status(503).json({
      status: "unavailable",
      service: "shared-auth",
      database: "unavailable",
    });
  }
});

// Better Auth must receive the raw request before express.json() is mounted.
app.all("/api/auth/*splat", toNodeHandler(auth));

app.use(express.json());

app.get("/api/session", async (request, response) => {
  const session = await auth.api.getSession({
    headers: fromNodeHeaders(request.headers),
  });

  if (!session) {
    response.status(401).json({ error: "UNAUTHENTICATED" });
    return;
  }

  response.json(session);
});

app.use(
  (
    error: unknown,
    _request: Request,
    response: Response,
    next: NextFunction,
  ) => {
    if (error instanceof Error && error.message.startsWith("Origin ")) {
      response.status(403).json({
        error: "ORIGIN_NOT_ALLOWED",
        message: error.message,
      });
      return;
    }

    next(error);
  },
);

const { runMigrations } = await getMigrations(auth.options);
await runMigrations();

app.listen(config.port, () => {
  console.log(`Shared auth server listening on ${config.baseUrl}`);
  console.log(`Trusted frontend origins: ${config.trustedOrigins.join(", ")}`);
});
