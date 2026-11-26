import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnvFile } from "./env.js";
import type { AppConfig, HubConfigFile } from "./types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..", "..");
loadEnvFile(path.join(projectRoot, ".env"));

function expandHome(input: string): string {
  if (input === "~") return os.homedir();
  if (input.startsWith("~/") || input.startsWith("~\\")) {
    return path.join(os.homedir(), input.slice(2));
  }
  return input;
}

function readJsonFile<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, "utf8")) as T;
}

const configPath = path.resolve(
  expandHome(process.env.HOMEHUB_CONFIG ?? path.join(projectRoot, "homehub.config.json")),
);

let fileConfig: HubConfigFile = { apps: [] };
if (fs.existsSync(configPath)) {
  fileConfig = readJsonFile<HubConfigFile>(configPath);
}

const dataDir = path.resolve(
  expandHome(process.env.HOMEHUB_DATA_DIR ?? fileConfig.dataDir ?? path.join(os.homedir(), ".homehub")),
);
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(path.join(dataDir, "logs"), { recursive: true });
fs.mkdirSync(path.join(dataDir, "pids"), { recursive: true });

const credentialsFile = path.join(dataDir, "credentials.json");
type Credentials = { password: string; sessionSecret: string };
function loadCredentials(): Credentials {
  let stored: Partial<Credentials> = {};
  try {
    stored = readJsonFile<Partial<Credentials>>(credentialsFile);
  } catch {}
  const password =
    process.env.HOMEHUB_PASSWORD || stored.password || crypto.randomBytes(9).toString("base64url");
  const sessionSecret =
    process.env.HOMEHUB_SESSION_SECRET || stored.sessionSecret || crypto.randomBytes(32).toString("base64url");
  if (!process.env.HOMEHUB_PASSWORD || !process.env.HOMEHUB_SESSION_SECRET) {
    fs.writeFileSync(credentialsFile, JSON.stringify({ password, sessionSecret }, null, 2), { mode: 0o600 });
  }
  return { password, sessionSecret };
}

const credentials = loadCredentials();

function normalizeApp(app: AppConfig, index: number): AppConfig {
  const id = String(app.id ?? "").trim();
  const name = String(app.name ?? "").trim();
  const cwd = path.resolve(expandHome(String(app.cwd ?? "")));
  const startCommand = String(app.startCommand ?? "").trim();
  const url = String(app.url ?? "").trim();
  if (!id) throw new Error(`apps[${index}].id obrigatório`);
  if (!name) throw new Error(`apps[${index}].name obrigatório`);
  if (!cwd) throw new Error(`apps[${index}].cwd obrigatório`);
  if (!startCommand) throw new Error(`apps[${index}].startCommand obrigatório`);
  if (!url) throw new Error(`apps[${index}].url obrigatório`);
  const port = app.port !== undefined ? Number(app.port) : undefined;
  return {
    id,
    name,
    cwd,
    startCommand,
    url,
    port: Number.isFinite(port) ? port : undefined,
    icon: app.icon?.trim() || undefined,
    env: app.env && typeof app.env === "object" ? { ...app.env } : undefined,
    injectPortEnv: app.injectPortEnv === true,
    autostart: app.autostart === true,
  };
}

const apps = Array.isArray(fileConfig.apps) ? fileConfig.apps.map(normalizeApp) : [];

export const config = {
  projectRoot,
  configPath,
  host: process.env.HOMEHUB_HOST ?? fileConfig.host ?? "0.0.0.0",
  port: Number(process.env.HOMEHUB_PORT ?? fileConfig.port ?? 8788),
  dataDir,
  logsDir: path.join(dataDir, "logs"),
  pidsDir: path.join(dataDir, "pids"),
  password: credentials.password,
  sessionSecret: credentials.sessionSecret,
  apps,
};

export function reloadApps(): AppConfig[] {
  if (!fs.existsSync(configPath)) {
    config.apps = [];
    return config.apps;
  }
  const next = readJsonFile<HubConfigFile>(configPath);
  config.apps = Array.isArray(next.apps) ? next.apps.map(normalizeApp) : [];
  return config.apps;
}
