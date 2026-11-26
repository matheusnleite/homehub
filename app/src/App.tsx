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
    case "running": return "bg-emerald-400";
    case "running_external": return "bg-amber-400";
    case "starting": return "bg-sky-400";
    case "error": return "bg-rose-400";
    default: return "bg-zinc-500";
  }
}

function Icon({ icon, name }: { icon?: string; name: string }) {
  const value = (icon || "").trim();
  const isImage = /^https?:\/\/|^\/|^\.\.?\/|^data:image\//.test(value) || /\.(png|jpg|jpeg|svg|webp|gif)$/i.test(value);
  if (isImage) {
    return <img src={value} alt={name} className="w-12 h-12 rounded-2xl object-cover" />;
  }
  const text = value || name.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase();
  const emojiLike = /\p{Extended_Pictographic}/u.test(text) || text.length <= 3;
  return (
    <div className={`w-12 h-12 rounded-2xl flex items-center justify-center ${emojiLike ? "text-3xl bg-white/5" : "text-sm font-bold bg-gradient-to-br from-blue-500/30 to-violet-500/30 text-blue-100"}`}>
      {text}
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
        className="w-full max-w-sm bg-white/5 border border-white/10 rounded-3xl p-6 backdrop-blur"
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
        <div className="text-4xl mb-3">🏠</div>
        <h1 className="text-2xl font-semibold">HomeHub</h1>
        <p className="text-sm text-zinc-400 mt-1 mb-5">Entre com a senha pra acessar seus apps.</p>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Senha"
          className="w-full rounded-2xl bg-black/20 border border-white/10 px-4 py-3 outline-none focus:border-blue-400"
          autoFocus
        />
        {error && <div className="text-rose-400 text-sm mt-3">{error}</div>}
        <button disabled={busy} className="mt-4 w-full rounded-2xl bg-blue-500 hover:bg-blue-400 disabled:opacity-50 px-4 py-3 font-medium">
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
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm p-4 flex items-end sm:items-center justify-center" onClick={onClose}>
      <div className="w-full max-w-2xl max-h-[92vh] overflow-hidden rounded-3xl bg-[#121826] border border-white/10 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="p-5 border-b border-white/10 flex items-start gap-4">
          <Icon icon={app.icon} name={app.name} />
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-semibold truncate">{app.name}</h2>
              <span className={`w-2.5 h-2.5 rounded-full ${statusColor(app.runtime.status)}`} />
              <span className="text-xs text-zinc-400">{statusLabel(app.runtime.status)}</span>
            </div>
            <div className="text-xs text-zinc-500 mt-1 truncate">{app.url}</div>
            <div className="text-xs text-zinc-500 truncate">{app.cwd}</div>
          </div>
          <button onClick={onClose} className="text-zinc-400 hover:text-white px-2 py-1">✕</button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto max-h-[calc(92vh-88px)]">
          <div className="flex flex-wrap gap-2">
            <button disabled={!!busy} onClick={() => act("start", () => api(`/api/apps/${app.id}/start`, { method: "POST" }))} className="px-4 py-2 rounded-xl bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30 disabled:opacity-50">Iniciar</button>
            <button disabled={!!busy} onClick={() => act("stop", () => api(`/api/apps/${app.id}/stop`, { method: "POST" }))} className="px-4 py-2 rounded-xl bg-rose-500/20 text-rose-300 hover:bg-rose-500/30 disabled:opacity-50">Parar</button>
            <button disabled={!!busy} onClick={() => act("restart", () => api(`/api/apps/${app.id}/restart`, { method: "POST" }))} className="px-4 py-2 rounded-xl bg-amber-500/20 text-amber-300 hover:bg-amber-500/30 disabled:opacity-50">Reiniciar</button>
            <button onClick={() => onOpenApp(app)} className="px-4 py-2 rounded-xl bg-violet-500/20 text-violet-300 hover:bg-violet-500/30">Abrir aqui</button>
            <button
              onClick={() => {
                const url = app.url;
                const isAndroid = /Android/i.test(navigator.userAgent);
                if (isAndroid) {
                  try {
                    const u = new URL(url);
                    const intent = `intent://${u.host}${u.pathname}${u.search}${u.hash}#Intent;scheme=${u.protocol.replace(":", "")};action=android.intent.action.VIEW;S.browser_fallback_url=${encodeURIComponent(url)};end`;
                    const a = document.createElement("a");
                    a.href = intent;
                    a.style.display = "none";
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    return;
                  } catch {}
                }
                window.open(url, "_blank", "noopener,noreferrer");
              }}
              className="px-4 py-2 rounded-xl bg-blue-500/20 text-blue-300 hover:bg-blue-500/30"
            >Abrir fora</button>
          </div>

          {err && <div className="text-sm text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-xl p-3">{err}</div>}
          {app.runtime.lastError && <div className="text-sm text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-xl p-3">Último erro: {app.runtime.lastError}</div>}

          <div className="grid grid-cols-2 gap-2 text-xs text-zinc-400">
            <div className="bg-white/5 rounded-xl p-3"><div className="text-zinc-500">PID</div><div>{app.runtime.pid ?? "-"}</div></div>
            <div className="bg-white/5 rounded-xl p-3"><div className="text-zinc-500">Porta</div><div>{app.port ?? "-"}</div></div>
            <div className="bg-white/5 rounded-xl p-3 col-span-2"><div className="text-zinc-500">Comando</div><div className="font-mono break-all">{app.startCommand}</div></div>
          </div>

          <div>
            <div className="text-sm text-zinc-300 mb-2">Logs</div>
            <div className="bg-black/30 border border-white/10 rounded-2xl p-3 h-72 overflow-auto font-mono text-xs leading-5">
              {logs.length === 0 ? <div className="text-zinc-600">Sem logs ainda.</div> : logs.map((l) => (
                <div key={l.id + "-" + l.at} className="whitespace-pre-wrap break-words text-zinc-300">{l.line}</div>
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
    <div className="min-h-screen p-5 sm:p-8 max-w-6xl mx-auto">
      <header className="flex items-center justify-between mb-8">
        <div>
          <div className="text-sm text-zinc-400">Mini OS</div>
          <h1 className="text-3xl font-semibold tracking-tight">HomeHub</h1>
        </div>
        <div className="flex gap-2">
          <button onClick={load} className="px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-sm hover:bg-white/10">Atualizar</button>
          <button
            onClick={async () => { await api("/api/logout", { method: "POST" }); setAuthed(false); }}
            className="px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-sm hover:bg-white/10"
          >Sair</button>
        </div>
      </header>

      {error && <div className="mb-4 text-sm text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-xl p-3">{error}</div>}

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
        {apps.map((app) => (
          <button
            key={app.id}
            onClick={() => setSelected(app.id)}
            className="text-left rounded-3xl bg-white/5 border border-white/10 p-4 hover:bg-white/8 hover:border-white/20 transition active:scale-[0.99]"
          >
            <div className="flex items-start justify-between gap-3">
              <Icon icon={app.icon} name={app.name} />
              <span className={`mt-1 w-2.5 h-2.5 rounded-full ${statusColor(app.runtime.status)}`} title={statusLabel(app.runtime.status)} />
            </div>
            <div className="mt-4 font-medium truncate">{app.name}</div>
            <div className="text-xs text-zinc-400 mt-1">{statusLabel(app.runtime.status)}</div>
          </button>
        ))}
        {apps.length === 0 && (
          <div className="col-span-full text-zinc-500 bg-white/5 border border-white/10 rounded-3xl p-6">
            Nenhum app configurado. Edite <code className="text-zinc-300">homehub.config.json</code>.
          </div>
        )}
      </div>

      {selectedApp && <Detail app={selectedApp} onClose={() => setSelected(null)} onAction={load} onOpenApp={(a) => { setFullscreen(a); setSelected(null); }} />}

      {fullscreen && (
        <div className="fixed inset-0 z-[60] bg-[#0b0f14] flex flex-col">
          <div className="flex items-center gap-3 px-4 py-3 bg-[#121826] border-b border-white/10">
            <button onClick={() => { if ((history.state as any)?.homehubFullscreen) history.back(); else setFullscreen(null); }} className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-sm">← HomeHub</button>
            <div className="font-medium truncate">{fullscreen.name}</div>
            <div className="ml-auto text-xs text-zinc-500 truncate max-w-[40%]">{fullscreen.url}</div>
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
