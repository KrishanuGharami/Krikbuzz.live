import React, { useEffect, useState, useCallback } from 'react';
import {
  Activity,
  ArrowLeft,
  CheckCircle2,
  AlertTriangle,
  Database,
  Radio,
  Cpu,
  Sparkles,
  RefreshCw,
  Clock,
  ShieldCheck,
  ExternalLink,
} from 'lucide-react';

function formatUptime(seconds) {
  const s = Math.max(0, Math.floor(seconds || 0));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${rem}s`;
  if (m > 0) return `${m}m ${rem}s`;
  return `${rem}s`;
}

function Meter({ used, max, label }) {
  const safeMax = Math.max(1, max || 1);
  const pct = Math.min(100, Math.round(((used || 0) / safeMax) * 100));
  const barColor =
    pct >= 90 ? 'bg-rose-400' : pct >= 70 ? 'bg-amber-400' : 'bg-[#A3E635]';

  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-xs">
        <span className="text-slate-400">{label}</span>
        <span className="font-semibold text-white tabular-nums">
          {used ?? 0} / {max ?? 0}
        </span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
        <div
          className={`h-full rounded-full transition-all duration-300 ${barColor}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function StatusPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadStatus = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    try {
      const res = await fetch('/api/health/details', { cache: 'no-store' });
      const json = await res.json();
      setData(json);
      setError('');
    } catch (err) {
      setError(err.message || 'Unable to reach /api/health/details');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadStatus();
    const timer = setInterval(() => loadStatus(false), 5000);
    return () => clearInterval(timer);
  }, [loadStatus]);

  const isHealthy = data?.status === 'ok';
  const rl = data?.ai?.rateLimit;

  return (
    <div className="min-h-screen bg-[#070D17] text-slate-100">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#070D17]/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <img src="/icon.svg" alt="Krikbuzz Live logo" className="h-9 w-9 rounded-xl" />
            <div>
              <div className="font-display text-base font-bold text-white sm:text-lg">
                Krikbuzz <span className="text-[#A3E635]">Live</span>{' '}
                <span className="text-sm font-medium text-slate-400">Status</span>
              </div>
              <p className="hidden text-[11px] text-slate-400 sm:block">
                Real-time backend health diagnostics • Auto-refreshes every 5s
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => loadStatus(true)}
              disabled={refreshing}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-700 bg-[#101A2E] px-3 text-xs font-medium text-slate-200 transition hover:border-[#A3E635]/50 hover:text-[#A3E635] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <a
              href="/"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#A3E635] px-3 text-xs font-semibold text-[#070D17] transition hover:bg-[#BEF264]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Match Centre</span>
            </a>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-5 px-4 py-6 sm:px-6">
        {/* Overall Banner */}
        <section
          className={`rounded-2xl border p-5 sm:p-6 ${
            error || (data && !isHealthy)
              ? 'border-amber-400/35 bg-amber-400/5'
              : 'border-[#A3E635]/30 bg-[#0E1627]'
          }`}
        >
          {loading ? (
            <div className="animate-pulse space-y-3">
              <div className="h-6 w-48 rounded bg-slate-800" />
              <div className="h-4 w-72 rounded bg-slate-800/70" />
            </div>
          ) : error ? (
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-amber-300" />
              <div>
                <h1 className="font-display text-lg font-bold text-white">
                  Unable to reach backend
                </h1>
                <p className="mt-1 text-sm text-amber-200">{error}</p>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                {isHealthy ? (
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#A3E635]/15 text-[#A3E635]">
                    <CheckCircle2 className="h-6 w-6" />
                  </div>
                ) : (
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-400/15 text-amber-300">
                    <AlertTriangle className="h-6 w-6" />
                  </div>
                )}
                <div>
                  <h1 className="font-display text-xl font-bold text-white">
                    {isHealthy ? 'All Core Systems Operational' : 'System Degraded'}
                  </h1>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" />
                      Uptime: <strong className="text-slate-200 tabular-nums">{formatUptime(data.uptimeSeconds)}</strong>
                    </span>
                    <span className="tabular-nums">
                      Updated {data.timestamp ? new Date(data.timestamp).toLocaleTimeString() : '—'}
                    </span>
                  </p>
                </div>
              </div>

              <span
                className={`rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-wider ${
                  isHealthy
                    ? 'border-[#A3E635]/40 bg-[#A3E635]/10 text-[#A3E635]'
                    : 'border-amber-400/40 bg-amber-400/10 text-amber-300'
                }`}
              >
                {data.status}
              </span>
            </div>
          )}
        </section>

        {/* Core Component Cards */}
        {!loading && data && (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {/* Database */}
              <div className="rounded-2xl border border-slate-800 bg-[#0E1627] p-4">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-400">
                    <Database className="h-4 w-4 text-[#A3E635]" />
                    PostgreSQL
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      data.database?.status === 'ok'
                        ? 'bg-[#A3E635]/15 text-[#A3E635]'
                        : 'bg-rose-500/20 text-rose-300'
                    }`}
                  >
                    {data.database?.status || 'unknown'}
                  </span>
                </div>
                <div className="mt-3 font-display text-2xl font-bold text-white tabular-nums">
                  {data.database?.latencyMs !== null && data.database?.latencyMs !== undefined
                    ? `${data.database.latencyMs} ms`
                    : '—'}
                </div>
                <p className="mt-1 text-[11px] text-slate-500">Query ping latency (`SELECT 1`)</p>
              </div>

              {/* Simulator */}
              <div className="rounded-2xl border border-slate-800 bg-[#0E1627] p-4">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-400">
                    <Activity className="h-4 w-4 text-sky-300" />
                    Simulator
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      data.simulator?.running
                        ? 'bg-[#A3E635]/15 text-[#A3E635]'
                        : 'bg-amber-400/15 text-amber-300'
                    }`}
                  >
                    {data.simulator?.running ? 'running' : data.simulator?.paused ? 'paused' : 'stopped'}
                  </span>
                </div>
                <div className="mt-3 font-display text-2xl font-bold text-white tabular-nums">
                  {data.simulator?.intervalMs ? `${(data.simulator.intervalMs / 1000).toFixed(1)}s` : '—'}
                </div>
                <p className="mt-1 text-[11px] text-slate-500">Delivery interval on demo match</p>
              </div>

              {/* WebSockets */}
              <div className="rounded-2xl border border-slate-800 bg-[#0E1627] p-4">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-400">
                    <Radio className="h-4 w-4 text-[#A3E635]" />
                    WebSockets
                  </span>
                  <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
                    native ws
                  </span>
                </div>
                <div className="mt-3 font-display text-2xl font-bold text-white tabular-nums">
                  {data.websocket?.connectedClients ?? 0}
                </div>
                <p className="mt-1 text-[11px] text-slate-500 tabular-nums">
                  {data.websocket?.demoMatchClients ?? 0} watching demo match
                </p>
              </div>

              {/* AI Provider */}
              <div className="rounded-2xl border border-slate-800 bg-[#0E1627] p-4">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-400">
                    <Sparkles className="h-4 w-4 text-[#A3E635]" />
                    AI Engine
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      data.ai?.configured
                        ? 'bg-[#A3E635]/15 text-[#A3E635]'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {data.ai?.configured ? data.ai.provider : 'fallback'}
                  </span>
                </div>
                <div className="mt-3 truncate font-display text-lg font-bold text-white">
                  {data.ai?.model || 'Deterministic'}
                </div>
                <p className="mt-1 text-[11px] text-slate-500">
                  {rl?.cooldownActive
                    ? `Cooldown active (${rl.cooldownRemainingSec}s left)`
                    : 'Ready for commentary & Q&A'}
                </p>
              </div>
            </div>

            {/* AI Rate Limit & Quota Protection Card */}
            {rl && (
              <section className="rounded-2xl border border-slate-800 bg-[#0E1627] p-5">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="flex items-center gap-2 font-display text-sm font-bold text-white">
                    <ShieldCheck className="h-4 w-4 text-[#A3E635]" />
                    AI Rate Limit &amp; Quota Protection
                  </h2>
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="rounded-full border border-slate-700 bg-[#0A111F] px-2.5 py-0.5 text-slate-300">
                      Key moments only: <strong className="text-white">{rl.commentaryKeyMomentsOnly ? 'ON' : 'OFF'}</strong>
                    </span>
                    <span className="rounded-full border border-slate-700 bg-[#0A111F] px-2.5 py-0.5 text-slate-300 tabular-nums">
                      Min interval: <strong className="text-white">{Math.round((rl.commentaryMinIntervalMs || 0) / 1000)}s</strong>
                    </span>
                  </div>
                </div>

                {rl.cooldownActive && (
                  <div className="mb-4 flex items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-400/10 px-3.5 py-2.5 text-xs text-amber-200">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>
                      Circuit breaker is active after an upstream 429/503. AI calls are paused for{' '}
                      <strong className="tabular-nums">{rl.cooldownRemainingSec}s</strong> while deterministic fallbacks serve users.
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Meter used={rl.callsLastMinute} max={rl.maxPerMinute} label="LLM calls (rolling 60s)" />
                  <Meter used={rl.callsToday} max={rl.maxPerDay} label={`LLM calls today (${rl.dayUtc} UTC)`} />
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                  {[
                    { label: 'Skipped (0 viewers)', value: rl.skippedNoClients },
                    { label: 'Throttled balls', value: rl.skippedThrottled },
                    { label: 'Cache hits', value: rl.cacheHits },
                    { label: 'Rate-limit blocks', value: rl.rateLimitRejections },
                    { label: 'Cooldown trips', value: rl.cooldownTrips },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="rounded-xl border border-slate-800 bg-[#0A111F] px-3 py-2.5"
                    >
                      <div className="text-[10px] text-slate-400">{item.label}</div>
                      <div className="mt-1 font-display text-lg font-bold text-white tabular-nums">
                        {item.value ?? 0}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Raw JSON Endpoint Links */}
            <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800/80 bg-[#0A111F] px-4 py-3 text-xs text-slate-400">
              <div className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-slate-500" />
                <span>Service: <strong className="text-slate-200">{data.service}</strong></span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <a
                  href="/api/health?format=json"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-slate-300 transition hover:text-[#A3E635]"
                >
                  /api/health (JSON) <ExternalLink className="h-3 w-3" />
                </a>
                <a
                  href="/api/health/details"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-slate-300 transition hover:text-[#A3E635]"
                >
                  /api/health/details <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
