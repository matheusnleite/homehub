import fs from "node:fs";
import path from "node:path";
import { EventEmitter } from "node:events";
import { config } from "./config.js";

const MAX_BYTES = 1 * 1024 * 1024;
const KEEP_BACKUP = 1;

export type LogEvent = { id: number; line: string; at: number };

class AppLog extends EventEmitter {
  private seq = 0;
  private buffer: LogEvent[] = [];
  private readonly maxBuffer = 2000;
  constructor(private readonly file: string) {
    super();
  }

  append(raw: string): void {
    const at = Date.now();
    const lines = raw.replace(/\r\n/g, "\n").split("\n");
    for (const line of lines) {
      if (line.length === 0) continue;
      const event: LogEvent = { id: ++this.seq, line, at };
      this.buffer.push(event);
      if (this.buffer.length > this.maxBuffer) this.buffer.splice(0, this.buffer.length - this.maxBuffer);
      this.rotateIfNeeded(Buffer.byteLength(line + "\n"));
      fs.appendFileSync(this.file, line + "\n", "utf8");
      this.emit("line", event);
    }
  }

  private rotateIfNeeded(nextBytes: number): void {
    try {
      const size = fs.existsSync(this.file) ? fs.statSync(this.file).size : 0;
      if (size + nextBytes <= MAX_BYTES) return;
      for (let i = KEEP_BACKUP - 1; i >= 0; i--) {
        const src = i === 0 ? this.file : `${this.file}.${i}`;
        const dst = `${this.file}.${i + 1}`;
        if (fs.existsSync(src)) fs.renameSync(src, dst);
      }
      if (fs.existsSync(`${this.file}.${KEEP_BACKUP + 1}`)) {
        fs.rmSync(`${this.file}.${KEEP_BACKUP + 1}`, { force: true });
      }
    } catch {
      // best effort
    }
  }

  tail(limit = 200): LogEvent[] {
    if (this.buffer.length > 0) return this.buffer.slice(-limit);
    try {
      if (!fs.existsSync(this.file)) return [];
      const content = fs.readFileSync(this.file, "utf8");
      const lines = content.replace(/\r\n/g, "\n").split("\n").filter(Boolean).slice(-limit);
      this.buffer = lines.map((line, i) => ({ id: i + 1, line, at: Date.now() }));
      this.seq = this.buffer.length;
      return this.buffer;
    } catch {
      return [];
    }
  }
}

const logs = new Map<string, AppLog>();

export function getLog(appId: string): AppLog {
  let log = logs.get(appId);
  if (!log) {
    log = new AppLog(path.join(config.logsDir, `${appId}.log`));
    logs.set(appId, log);
  }
  return log;
}
