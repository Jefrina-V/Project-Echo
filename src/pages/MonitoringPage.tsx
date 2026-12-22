import { useEffect, useRef, useState } from 'react';
import { Activity, Cpu, Database, Gauge, Radio, Zap } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AppShell } from '../layouts/AppShell';
import { EchoWindow } from '../components/EchoWindow';
import { EchoButton, PastelKpiTile } from '../components/EchoUI';
import { useProjects } from '../contexts/ProjectContext';
import { api, extractErrorMessage } from '../services/api';
import type { MetricPoint } from '../types/echo';

type Scenario = 'normal' | 'traffic_spike' | 'memory_leak' | 'db_slowdown';

export function MonitoringPage() {
  const { activeProjectId } = useProjects();
  const [metrics, setMetrics] = useState<MetricPoint[]>([]);
  const [scenario, setScenario] = useState<Scenario>('normal');
  const [wsState, setWsState] = useState<'connecting' | 'live' | 'closed'>('connecting');
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState('');
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!activeProjectId) return;
    api
      .get<{ metrics: MetricPoint[]; scenario: Scenario }>('/monitoring', { params: { projectId: activeProjectId } })
      .then((res) => {
        setMetrics(res.data.metrics);
        setScenario(res.data.scenario);
      })
      .catch(() => {
        // Handled cleanly via empty state / live WS ticks
      });
  }, [activeProjectId]);

  useEffect(() => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws/telemetry`);
    wsRef.current = ws;

    ws.onopen = () => setWsState('live');
    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data) as { type: string; metric?: MetricPoint; scenario?: Scenario };
        if (msg.scenario) setScenario(msg.scenario);
        if (msg.type === 'tick' && msg.metric) {
          setMetrics((prev) => [...prev.slice(-39), msg.metric!]);
        }
      } catch {
        // ignore malformed packet
      }
    };
    ws.onclose = () => setWsState('closed');
    ws.onerror = () => setWsState('closed');

    return () => {
      ws.close();
    };
  }, []);

  const switchScenario = async (next: Scenario) => {
    if (switching || next === scenario) return;
    const prev = scenario;
    setSwitching(true);
    setError('');
    setScenario(next);
    try {
      await api.post('/monitoring/scenario', { scenario: next });
    } catch (err) {
      setScenario(prev);
      setError(extractErrorMessage(err));
    } finally {
      setSwitching(false);
    }
  };

  const latest = metrics[metrics.length - 1];
  const chartRows = metrics.map((m) => ({
    time: new Date(m.timestamp).toLocaleTimeString([], { minute: '2-digit', second: '2-digit' }),
    cpu: m.cpuPct,
    memory: m.memoryPct,
    apiLatency: m.apiLatencyMs,
    dbLatency: m.dbLatencyMs,
    rps: m.requestRateRps,
    errorRate: m.errorRatePct,
    anomaly: Math.round((m.anomalyScore ?? 0) * 100),
  }));

  return (
    <AppShell
      title="Live Monitoring"
      subtitle="Real-time WebSocket telemetry stream with live Isolation Forest anomaly scoring"
      actions={
        <div className="inline-flex items-center gap-2 text-xs font-semibold px-3 py-1.5 rounded-full border-2 border-[var(--echo-border)] bg-[var(--echo-card)]">
          <Radio className={`w-3.5 h-3.5 ${wsState === 'live' ? 'text-[var(--echo-success)]' : 'text-[var(--echo-warning)]'}`} />
          <span>WebSocket: {wsState === 'live' ? 'Streaming' : wsState}</span>
        </div>
      }
    >
      <EchoWindow title="Demo Telemetry Generator" icon={<Zap className="w-4 h-4" />} tint="lavender">
        {error && (
          <div className="echo-window-sm bg-[var(--tint-blush)] px-3 py-2 text-xs font-semibold text-[#dc5a72] mb-3">
            {error}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2.5">
          {(
            [
              { id: 'normal', label: 'Normal Baseline' },
              { id: 'traffic_spike', label: 'Traffic Spike' },
              { id: 'memory_leak', label: 'Memory Leak Ramp' },
              { id: 'db_slowdown', label: 'Database Slowdown' },
            ] as const
          ).map((item) => (
            <EchoButton
              key={item.id}
              size="sm"
              variant={scenario === item.id ? 'primary' : 'ghost'}
              disabled={switching}
              onClick={() => switchScenario(item.id)}
            >
              {item.label}
            </EchoButton>
          ))}
        </div>
      </EchoWindow>

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <PastelKpiTile label="CPU" value={`${latest?.cpuPct ?? 0}%`} subtext="cluster avg" tone="blush" icon={<Cpu className="w-3.5 h-3.5" />} />
        <PastelKpiTile label="Memory" value={`${latest?.memoryPct ?? 0}%`} subtext="resident set" tone="lavender" icon={<Gauge className="w-3.5 h-3.5" />} />
        <PastelKpiTile label="API Latency" value={`${latest?.apiLatencyMs ?? 0}ms`} subtext="p95 estimate" tone="sky" icon={<Activity className="w-3.5 h-3.5" />} />
        <PastelKpiTile label="DB Latency" value={`${latest?.dbLatencyMs ?? 0}ms`} subtext="query avg" tone="butter" icon={<Database className="w-3.5 h-3.5" />} />
        <PastelKpiTile label="Req Rate" value={`${latest?.requestRateRps ?? 0}`} subtext="req / sec" tone="mint" />
        <PastelKpiTile label="Error Rate" value={`${latest?.errorRatePct ?? 0}%`} subtext={`uptime ${latest?.uptimePct ?? 99.9}%`} tone="blush" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <EchoWindow title="CPU & Memory Utilization" subtitle="live %" tint="default">
          <div className="h-[260px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartRows} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--echo-border-soft)" />
                <XAxis dataKey="time" tick={{ fontSize: 10, fill: 'var(--echo-muted)' }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 10, fill: 'var(--echo-muted)' }} unit="%" />
                <Tooltip contentStyle={{ backgroundColor: 'var(--echo-card)', border: '2px solid var(--echo-border)', borderRadius: '12px', fontSize: '12px' }} />
                <Line type="monotone" dataKey="cpu" name="CPU %" stroke="#fb7185" strokeWidth={2.5} dot={false} />
                <Line type="monotone" dataKey="memory" name="Memory %" stroke="#a78bfa" strokeWidth={2.5} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </EchoWindow>

        <EchoWindow title="API & Database Latency" subtitle="live ms" tint="sky">
          <div className="h-[260px]">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartRows} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--echo-border-soft)" />
                <XAxis dataKey="time" tick={{ fontSize: 10, fill: 'var(--echo-muted)' }} />
                <YAxis tick={{ fontSize: 10, fill: 'var(--echo-muted)' }} unit="ms" />
                <Tooltip contentStyle={{ backgroundColor: 'var(--echo-card)', border: '2px solid var(--echo-border)', borderRadius: '12px', fontSize: '12px' }} />
                <Area type="monotone" dataKey="apiLatency" name="API ms" stroke="#438deb" fill="#60a5fa" fillOpacity={0.25} strokeWidth={2.5} />
                <Area type="monotone" dataKey="dbLatency" name="DB ms" stroke="#d98b36" fill="#fbbf77" fillOpacity={0.22} strokeWidth={2.5} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </EchoWindow>

        <EchoWindow title="Request Rate Throughput" subtitle="req/s" tint="mint">
          <div className="h-[230px]">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartRows} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--echo-border-soft)" />
                <XAxis dataKey="time" tick={{ fontSize: 10, fill: 'var(--echo-muted)' }} />
                <YAxis tick={{ fontSize: 10, fill: 'var(--echo-muted)' }} />
                <Tooltip contentStyle={{ backgroundColor: 'var(--echo-card)', border: '2px solid var(--echo-border)', borderRadius: '12px', fontSize: '12px' }} />
                <Area type="monotone" dataKey="rps" name="Req/s" stroke="#239b78" fill="#6ee7b7" fillOpacity={0.28} strokeWidth={2.5} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </EchoWindow>

        <EchoWindow title="Online Anomaly Score (Isolation Forest)" subtitle="0–100" tint="butter">
          <div className="h-[230px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartRows} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--echo-border-soft)" />
                <XAxis dataKey="time" tick={{ fontSize: 10, fill: 'var(--echo-muted)' }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 10, fill: 'var(--echo-muted)' }} />
                <Tooltip contentStyle={{ backgroundColor: 'var(--echo-card)', border: '2px solid var(--echo-border)', borderRadius: '12px', fontSize: '12px' }} />
                <Line type="monotone" dataKey="anomaly" name="Anomaly Score" stroke="#dc5a72" strokeWidth={2.5} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </EchoWindow>
      </div>
    </AppShell>
  );
}
