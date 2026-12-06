import { existsSync } from "node:fs";
import path from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { describeTools, handleChat, handleDecision } from "./chat.js";
import { createEngine, type ChatEngine } from "./engine/index.js";
import { SESSION_ID_PATTERN, SessionManager } from "./sessions.js";

const sessionId = z.string().regex(SESSION_ID_PATTERN);
const chatBody = z.object({ sessionId, message: z.string().trim().min(1).max(500) });
const decisionBody = z.object({ sessionId, token: z.string().min(1).max(100), decision: z.enum(["confirm", "cancel"]) });
const sessionBody = z.object({ sessionId });

interface AppOptions {
  engine?: ChatEngine;
  sessions?: SessionManager;
  /** Requests per minute per client address. */
  rateLimit?: number;
}

function findWebDir(): string | undefined {
  const here = import.meta.dirname;
  const candidates = [process.env.WEB_DIR, path.resolve(here, "../dist"), path.resolve(here, "../../dist")];
  return candidates.find((dir): dir is string => !!dir && existsSync(path.join(dir, "index.html")));
}

function rateLimiter(perMinute: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const key = req.ip ?? "unknown";
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + 60_000 };
      hits.set(key, entry);
    }
    if (hits.size > 5000) for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
    if (++entry.count > perMinute) {
      res.status(429).json({ error: "Too many requests. Please slow down." });
      return;
    }
    next();
  };
}

export function createApp({ engine = createEngine(), sessions = new SessionManager(), rateLimit = 120 }: AppOptions = {}) {
  const app = express();
  app.disable("x-powered-by");
  if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);

  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });

  const api = express.Router();
  api.use(rateLimiter(rateLimit));
  api.use(express.json({ limit: "8kb" }));

  api.get("/health", (_req, res) => {
    res.json({ ok: true, sessions: sessions.size });
  });

  api.get("/tools", async (req, res) => {
    const id = sessionId.safeParse(req.query.sessionId);
    if (!id.success) return void res.status(400).json({ error: "Invalid sessionId." });
    res.json(await describeTools(await sessions.get(id.data), engine));
  });

  api.post("/chat", async (req, res) => {
    const body = chatBody.safeParse(req.body);
    if (!body.success) return void res.status(400).json({ error: "Send a sessionId and a message of up to 500 characters." });
    res.json(await handleChat(await sessions.get(body.data.sessionId), engine, body.data.message));
  });

  api.post("/decision", async (req, res) => {
    const body = decisionBody.safeParse(req.body);
    if (!body.success) return void res.status(400).json({ error: "Send a sessionId, a token and a decision." });
    res.json(await handleDecision(await sessions.get(body.data.sessionId), body.data.token, body.data.decision));
  });

  api.post("/reset", async (req, res) => {
    const body = sessionBody.safeParse(req.body);
    if (!body.success) return void res.status(400).json({ error: "Invalid sessionId." });
    const session = await sessions.reset(body.data.sessionId);
    res.json({ ok: true, cart: session.store.cartSummary() });
  });

  api.use((_req, res) => void res.status(404).json({ error: "Not found." }));
  app.use("/api", api);

  const webDir = findWebDir();
  if (webDir) {
    app.use(express.static(webDir));
    app.use((req, res, next) => (req.method === "GET" ? res.sendFile(path.join(webDir, "index.html")) : next()));
  }

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    const status = typeof err === "object" && err && "status" in err && typeof err.status === "number" ? err.status : 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? "Something went wrong." : "Bad request." });
  });

  return { app, sessions };
}
