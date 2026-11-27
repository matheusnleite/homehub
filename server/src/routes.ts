import type { FastifyInstance } from "fastify";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { config, reloadApps } from "./config.js";
import {
  clearSessionCookie,
  loginAllowed,
  passwordsMatch,
  recordLoginFailure,
  recordLoginSuccess,
  requireAuth,
  setSessionCookie,
} from "./auth.js";
import { getAllViews, getAppView, restartApp, startApp, stopApp } from "./processes.js";
import { getLog } from "./logs.js";

function isSecure(request: any): boolean {
  return request.protocol === "https" || request.headers["x-forwarded-proto"] === "https";
}

export async function registerRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/health", async () => ({ ok: true }));

  app.post("/api/login", async (request, reply) => {
    const ip = request.ip || "unknown";
    if (!loginAllowed(ip)) return reply.code(429).send({ error: "too_many_attempts" });
    const body = (request.body ?? {}) as { password?: string };
    if (!passwordsMatch(String(body.password ?? ""))) {
      recordLoginFailure(ip);
      return reply.code(401).send({ error: "invalid_password" });
    }
    recordLoginSuccess(ip);
    setSessionCookie(reply, isSecure(request));
    return { ok: true };
  });

  app.post("/api/logout", async (request, reply) => {
    clearSessionCookie(reply, isSecure(request));
    return { ok: true };
  });

  app.get("/api/me", { preHandler: requireAuth }, async () => ({ ok: true }));

  app.get("/api/apps", { preHandler: requireAuth }, async () => {
    reloadApps();
    return { apps: await getAllViews() };
  });

  app.get<{ Params: { id: string } }>("/api/apps/:id", { preHandler: requireAuth }, async (request, reply) => {
    reloadApps();
    try {
      return { app: await getAppView(request.params.id) };
    } catch {
      return reply.code(404).send({ error: "not_found" });
    }
  });

  app.post<{ Params: { id: string } }>("/api/apps/:id/start", { preHandler: requireAuth }, async (request, reply) => {
    reloadApps();
    try { return { app: await startApp(request.params.id) }; }
    catch (err) { return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) }); }
  });

  app.post<{ Params: { id: string } }>("/api/apps/:id/stop", { preHandler: requireAuth }, async (request, reply) => {
    reloadApps();
    try { return { app: await stopApp(request.params.id) }; }
    catch (err) { return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) }); }
  });

  app.post<{ Params: { id: string } }>("/api/apps/:id/restart", { preHandler: requireAuth }, async (request, reply) => {
    reloadApps();
    try { return { app: await restartApp(request.params.id) }; }
    catch (err) { return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) }); }
  });

  app.get<{ Params: { id: string }; Querystring: { limit?: string } }>(
    "/api/apps/:id/logs",
    { preHandler: requireAuth },
    async (request, reply) => {
      reloadApps();
      try {
        const limit = Math.max(1, Math.min(2000, Number(request.query.limit ?? 200) || 200));
        return { events: getLog(request.params.id).tail(limit) };
      } catch {
        return reply.code(404).send({ error: "not_found" });
      }
    },
  );

  app.get<{ Params: { id: string } }>("/api/apps/:id/logs/stream", { preHandler: requireAuth }, async (request, reply) => {
    reloadApps();
    const id = request.params.id;
    if (!config.apps.find((a) => a.id === id)) return reply.code(404).send({ error: "not_found" });

    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    });
    reply.raw.write("\n");

    const log = getLog(id);
    const send = (event: { id: number; line: string; at: number }) => {
      reply.raw.write(`id: ${event.id}\n`);
      reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
    };
    for (const event of log.tail(100)) send(event);
    const onLine = (event: any) => send(event);
    log.on("line", onLine);
    const heartbeat = setInterval(() => reply.raw.write(": ping\n\n"), 15000);
    request.raw.on("close", () => {
      clearInterval(heartbeat);
      log.off("line", onLine);
    });
    return reply.hijack();
  });

  app.post("/api/system/shutdown", { preHandler: requireAuth }, async (_request, reply) => {
    reply.send({ ok: true });
    setTimeout(() => {
      const cmd = process.platform === "win32" ? "shutdown" : "shutdown";
      const args = process.platform === "win32" ? ["/s", "/t", "0"] : ["-h", "now"];
      execFile(cmd, args, { windowsHide: true }, () => {});
    }, 500);
  });
}
