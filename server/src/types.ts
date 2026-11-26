export type AppConfig = {
  id: string;
  name: string;
  cwd: string;
  startCommand: string;
  url: string;
  port?: number;
  icon?: string;
  env?: Record<string, string>;
  injectPortEnv?: boolean;
  autostart?: boolean;
};

export type HubConfigFile = {
  host?: string;
  port?: number;
  dataDir?: string;
  apps: AppConfig[];
};

export type AppStatus = "running" | "stopped" | "running_external" | "starting" | "error";

export type AppRuntime = {
  id: string;
  status: AppStatus;
  pid?: number;
  managed: boolean;
  portOpen: boolean;
  lastError?: string;
  startedAt?: number;
  lastExitCode?: number | null;
  lastExitSignal?: string | null;
};

export type AppView = AppConfig & {
  runtime: AppRuntime;
};
