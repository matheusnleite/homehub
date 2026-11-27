import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type AppRuntime = {
  id: string;
  status: "running" | "stopped" | "running_external" | "starting" | "error";
  pid?: number;
  managed: boolean;
  portOpen: boolean;
  lastError?: string;
  startedAt?: number;
  lastExitCode?: number | null;
  lastExitSignal?: string | null;
};

type AppView = {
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
  runtime: AppRuntime;
};

type LogEvent = { id: number; line: string; at: number };

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = { ...(init?.headers as Record<string, string> | undefined) };
  if (init?.body !== undefined && headers["Content-Type"] === undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(path, {
    credentials: "include",
    ...init,
    headers,
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try { const body = await res.json(); msg = body.error || msg; } catch {}
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

function statusLabel(status: AppRuntime["status"]) {
  switch (status) {
    case "running": return "Rodando";
    case "running_external": return "Rodando fora";
    case "stopped": return "Parado";
    case "starting": return "Iniciando";
    case "error": return "Erro";
  }
}

function statusColor(status: AppRuntime["status"]) {
  switch (status) {
    case "running": return "bg-[var(--signal)]";
    case "running_external": return "bg-amber-300";
    case "starting": return "bg-sky-300";
    case "error": return "bg-[var(--danger)]";
    default: return "bg-zinc-500";
  }
}

function Icon({ icon, name }: { icon?: string; name: string }) {
  const value = (icon || "").trim();
  const isImage = /^https?:\/\/|^\/|^\.\.?\/|^data:image\//.test(value) || /\.(png|jpg|jpeg|svg|webp|gif)$/i.test(value);
  if (isImage) {
    return <img src={value} alt={name} className="w-14 h-14 rounded-[18px] object-cover bg-[var(--surface-2)] border border-[var(--line)]" />;
  }
  const text = (value || name).replace(/\p{Extended_Pictographic}/gu, "").trim();
  const mark = (text || name).split(/\s+/).filter(Boolean).map((p) => p[0]).join("").slice(0, 2).toUpperCase();
  return (
    <div className="w-14 h-14 rounded-[18px] flex items-center justify-center text-sm font-semibold tracking-[0.08em] bg-[var(--surface-2)] border border-[var(--line)] text-[var(--text)]">
      {mark}
    </div>
  );
}

function Login({ onOk }: { onOk: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="min-h-screen flex items-center justify-center p-6">
      <form
        className="w-full max-w-sm bg-[var(--surface)] border border-[var(--line)] rounded-[28px] p-7 shadow-[0_20px_80px_rgba(0,0,0,0.35)]"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true); setError("");
          try {
            await api("/api/login", { method: "POST", body: JSON.stringify({ password }) });
            onOk();
          } catch (err) { setError(err instanceof Error ? err.message : "erro"); }
          finally { setBusy(false); }
        }}
      >
        <div className="w-12 h-12 rounded-2xl bg-[var(--signal-soft)] border border-[rgba(198,243,107,0.2)] flex items-center justify-center mb-5">
          <div className="w-3 h-3 rounded-full bg-[var(--signal)]" />
        </div>
        <div className="text-[11px] tracking-[0.24em] uppercase text-[var(--muted)] mb-2">HomeHub</div>
        <h1 className="text-[2rem] leading-none font-semibold tracking-[-0.04em]">Acesso local</h1>
        <p className="text-sm text-[var(--muted)] mt-3 mb-6 leading-6">Entre com a senha para abrir seus apps.</p>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Senha"
          className="w-full rounded-2xl bg-[var(--bg)] border border-[var(--line)] px-4 py-3.5 outline-none focus:border-[rgba(198,243,107,0.45)]"
          autoFocus
        />
        {error && <div className="text-[var(--danger)] text-sm mt-3">{error}</div>}
        <button disabled={busy} className="mt-5 w-full rounded-2xl bg-[var(--signal)] text-[#0a0e14] hover:brightness-105 disabled:opacity-50 px-4 py-3.5 font-semibold">
          {busy ? "Entrando..." : "Entrar"}
        </button>
      </form>
    </div>
  );
}

