import Fastify from "fastify";
import cookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";
import { registerRoutes } from "./routes.js";
import { autostartApps, reattachOnBoot } from "./processes.js";

const app = Fastify({ logger: true });
app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => {
  if (body === "" || body === undefined || body === null) return done(null, {});
  try { done(null, JSON.parse(String(body))); } catch (err) { done(err as Error, undefined); }
});
await app.register(cookie);
await registerRoutes(app);

const distDir = path.resolve(config.projectRoot, "app", "dist");
if (fs.existsSync(distDir)) {
  await app.register(fastifyStatic, { root: distDir, prefix: "/" });
  app.setNotFoundHandler(async (request, reply) => {
    if (request.url.startsWith("/api/")) return reply.code(404).send({ error: "not_found" });
    return reply.sendFile("index.html");
  });
}

await reattachOnBoot();
await autostartApps();

await app.listen({ host: config.host, port: config.port });
console.log(`[homehub] ouvindo em http://${config.host}:${config.port}`);
console.log(`[homehub] config: ${config.configPath}`);
