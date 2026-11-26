import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { config } from "./config.js";
import { getLog } from "./logs.js";
import type { AppConfig, AppRuntime, AppView } from "./types.js";

type Managed = {
  child?: ChildProcess;
  pid?: number;
  startedAt?: number;
};

type PidFile = { pid: number; startedAt: number; command: string; cwd: string };

const managed = new Map<string, Managed>();
const lastExit = new Map<string, { code?: number | null; signal?: string | null; error?: string }>();

function pidFile(id: string): string {
  return path.join(config.pidsDir, `${id}.json`);
}

function writePid(id: string, data: PidFile): void {
  fs.writeFileSync(pidFile(id), JSON.stringify(data, null, 2), "utf8");
}

function readPid(id: string): PidFile | undefined {
  try {
    return JSON.parse(fs.readFileSync(pidFile(id), "utf8")) as PidFile;
  } catch {
    return undefined;
  }
}

function removePid(id: string): void {
  try { fs.rmSync(pidFile(id), { force: true }); } catch {}
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function probePort(port?: number, host = "127.0.0.1", timeoutMs = 800): Promise<boolean> {
  if (!port || !Number.isFinite(port)) return false;
  return await new Promise<boolean>((resolve) => {
    const socket = net.createConnection({ port, host });
    const done = (ok: boolean) => {
      socket.removeAllListeners();
      try { socket.destroy(); } catch {}
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

function pidsListeningOnPort(port: number): number[] {
  try {
    if (process.platform === "win32") {
      const out = execFileSync("powershell.exe", [
        "-NoProfile", "-Command",
        `(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique) -join ','`,
      ], { encoding: "utf8", windowsHide: true });
      return out.split(",").map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0 && n !== process.pid);
    }
    const out = execFileSync("sh", ["-lc", `lsof -ti tcp:${port} -sTCP:LISTEN`], { encoding: "utf8" });
    return out.split(/\s+/).map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0 && n !== process.pid);
  } catch {
    return [];
  }
}

function getApp(id: string): AppConfig {
  const app = config.apps.find((a) => a.id === id);
  if (!app) throw new Error(`app não encontrada: ${id}`);
  return app;
}

function mergeEnv(app: AppConfig): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...(app.env ?? {}) };
  if (app.injectPortEnv && app.port) env.PORT = String(app.port);
  return env;
}

export async function startApp(id: string): Promise<AppView> {
  const app = getApp(id);
  const existing = managed.get(id);
  if (existing?.child && existing.pid && isPidAlive(existing.pid)) return await getAppView(id);
  if (existing?.pid && isPidAlive(existing.pid)) return await getAppView(id);

  let portOpen = await probePort(app.port);
  if (portOpen) {
    await new Promise((r) => setTimeout(r, 1200));
    portOpen = await probePort(app.port);
  }
  if (portOpen) {
    throw new Error(`porta ${app.port} já está em uso; app parece rodando fora do HomeHub`);
  }

  const log = getLog(id);
  lastExit.delete(id);
  log.append(`[homehub] iniciando: ${app.startCommand} (cwd=${app.cwd})`);

  const child = spawn(app.startCommand, {
    cwd: app.cwd,
    env: mergeEnv(app),
    shell: true,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });

  const startedAt = Date.now();
  managed.set(id, { child, pid: child.pid ?? undefined, startedAt });
  if (child.pid) writePid(id, { pid: child.pid, startedAt, command: app.startCommand, cwd: app.cwd });

  child.stdout?.on("data", (chunk) => log.append(String(chunk)));
  child.stderr?.on("data", (chunk) => log.append(String(chunk)));
  child.on("error", (err) => {
    log.append(`[homehub] erro ao iniciar: ${err.message}`);
    lastExit.set(id, { error: err.message });
  });
  child.on("exit", (code, signal) => {
    log.append(`[homehub] processo saiu code=${code} signal=${signal ?? ""}`.trim());
    lastExit.set(id, { code, signal });
    const cur = managed.get(id);
    if (cur?.child === child) {
      managed.delete(id);
      removePid(id);
    }
  });

  return await getAppView(id);
}

async function killPid(pid: number): Promise<void> {
  if (!isPidAlive(pid)) return;
  if (process.platform === "win32") {
    await new Promise<void>((resolve) => {
      const killer = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      killer.on("exit", () => resolve());
      killer.on("error", () => resolve());
    });
    return;
  }
  try { process.kill(-pid, "SIGTERM"); } catch { try { process.kill(pid, "SIGTERM"); } catch {} }
}

export async function stopApp(id: string): Promise<AppView> {
  const app = getApp(id);
  const log = getLog(id);
  const m = managed.get(id);
  const pid = m?.pid ?? readPid(id)?.pid;
  if (pid && isPidAlive(pid)) {
    log.append(`[homehub] parando pid=${pid}`);
    await killPid(pid);
    await new Promise((r) => setTimeout(r, 500));
    if (!isPidAlive(pid)) {
      managed.delete(id);
      removePid(id);
    }
    return await getAppView(id);
  }

  if (app.port && await probePort(app.port)) {
    const pids = pidsListeningOnPort(app.port);
    if (pids.length > 0) {
      log.append(`[homehub] parando processo externo na porta ${app.port}: pids=${pids.join(",")}`);
      for (const p of pids) await killPid(p);
      await new Promise((r) => setTimeout(r, 800));
    }
  }

  managed.delete(id);
  removePid(id);
  return await getAppView(id);
}

export async function restartApp(id: string): Promise<AppView> {
  await stopApp(id);
  await new Promise((r) => setTimeout(r, 300));
  return await startApp(id);
}

export async function getRuntime(app: AppConfig): Promise<AppRuntime> {
  const m = managed.get(idOf(app));
  const pidFileData = readPid(app.id);
  const pid = m?.pid ?? pidFileData?.pid;
  const alive = pid ? isPidAlive(pid) : false;
  const portOpen = await probePort(app.port);
  const managedByUs = !!m?.child || (!!pid && alive && !!pidFileData);
  const exit = lastExit.get(app.id);

  let status: AppRuntime["status"] = "stopped";
  if (alive && managedByUs) status = "running";
  else if (portOpen) status = "running_external";
  else if (exit?.error) status = "error";

  if (alive && !m && pidFileData) {
    managed.set(app.id, { pid: pidFileData.pid, startedAt: pidFileData.startedAt });
  }
  if (!alive && !portOpen) {
    if (m && !m.child) managed.delete(app.id);
  }

  return {
    id: app.id,
    status,
    pid: alive ? pid : undefined,
    managed: !!(m?.child) || (!!pidFileData && alive),
    portOpen,
    lastError: exit?.error,
    startedAt: m?.startedAt ?? pidFileData?.startedAt,
    lastExitCode: exit?.code,
    lastExitSignal: exit?.signal ?? undefined,
  };
}

function idOf(app: AppConfig): string { return app.id; }

export async function getAppView(id: string): Promise<AppView> {
  const app = getApp(id);
  return { ...app, runtime: await getRuntime(app) };
}

export async function getAllViews(): Promise<AppView[]> {
  return await Promise.all(config.apps.map((app) => getAppView(app.id)));
}

export async function reattachOnBoot(): Promise<void> {
  for (const app of config.apps) {
    const pid = readPid(app.id);
    if (!pid) continue;
    if (isPidAlive(pid.pid)) {
      managed.set(app.id, { pid: pid.pid, startedAt: pid.startedAt });
      getLog(app.id).append(`[homehub] reattach pid=${pid.pid}`);
    } else {
      removePid(app.id);
    }
  }
}

export async function autostartApps(): Promise<void> {
  for (const app of config.apps) {
    if (!app.autostart) continue;
    const view = await getAppView(app.id);
    if (view.runtime.status === "stopped" || view.runtime.status === "error") {
      try { await startApp(app.id); } catch (err) {
        getLog(app.id).append(`[homehub] autostart falhou: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
}

export function managedChild(id: string): ChildProcess | undefined {
  return managed.get(id)?.child;
}
