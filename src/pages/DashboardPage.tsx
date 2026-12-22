import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Cpu,
  History,
  ShieldAlert,
  Timer,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AppShell } from '../layouts/AppShell';
import { EchoWindow } from '../components/EchoWindow';
import { EchoMascot } from '../components/EchoMascot';
import {
  EchoButton,
  PastelKpiTile,
  SegmentedMeter,
  SeverityText,
} from '../components/EchoUI';
import { useProjects } from '../contexts/ProjectContext';
import { api, extractErrorMessage } from '../services/api';
import type { AuditLogEntry, Incident, MetricPoint, ServiceNode } from '../types/echo';

interface DashboardPayload {
  project: { id: string; name: string; healthScore: number; environment: string; telemetrySource: string } | null;
  services: ServiceNode[];
  metrics: MetricPoint[];
  recentIncidents: Incident[];
  recentActivity: AuditLogEntry[];
  summary: {
    healthScore: number;
    availabilityPct: number;
    activeIncidents: number;
    avgResponseMs: number;
    errorRatePct: number;
    cpuPct: number;
    memoryPct: number;
    resolvedCount: number;
    telemetrySource: string;
  } | null;
}

export function DashboardPage() {
  const { activeProject, activeProjectId } = useProjects();
  const [range, setRange] = useState<'15m' | '1h' | '6h'>('1h');
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!activeProjectId) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    api
      .get<DashboardPayload>('/dashboard', { params: { projectId: activeProjectId, range } })
      .then((res) => {
        if (!cancelled) setData(res.data);
      })
      .catch((err) => {
        if (!cancelled) setError(extractErrorMessage(err, 'Unable to load dashboard telemetry.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeProjectId, range]);

  const summary = data?.summary;
  const chartData = (data?.metrics || []).map((m) => ({
    time: new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    latency: m.apiLatencyMs,
    db: m.dbLatencyMs,
    cpu: m.cpuPct,
    mem: m.memoryPct,
  }));

  return (
    <AppShell
      title="Main Dashboard"
      subtitle="System health, live telemetry trends, active incidents, and recent actions"
      actions={
        <div className="flex items-center gap-2">
          {(['15m', '1h', '6h'] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRange(r)}
              className={`echo-btn px-3 py-1.5 text-xs font-bold cursor-pointer ${
                range === r ? 'bg-[var(--echo-accent)] text-[var(--echo-accent-text)]' : 'bg-[var(--echo-card)]'
              }`}
            >
              {r}
            </button>
          ))}
        </div>
      }
    >
      {error && (
        <div className="echo-window-sm bg-[var(--tint-blush)] px-4 py-2.5 text-xs font-semibold text-[#dc5a72]">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="echo-window p-10 text-center text-sm text-[var(--echo-muted)]">Loading project telemetry...</div>
      ) : (
        <div className="space-y-5">
          {/* Status Logbook Pastel KPI Window */}
          <EchoWindow
            title={`Status · ${data?.project?.name || activeProject?.name || 'Workspace'}`}
            subtitle={activeProject?.repoFullName ? `${activeProject.repoFullName} (${activeProject.repoBranch || 'main'})` : data?.project?.environment || 'sandbox'}
            icon={<Activity className="w-4 h-4" />}
            tint="butter"
          >
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 mb-4">
              <PastelKpiTile
                label="Availability"
                value={`${summary?.availabilityPct ?? 99.9}%`}
                subtext="rolling window"
                tone="mint"
                icon={<Activity className="w-4 h-4" />}
              />
              <PastelKpiTile
                label="Active Incidents"
                value={summary?.activeIncidents ?? 0}
                subtext={`${summary?.resolvedCount ?? 0} resolved`}
                tone="blush"
                icon={<ShieldAlert className="w-4 h-4" />}
              />
              <PastelKpiTile
                label="Avg Response"
                value={`${summary?.avgResponseMs ?? 0}ms`}
                subtext={`error rate ${summary?.errorRatePct ?? 0}%`}
                tone="sky"
                icon={<Timer className="w-4 h-4" />}
              />
              <PastelKpiTile
                label="CPU / Memory"
                value={`${summary?.cpuPct ?? 0}% / ${summary?.memoryPct ?? 0}%`}
                subtext="cluster utilization"
                tone="lavender"
                icon={<Cpu className="w-4 h-4" />}
              />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
              <div className="lg:col-span-8">
                <SegmentedMeter
                  label="Overall System Health"
                  valuePct={summary?.healthScore ?? 85}
                  tone={(summary?.healthScore ?? 85) >= 90 ? 'mint' : (summary?.healthScore ?? 85) >= 75 ? 'warning' : 'critical'}
                />
              </div>
              <div className="lg:col-span-4 flex justify-start lg:justify-end">
                <EchoMascot
                  mood={(summary?.activeIncidents ?? 0) > 0 ? 'alert' : 'happy'}
                  message={
                    (summary?.activeIncidents ?? 0) > 0
                      ? `${summary?.activeIncidents} open incident(s) need triage.`
                      : 'Everything is purring smoothly.'
                  }
                  size={56}
                />
              </div>
            </div>
          </EchoWindow>

          {/* Charts + Service Health */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <EchoWindow
              title="Performance Trends"
              subtitle={`API & DB latency (${range})`}
              className="lg:col-span-7"
            >
              <div className="h-[270px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--echo-border-soft)" />
                    <XAxis dataKey="time" tick={{ fontSize: 11, fill: 'var(--echo-muted)' }} />
                    <YAxis tick={{ fontSize: 11, fill: 'var(--echo-muted)' }} unit="ms" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--echo-card)',
                        border: '2px solid var(--echo-border)',
                        borderRadius: '12px',
                        fontSize: '12px',
                      }}
                    />
                    <Area type="monotone" dataKey="latency" name="API Latency" stroke="#60a5fa" fill="#60a5fa" fillOpacity={0.22} strokeWidth={2.5} />
                    <Area type="monotone" dataKey="db" name="DB Latency" stroke="#a78bfa" fill="#a78bfa" fillOpacity={0.2} strokeWidth={2.5} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </EchoWindow>

            <EchoWindow title="Service Health" subtitle={`${data?.services.length || 0} nodes`} tint="mint" className="lg:col-span-5">
              <div className="space-y-2 max-h-[270px] overflow-y-auto pr-1">
                {(data?.services || []).map((svc) => (
                  <div
                    key={svc.id}
                    className="echo-window-sm bg-[var(--echo-card)] px-3.5 py-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[var(--echo-text)] truncate">{svc.name}</div>
                      <div className="text-[11px] text-[var(--echo-muted)] capitalize">
                        {svc.kind} · v{svc.version}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-xs font-mono font-semibold tabular-nums">{svc.avgLatencyMs}ms</div>
                      <div
                        className={`text-[10px] font-bold capitalize ${
                          svc.status === 'healthy'
                            ? 'text-[var(--echo-success)]'
                            : svc.status === 'degraded'
                            ? 'text-[var(--echo-warning)]'
                            : 'text-[var(--echo-critical)]'
                        }`}
                      >
                        {svc.status}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </EchoWindow>
          </div>

          {/* Recent Incidents + Activity */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <EchoWindow
              title="Recent Incidents"
              className="lg:col-span-7"
              headerRight={
                <Link to="/incidents" className="text-xs font-bold text-[var(--echo-accent)] hover:underline inline-flex items-center gap-1">
                  View all <ArrowRight className="w-3 h-3" />
                </Link>
              }
            >
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b-2 border-[var(--echo-border-soft)] text-[var(--echo-muted)]">
                      <th className="py-2 pr-3 font-semibold">Incident</th>
                      <th className="py-2 px-2 font-semibold">Service</th>
                      <th className="py-2 px-2 font-semibold">Severity</th>
                      <th className="py-2 pl-2 font-semibold text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data?.recentIncidents || []).length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-xs text-[var(--echo-muted)]">
                          No incidents recorded for <strong>{activeProject?.name || 'this project'}</strong> yet.{' '}
                          <Link to={activeProject?.repoFullName ? '/incidents' : '/github'} className="font-bold text-[var(--echo-accent)] underline">
                            {activeProject?.repoFullName ? `Scan ${activeProject.repoFullName}` : 'Connect a GitHub repo'}
                          </Link>
                        </td>
                      </tr>
                    ) : (
                      (data?.recentIncidents || []).map((inc) => (
                        <tr key={inc.id} className="border-b border-[var(--echo-border-soft)]/60">
                          <td className="py-2.5 pr-3 font-semibold text-[var(--echo-text)]">{inc.title}</td>
                          <td className="py-2.5 px-2 text-[var(--echo-muted)] whitespace-nowrap">{inc.serviceName}</td>
                          <td className="py-2.5 px-2 whitespace-nowrap">
                            <SeverityText severity={inc.severity} />
                          </td>
                          <td className="py-2.5 pl-2 text-right capitalize font-medium whitespace-nowrap">{inc.status}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <Link to="/predictions">
                  <EchoButton size="sm" variant="secondary">Run Predictor</EchoButton>
                </Link>
                <Link to="/digital-twin">
                  <EchoButton size="sm" variant="mint">Open Digital Twin</EchoButton>
                </Link>
                <Link to="/rca">
                  <EchoButton size="sm">Investigate w/ AI</EchoButton>
                </Link>
              </div>
            </EchoWindow>

            <EchoWindow title="Recent Activity" icon={<History className="w-4 h-4" />} tint="sky" className="lg:col-span-5">
              <div className="space-y-2.5 max-h-[260px] overflow-y-auto pr-1">
                {(data?.recentActivity || []).map((entry) => (
                  <div key={entry.id} className="echo-window-sm bg-[var(--echo-card)] px-3 py-2">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-bold text-[var(--echo-text)]">{entry.action}</span>
                      <span className="text-[var(--echo-muted)] tabular-nums">
                        {new Date(entry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--echo-muted)] mt-0.5 line-clamp-2">{entry.detail}</p>
                  </div>
                ))}
              </div>
            </EchoWindow>
          </div>
        </div>
      )}
    </AppShell>
  );
}