function Detail({ app, onClose, onAction, onOpenApp }: { app: AppView; onClose: () => void; onAction: () => Promise<void>; onOpenApp: (app: AppView) => void }) {
  const [logs, setLogs] = useState<LogEvent[]>([]);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let alive = true;
    api<{ events: LogEvent[] }>(`/api/apps/${encodeURIComponent(app.id)}/logs?limit=200`)
      .then((d) => { if (alive) setLogs(d.events); })
      .catch(() => {});
    const es = new EventSource(`/api/apps/${encodeURIComponent(app.id)}/logs/stream`);
    es.onmessage = (ev) => {
      try {
        const event = JSON.parse(ev.data) as LogEvent;
        setLogs((prev) => [...prev.slice(-1999), event]);
      } catch {}
    };
    es.onerror = () => {};
    return () => { alive = false; es.close(); };
  }, [app.id]);

  useEffect(() => { bottomRef.current?.scrollIntoView({ block: "end" }); }, [logs.length]);

  const act = async (name: string, fn: () => Promise<any>) => {
    setBusy(name); setErr("");
    try { await fn(); await onAction(); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(""); }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-md p-4 flex items-end sm:items-center justify-center" onClick={onClose}>
      <div className="w-full max-w-2xl max-h-[92vh] overflow-hidden rounded-[30px] bg-[var(--surface)] border border-[var(--line)] shadow-[0_30px_120px_rgba(0,0,0,0.55)]" onClick={(e) => e.stopPropagation()}>
        <div className="p-6 border-b border-[var(--line)] flex items-start gap-4">
          <Icon icon={app.icon} name={app.name} />
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2.5">
              <h2 className="text-xl font-semibold tracking-[-0.03em] truncate">{app.name}</h2>
              <span className={`w-2.5 h-2.5 rounded-full ${statusColor(app.runtime.status)}`} />
              <span className="text-xs text-[var(--muted)]">{statusLabel(app.runtime.status)}</span>
            </div>
            <div className="text-xs text-[var(--muted)] mt-1.5 truncate">{app.url}</div>
            <div className="text-xs text-[var(--muted)] truncate opacity-70">{app.cwd}</div>
          </div>
          <button onClick={onClose} className="text-[var(--muted)] hover:text-[var(--text)] px-2 py-1 text-lg leading-none">×</button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto max-h-[calc(92vh-88px)]">
          <div className="flex flex-wrap gap-2">
            <button disabled={!!busy} onClick={() => act("start", () => api(`/api/apps/${app.id}/start`, { method: "POST" }))} className="px-4 py-2.5 rounded-2xl bg-emerald-400/12 text-emerald-300 border border-emerald-400/20 hover:bg-emerald-400/18 disabled:opacity-50">Iniciar</button>
            <button disabled={!!busy} onClick={() => act("stop", () => api(`/api/apps/${app.id}/stop`, { method: "POST" }))} className="px-4 py-2.5 rounded-2xl bg-rose-400/12 text-rose-300 border border-rose-400/20 hover:bg-rose-400/18 disabled:opacity-50">Parar</button>
            <button disabled={!!busy} onClick={() => act("restart", () => api(`/api/apps/${app.id}/restart`, { method: "POST" }))} className="px-4 py-2.5 rounded-2xl bg-amber-400/12 text-amber-200 border border-amber-400/20 hover:bg-amber-400/18 disabled:opacity-50">Reiniciar</button>
            <button onClick={() => onOpenApp(app)} className="px-4 py-2.5 rounded-2xl bg-[var(--signal)] text-[#0a0e14] font-semibold hover:brightness-105">Abrir aqui</button>
          </div>

          {err && <div className="text-sm text-[var(--danger)] bg-[rgba(255,123,114,0.08)] border border-[rgba(255,123,114,0.18)] rounded-2xl p-4">{err}</div>}
          {app.runtime.lastError && <div className="text-sm text-amber-200 bg-amber-400/10 border border-amber-400/20 rounded-2xl p-4">Último erro: {app.runtime.lastError}</div>}

          <div className="grid grid-cols-2 gap-3 text-xs text-[var(--muted)]">
            <div className="bg-[var(--bg)] border border-[var(--line)] rounded-2xl p-4"><div className="text-[var(--muted)] opacity-70 mb-1">PID</div><div className="text-[var(--text)]">{app.runtime.pid ?? "-"}</div></div>
            <div className="bg-[var(--bg)] border border-[var(--line)] rounded-2xl p-4"><div className="text-[var(--muted)] opacity-70 mb-1">Porta</div><div className="text-[var(--text)]">{app.port ?? "-"}</div></div>
            <div className="bg-[var(--bg)] border border-[var(--line)] rounded-2xl p-4 col-span-2"><div className="text-[var(--muted)] opacity-70 mb-1">Comando</div><div className="font-mono break-all text-[var(--text)]">{app.startCommand}</div></div>
          </div>

          <div>
            <div className="text-sm text-[var(--muted)] mb-2">Logs</div>
            <div className="bg-[var(--bg-deep)] border border-[var(--line)] rounded-2xl p-4 h-72 overflow-auto font-mono text-[12px] leading-5">
              {logs.length === 0 ? <div className="text-[var(--muted)] opacity-60">Sem logs ainda.</div> : logs.map((l) => (
                <div key={l.id + "-" + l.at} className="whitespace-pre-wrap break-words text-[#c9d5e1]">{l.line}</div>
              ))}
              <div ref={bottomRef} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [apps, setApps] = useState<AppView[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState<AppView | null>(null);
  const [shutdownConfirm, setShutdownConfirm] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await api<{ apps: AppView[] }>("/api/apps");
      setApps(data.apps);
      setError("");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === "unauthorized" || msg.includes("401")) setAuthed(false);
      else setError(msg);
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        await api("/api/me");
        setAuthed(true);
      } catch {
        setAuthed(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (!authed) return;
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [authed, load]);

  const selectedApp = useMemo(() => apps.find((a) => a.id === selected) ?? null, [apps, selected]);

  useEffect(() => {
    if (!fullscreen) return;
    history.pushState({ homehubFullscreen: fullscreen.id }, "");
    const onPop = () => setFullscreen(null);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [fullscreen]);

  if (authed === null) return <div className="min-h-screen flex items-center justify-center text-zinc-400">Carregando...</div>;
  if (!authed) return <Login onOk={() => { setAuthed(true); }} />;

  return (
    <div className="min-h-screen px-5 py-6 sm:px-8 sm:py-8 max-w-6xl mx-auto">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-5 mb-10">
        <div className="min-w-0">
          <div className="text-[11px] tracking-[0.28em] uppercase text-[var(--muted)] mb-3">Launcher local</div>
          <h1 className="text-[2.2rem] sm:text-[3.4rem] leading-[0.95] font-semibold tracking-[-0.05em]">HomeHub</h1>
          <p className="text-sm text-[var(--muted)] mt-3 max-w-md leading-6">Seus apps, um toque de distância.</p>
        </div>
        <div className="flex gap-2 shrink-0 flex-wrap">
          <button onClick={load} className="px-3.5 py-2.5 rounded-2xl bg-[var(--surface)] border border-[var(--line)] text-sm text-[var(--muted)] hover:text-[var(--text)] hover:border-[var(--line-strong)]">Atualizar</button>
          <button onClick={() => setShutdownConfirm(true)} className="px-3.5 py-2.5 rounded-2xl bg-[rgba(255,123,114,0.08)] border border-[rgba(255,123,114,0.18)] text-sm text-[var(--danger)] hover:bg-[rgba(255,123,114,0.14)]">Desligar PC</button>
          <button
            onClick={async () => { await api("/api/logout", { method: "POST" }); setAuthed(false); }}
            className="px-3.5 py-2.5 rounded-2xl bg-[var(--surface)] border border-[var(--line)] text-sm text-[var(--muted)] hover:text-[var(--text)] hover:border-[var(--line-strong)]"
          >Sair</button>
        </div>
      </header>

      {error && <div className="mb-5 text-sm text-[var(--danger)] bg-[rgba(255,123,114,0.08)] border border-[rgba(255,123,114,0.18)] rounded-2xl p-4">{error}</div>}

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-5">
        {apps.map((app) => (
          <button
            key={app.id}
            onClick={() => setSelected(app.id)}
            className="group text-left rounded-[28px] bg-[var(--surface)] border border-[var(--line)] p-5 hover:border-[rgba(198,243,107,0.28)] hover:bg-[linear-gradient(180deg,rgba(198,243,107,0.06),rgba(18,25,38,1)_30%)] transition duration-200 active:scale-[0.985]"
          >
            <div className="flex items-start justify-between gap-3">
              <Icon icon={app.icon} name={app.name} />
              <span className={`mt-1 w-2.5 h-2.5 rounded-full ${statusColor(app.runtime.status)} shadow-[0_0_0_4px_rgba(255,255,255,0.03)]`} title={statusLabel(app.runtime.status)} />
            </div>
            <div className="mt-8 font-medium tracking-[-0.02em] truncate text-[1.05rem]">{app.name}</div>
            <div className="text-[13px] text-[var(--muted)] mt-1.5">{statusLabel(app.runtime.status)}</div>
          </button>
        ))}
        {apps.length === 0 && (
          <div className="col-span-full text-[var(--muted)] bg-[var(--surface)] border border-[var(--line)] rounded-[28px] p-7 leading-7">
            Nenhum app configurado. Edite <code className="text-[var(--text)]">homehub.config.json</code>.
          </div>
        )}
      </div>

      {selectedApp && <Detail app={selectedApp} onClose={() => setSelected(null)} onAction={load} onOpenApp={(a) => { setFullscreen(a); setSelected(null); }} />}

      {shutdownConfirm && (
        <div className="fixed inset-0 z-[70] bg-black/55 backdrop-blur-md p-4 flex items-center justify-center" onClick={() => setShutdownConfirm(false)}>
          <div className="w-full max-w-sm rounded-[28px] bg-[var(--surface)] border border-[var(--line)] p-6" onClick={(e) => e.stopPropagation()}>
            <div className="text-[11px] tracking-[0.24em] uppercase text-[var(--muted)] mb-2">Confirmação</div>
            <h2 className="text-xl font-semibold tracking-[-0.03em]">Desligar o PC?</h2>
            <p className="text-sm text-[var(--muted)] mt-3 leading-6">O computador vai desligar imediatamente.</p>
            <div className="flex gap-2 mt-6">
              <button onClick={() => setShutdownConfirm(false)} className="flex-1 px-4 py-3 rounded-2xl bg-[var(--bg)] border border-[var(--line)] text-sm">Cancelar</button>
              <button
                onClick={async () => {
                  try { await api("/api/system/shutdown", { method: "POST" }); } catch {}
                  setShutdownConfirm(false);
                }}
                className="flex-1 px-4 py-3 rounded-2xl bg-[rgba(255,123,114,0.16)] border border-[rgba(255,123,114,0.24)] text-[var(--danger)] font-semibold"
              >Desligar agora</button>
            </div>
          </div>
        </div>
      )}

      {fullscreen && (
        <div className="fixed inset-0 z-[60] bg-[var(--bg)] flex flex-col">
          <div className="flex items-center gap-3 px-4 py-3 bg-[var(--surface)] border-b border-[var(--line)]">
            <button onClick={() => { if ((history.state as any)?.homehubFullscreen) history.back(); else setFullscreen(null); }} className="px-3.5 py-2 rounded-xl bg-[var(--bg)] border border-[var(--line)] hover:border-[var(--line-strong)] text-sm">← HomeHub</button>
            <div className="font-medium tracking-[-0.02em] truncate">{fullscreen.name}</div>
            <div className="ml-auto text-xs text-[var(--muted)] truncate max-w-[40%]">{fullscreen.url}</div>
          </div>
          <iframe
            src={fullscreen.url}
            title={fullscreen.name}
            className="flex-1 w-full bg-black"
            allow="clipboard-read; clipboard-write; microphone; camera; geolocation; fullscreen"
          />
        </div>
      )}
    </div>
  );
}
