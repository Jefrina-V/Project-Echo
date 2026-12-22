import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BarChart3 } from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AppShell } from '../layouts/AppShell';
import { EchoWindow } from '../components/EchoWindow';
import { EmptyState, PastelKpiTile } from '../components/EchoUI';
import { useProjects } from '../contexts/ProjectContext';
import { api, extractErrorMessage } from '../services/api';

interface AnalyticsData {
  summary: {
    totalIncidents: number;
    resolvedIncidents: number;
    activeIncidents: number;
    mttrMinutes: number;
    successfulFixes: number;
    rejectedFixes: number;
    testSuccessRatePct: number;
    totalTestsRun: number;
  };
  severityCounts: Array<{ severity: string; count: number }>;
  byService: Array<{ service: string; count: number }>;
  trend: Array<{ label: string; detected: number; resolved: number; mttr: number }>;
}

export function AnalyticsPage() {
  const { projects, activeProject, activeProjectId } = useProjects();
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [projectId, setProjectId] = useState(() => activeProjectId || 'all');
  const [error, setError] = useState('');

  useEffect(() => {
    if (activeProjectId) setProjectId(activeProjectId);
  }, [activeProjectId]);

  useEffect(() => {
    let cancelled = false;
    setError('');
    api
      .get<AnalyticsData>('/analytics', { params: { projectId } })
      .then((res) => {
        if (!cancelled) setData(res.data);
      })
      .catch((err) => {
        if (!cancelled) {
          setData(null);
          setError(extractErrorMessage(err, 'Unable to load analytics.'));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const s = data?.summary;

  return (
    <AppShell
      title="Incident Analytics"
      subtitle="MTTR, severity distribution, service hotspots, fix acceptance, and test reliability"
      actions={
        <select
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
          className="echo-input px-3 py-1.5 text-xs font-semibold"
          aria-label="Filter analytics by project"
        >
          <option value="all">All Projects</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      }
    >
      {error && (
        <div className="echo-window-sm bg-[var(--tint-blush)] px-4 py-2.5 text-xs font-semibold text-[#dc5a72]">
          {error}
        </div>
      )}

      <EchoWindow title="Recovery Summary" icon={<BarChart3 className="w-4 h-4" />} tint="butter">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <PastelKpiTile label="Total Incidents" value={s?.totalIncidents ?? 0} subtext={`${s?.activeIncidents ?? 0} active`} tone="blush" />
          <PastelKpiTile label="Resolved" value={s?.resolvedIncidents ?? 0} subtext={`MTTR ${s?.mttrMinutes ?? 0}m`} tone="mint" />
          <PastelKpiTile label="Fixes Accepted" value={s?.successfulFixes ?? 0} subtext={`${s?.rejectedFixes ?? 0} rejected`} tone="sky" />
          <PastelKpiTile label="Test Success" value={`${s?.testSuccessRatePct ?? 100}%`} subtext={`${s?.totalTestsRun ?? 0} runs`} tone="lavender" />
        </div>
      </EchoWindow>

      {data && (s?.totalIncidents ?? 0) === 0 && projectId !== 'all' && (
        <EmptyState
          title={`No analytics recorded for ${projects.find((p) => p.id === projectId)?.name || activeProject?.name || 'this project'} yet`}
          description={
            activeProject?.repoFullName
              ? `Scan ${activeProject.repoFullName} on Incidents or Root-Cause AI to start tracking repo-specific reliability metrics.`
              : 'Connect a GitHub repository on GitHub Repos or log an incident to start tracking metrics.'
          }
          action={
            <Link
              to={activeProject?.repoFullName ? '/incidents' : '/github'}
              className="text-xs font-bold text-[var(--echo-accent)] underline"
            >
              {activeProject?.repoFullName ? `Go to Incidents to Scan ${activeProject.repoFullName} →` : 'Connect a GitHub Repo →'}
            </Link>
          }
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <EchoWindow title="Incident Trends (7 Days)" subtitle="detected vs resolved" className="lg:col-span-7">
          <div className="h-[260px]">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data?.trend || []} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--echo-border-soft)" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--echo-muted)' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: 'var(--echo-muted)' }} />
                <Tooltip contentStyle={{ backgroundColor: 'var(--echo-card)', border: '2px solid var(--echo-border)', borderRadius: '12px', fontSize: '12px' }} />
                <Area type="monotone" dataKey="detected" name="Detected" stroke="#fb7185" fill="#fb7185" fillOpacity={0.22} strokeWidth={2.5} />
                <Area type="monotone" dataKey="resolved" name="Resolved" stroke="#239b78" fill="#6ee7b7" fillOpacity={0.24} strokeWidth={2.5} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </EchoWindow>

        <EchoWindow title="Severity Distribution" tint="sky" className="lg:col-span-5">
          <div className="h-[260px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data?.severityCounts || []} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--echo-border-soft)" />
                <XAxis dataKey="severity" tick={{ fontSize: 11, fill: 'var(--echo-muted)' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: 'var(--echo-muted)' }} />
                <Tooltip contentStyle={{ backgroundColor: 'var(--echo-card)', border: '2px solid var(--echo-border)', borderRadius: '12px', fontSize: '12px' }} />
                <Bar dataKey="count" name="Incidents" fill="#a78bfa" radius={[8, 8, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </EchoWindow>
      </div>

      <EchoWindow title="Service-Wise Incident Counts" tint="mint">
        <div className="h-[220px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data?.byService || []} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--echo-border-soft)" />
              <XAxis dataKey="service" tick={{ fontSize: 11, fill: 'var(--echo-muted)' }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: 'var(--echo-muted)' }} />
              <Tooltip contentStyle={{ backgroundColor: 'var(--echo-card)', border: '2px solid var(--echo-border)', borderRadius: '12px', fontSize: '12px' }} />
              <Bar dataKey="count" name="Incidents" fill="#60a5fa" radius={[8, 8, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </EchoWindow>
    </AppShell>
  );
}
