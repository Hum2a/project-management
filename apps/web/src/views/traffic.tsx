import { Activity, TriangleAlert, Gauge, Zap, ArrowDown, LockKeyhole, RefreshCw } from "@/components/animate-ui";
import { AnimatedNumber } from "@/components/animated-number";
import { spotlight } from "@/components/react-bits";
import { useEffect, useState } from "react";
import { TrafficChart } from "@/components/series-chart";
import { Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import "./traffic.css";

const facets = {
  route: "Route",
  source: "Source",
  method: "Method",
  status: "Status",
  client: "Client",
  agent: "Agent",
  country: "Country",
  edge: "Edge",
};
type Facet = keyof typeof facets;
const keys = Object.keys(facets) as Facet[];
type Entry = Record<Exclude<Facet, "status">, string> & {
  status: number;
  id: string;
  at_ms: number;
  duration: number;
  replay: boolean;
};
type Stat = Partial<Pick<Entry, Facet>> & {
  current_period: boolean;
  bucket: number | null;
  slot: string | null;
  calls: number;
  errors: number;
  failures: number;
  throttled: number;
  unchanged: number;
  replays: number;
  p50: number;
  p95: number;
  p99: number;
  mean: number;
  peak: number;
};
type Report = { from: number; to: number; step: number; stats: Stat[]; items: Entry[]; nextCursor: string | null };
const hour = 3600000;
const ranges = [
  ["15 min", hour / 4],
  ["1 hour", hour],
  ["24 hours", 24 * hour],
  ["7 days", 168 * hour],
  ["30 days", 720 * hour],
] as const;
const stamp = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
const pct = (n: number, total: number) => (total ? ((100 * n) / total).toFixed(1) + "%" : "—");
function download(data: Report) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "traffic-" + data.to + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function Traffic() {
  const [token, unlock] = useState("");
  return (
    <Page
      title="API traffic"
      description="Request history and performance across the API, every account and webhooks. All times UTC."
      actions={
        token ? (
          <Button variant="outline" size="sm" onClick={() => unlock("")}>
            <LockKeyhole />
            Lock
          </Button>
        ) : undefined
      }
    >
      {token ? (
        <Dashboard token={token} lock={() => unlock("")} />
      ) : (
        <form
          className="mx-auto mt-10 grid w-full max-w-md gap-4 rounded-xl border bg-card p-6"
          onSubmit={(e) => {
            e.preventDefault();
            unlock(String(new FormData(e.currentTarget).get("token")).trim());
          }}
        >
          <LockKeyhole className="text-muted-foreground" />
          <h2 className="font-semibold">Open the request log</h2>
          <label className="grid gap-2 text-sm">
            Log reader token
            <Input name="token" autoComplete="off" required type="password" />
          </label>
          <p className="text-sm text-muted-foreground">
            Use the dedicated LOG_READ_TOKEN. This page keeps it in memory until you lock or leave.
          </p>
          <Button>View traffic</Button>
        </form>
      )}
    </Page>
  );
}

function Dashboard({ token, lock }: { token: string; lock: () => void }) {
  const [range, setRange] = useState(24 * hour);
  const [end, setEnd] = useState(Date.now);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [live, setLive] = useState(false);
  const [cursors, page] = useState<string[]>([]);
  const [data, setData] = useState<Report>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [facet, choose] = useState<Facet>("route");
  const [metric, sort] = useState<"calls" | "errors" | "p95" | "failures">("calls");
  const [latency, toggle] = useState(false);
  function refresh() {
    page([]);
    setEnd(Date.now());
  }
  function filter(key: string, value: string) {
    const next = { ...filters };
    if (value) next[key] = value;
    else delete next[key];
    setFilters(next);
    page([]);
  }
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => { if (!document.hidden) refresh(); }, 60_000);
    return () => clearInterval(timer);
  }, [live]);
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setError("");
    const q = new URLSearchParams({ ...filters, from: String(end - range), to: String(end) });
    if (cursors.length) q.set("cursor", cursors.at(-1)!);
    fetch("/api/logs?" + q, {
      headers: { authorization: "Bearer " + token },
      signal: controller.signal,
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    })
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok || !body.stats) throw Error(body.error || "Unable to load traffic");
        if (!controller.signal.aborted) setData(body);
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setData(undefined);
          setError(e.message);
          setLive(false);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [range, end, filters, token, cursors]);
  const stats = data?.stats ?? [];
  const summary = (current: boolean) =>
    stats.find(
      (s) => s.current_period === current && s.bucket == null && s.slot == null && keys.every((k) => s[k] == null),
    );
  const total = summary(true),
    prior = summary(false);
  const groups = stats.filter((s) => s[facet] != null).sort((a, b) => b[metric] - a[metric]);
  const buckets = new Map(stats.filter((s) => s.bucket != null).map((s) => [s.bucket, s]));
  const slots = new Map(stats.filter((s) => s.slot).map((s) => [s.slot, s.calls]));
  const max = Math.max(1, ...slots.values());
  const series = data
    ? Array.from({ length: Math.ceil((data.to - data.from) / data.step) }, (_, i) => ({
        calls: 0,
        errors: 0,
        failures: 0,
        ...buckets.get(i),
        time: stamp(data.from + i * data.step).slice(5, 16),
      }))
    : [];
  return (
    <div className="traffic grid min-w-0 gap-4 text-sm tabular-nums">
      <section className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Time range"
          value={range}
          onChange={(e) => {
            setRange(Number(e.target.value));
            refresh();
          }}
        >
          {!ranges.some(([, n]) => n === range) && <option value={range}>Custom</option>}
          {ranges.map(([name, n]) => (
            <option key={n} value={n}>
              {name}
            </option>
          ))}
        </select>
        <details>
          <summary className="cursor-pointer text-muted-foreground">Custom dates</summary>
          <form
            className="flex flex-wrap items-end gap-2 pt-2"
            key={end}
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const from = Date.parse(f.get("from") + "Z"),
                to = Date.parse(f.get("to") + "Z");
              setRange(to - from);
              setEnd(to);
              page([]);
              setLive(false);
            }}
          >
            {(["from", "to"] as const).map((k) => (
              <label className="grid gap-1" key={k}>
                {k} UTC
                <Input
                  required
                  type="datetime-local"
                  name={k}
                  defaultValue={new Date(k === "from" ? end - range : end).toISOString().slice(0, 16)}
                />
              </label>
            ))}
            <Button size="sm">Apply</Button>
          </form>
        </details>
        <label className="ml-auto flex items-center gap-2">
          <input
            type="checkbox"
            checked={live}
            onChange={(e) => {
              setLive(e.target.checked);
              if (e.target.checked) refresh();
            }}
          />
          Live · 1m
        </label>
        <Button size="sm" variant="outline" disabled={busy} onClick={refresh}>
          <RefreshCw className={busy ? "animate-spin" : ""} />
          Now
        </Button>
        <form
          className="flex w-full flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            filter(String(f.get("key")), String(f.get("value")).trim());
            e.currentTarget.reset();
          }}
        >
          <select name="key" aria-label="Filter by">
            <option value="id">Request ID</option>
            <option value="minMs">Minimum ms</option>
            {keys.map((k) => (
              <option key={k} value={k}>
                {facets[k]}
              </option>
            ))}
          </select>
          <Input
            className="min-w-36 flex-1"
            name="value"
            placeholder="Exact value, route template or status class (5xx)"
            required
          />
          <Button size="sm" variant="outline">
            Filter
          </Button>
        </form>
        {Object.entries(filters).map(([k, v]) => (
          <Button key={k} variant="secondary" className="max-w-full" size="sm" onClick={() => filter(k, "")}>
            <span className="truncate">
              {k} = {v}
            </span>{" "}
            ×
          </Button>
        ))}
        {Object.keys(filters).length > 0 && (
          <button
            onClick={() => {
              setFilters({});
              page([]);
            }}
          >
            Clear all
          </button>
        )}
      </section>
      {error && (
        <div role="alert">
          {error}{" "}
          <Button onClick={lock} variant="outline">
            Change token
          </Button>
        </div>
      )}
      {busy && !data && <p role="status">Loading traffic…</p>}
      {data && (
        <div className={"grid min-w-0 gap-4 " + (busy ? "pointer-events-none opacity-60" : "")}>
          <div className="text-xs text-muted-foreground">
            {stamp(data.from)} – {stamp(data.to)} UTC · Compared with the preceding equal period
          </div>
          <div className="bits-stagger grid grid-cols-2 gap-2 lg:grid-cols-4">
            {(["calls", "errors", "p95", "p99"] as const).map((key, i) => {
              const value = total?.[key] ?? 0,
                prev = prior?.[key] ?? 0;
              const Icon = [Activity, TriangleAlert, Gauge, Zap][i] ?? Activity;
              return (
                <section key={key} data-motion-target="" onPointerMove={spotlight} className="bits-spotlight bits-kpi" data-tone={i===1?"danger":"info"}>
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <Icon className="size-4 text-primary" />
                    {["Requests", "Errors · 4xx + 5xx", "P95 latency", "P99 latency"][i]}
                  </div>
                  <div className="my-1 text-2xl font-semibold">
                    {!total && i > 1 ? "—" : <><AnimatedNumber value={value} />{i > 1 ? " ms" : ""}</>}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {key === "errors" ? pct(value, total?.calls ?? 0) + " · " : ""}
                    {!prior
                      ? "No baseline"
                      : !prev
                        ? "Previously 0"
                        : !total && i > 1
                          ? "—"
                          : (value > prev ? "+" : "") + pct(value - prev, prev) + " vs prior"}
                  </div>
                </section>
              );
            })}
          </div>
          {!total ? (
            <section>No matching requests in this window.</section>
          ) : (
            <>
              <section>
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <h2>{latency ? "Response time · ms" : "Requests per " + data.step / 60000 + " min"}</h2>
                  <Button variant="outline" size="sm" onClick={() => toggle(!latency)}>
                    {latency ? "Show volume" : "Show latency"}
                  </Button>
                </div>
                <TrafficChart
                  series={series}
                  latency={latency}
                  onSelect={(i) => {
                    const start = data.from + i * data.step;
                    const to = Math.min(data.to, start + data.step);
                    setRange(to - start);
                    setEnd(to);
                    page([]);
                    setLive(false);
                  }}
                />
                <p className="text-xs text-muted-foreground">
                  {latency ? "Green P50 · Blue P95 · Red P99" : "Blue requests · Red errors"} · Select a time interval
                  to zoom in
                </p>
                <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 border-t pt-3 text-xs">
                  {["failures", "throttled", "unchanged", "replays", "mean", "peak"].map((k, i) => (
                    <span key={k}>
                      {["5xx", "429", "304", "Replays", "Mean ms", "Max ms"][i]} <b>{total[k as keyof Stat]}</b>
                    </span>
                  ))}
                </div>
              </section>
              <section>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="mr-auto">Breakdown</h2>
                  <select aria-label="Group by" value={facet} onChange={(e) => choose(e.target.value as Facet)}>
                    {keys.map((k) => (
                      <option key={k} value={k}>
                        {facets[k]}
                      </option>
                    ))}
                  </select>
                  <select aria-label="Rank by" value={metric} onChange={(e) => sort(e.target.value as typeof metric)}>
                    {["calls", "errors", "failures", "p95"].map((k) => (
                      <option key={k} value={k}>
                        Most {k === "failures" ? "5xx" : k}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="mt-3 max-h-80 overflow-auto">
                  <table>
                    <thead>
                      <tr>
                        {[
                          facets[facet],
                          "Calls",
                          "Share",
                          "Errors",
                          "Error %",
                          "5xx",
                          "429",
                          "P50 ms",
                          "P95 ms",
                          "P99 ms",
                        ].map((h) => (
                          <th key={h}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {groups.map((s) => (
                        <tr key={s[facet]}>
                          <td>
                            <button onClick={() => filter(facet, String(s[facet]))}>{s[facet]}</button>
                          </td>
                          <td>{s.calls}</td>
                          <td>
                            <div className="border-b-2 border-chart-1" style={{ width: pct(s.calls, total.calls) }}>
                              {pct(s.calls, total.calls)}
                            </div>
                          </td>
                          {[s.errors, pct(s.errors, s.calls), s.failures, s.throttled, s.p50, s.p95, s.p99].map(
                            (n, i) => (
                              <td key={i}>{n}</td>
                            ),
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-3 text-xs text-muted-foreground">
                  Select a value to filter. Only verified-agent indicates an authenticated agent. Other labels are
                  inferred from request metadata.
                </p>
              </section>
              <section>
                <h2>Weekly pattern</h2>
                <div className="mt-3 overflow-auto">
                  <div
                    className="grid min-w-[480px] gap-1 text-xs text-muted-foreground"
                    style={{ gridTemplateColumns: "32px repeat(24,1fr)" }}
                  >
                    <span />
                    {Array.from({ length: 24 }, (_, i) => (
                      <span key={i}>{i % 3 === 0 ? i : ""}</span>
                    ))}
                    {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d, i) => (
                      <div key={d} className="contents">
                        <span>{d}</span>
                        {Array.from({ length: 24 }, (_, h) => {
                          const n = slots.get(i + 1 + "-" + String(h).padStart(2, "0")) ?? 0;
                          return (
                            <span
                              key={h}
                              className="h-4 rounded-sm bg-chart-1"
                              title={d + " " + h + ":00 UTC · " + n + " requests"}
                              style={{ opacity: n ? 0.2 + 0.8 * Math.sqrt(n / max) : 0.06 }}
                            />
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  Requests by weekday and hour · Darkest cell represents {max.toLocaleString()} calls
                </p>
              </section>
              <section>
                <div className="flex items-center justify-between">
                  <h2>Request log</h2>
                  <Button variant="outline" size="sm" onClick={() => download(data)}>
                    <ArrowDown /> Export page + stats
                  </Button>
                </div>
                <div className="my-3 max-h-[32rem] overflow-auto">
                  <table>
                    <thead>
                      <tr>
                        {[
                          "Time",
                          "Status",
                          "Method",
                          "Route",
                          "ms",
                          "Source",
                          "Client",
                          "Agent",
                          "Country",
                          "Edge",
                          "Replay",
                          "Request ID",
                        ].map((h) => (
                          <th key={h}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {data.items.map((e) => (
                        <tr key={e.id}>
                          <td>{stamp(e.at_ms)}</td>
                          <td className={e.status >= 400 ? "text-destructive" : "text-chart-2"}>
                            <button onClick={() => filter("status", String(e.status))}>{e.status}</button>
                          </td>
                          <td>{e.method}</td>
                          <td>
                            <button onClick={() => filter("route", e.route)}>{e.route}</button>
                          </td>
                          <td>{e.duration}</td>
                          <td>{e.source}</td>
                          <td>{e.client}</td>
                          <td>{e.agent}</td>
                          <td>{e.country}</td>
                          <td>{e.edge}</td>
                          <td>{e.replay ? "Yes" : "—"}</td>
                          <td className="select-all font-mono">{e.id}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex items-center justify-end gap-2">
                  <span className="mr-auto">Page {cursors.length + 1}</span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!cursors.length}
                    onClick={() => page(cursors.slice(0, -1))}
                  >
                    Newer
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!data.nextCursor}
                    onClick={() => {
                      setLive(false);
                      page([...cursors, data.nextCursor!]);
                    }}
                  >
                    Older
                  </Button>
                </div>
              </section>
            </>
          )}
        </div>
      )}
    </div>
  );
}
