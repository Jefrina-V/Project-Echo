import { useCallback, useEffect, useState } from 'react';
import { Plus, ScrollText, Search } from 'lucide-react';
import { AppShell } from '../layouts/AppShell';
import { EchoWindow } from '../components/EchoWindow';
import { EchoButton, EmptyState } from '../components/EchoUI';
import { useProjects } from '../contexts/ProjectContext';
import { api, extractErrorMessage } from '../services/api';
import type { LogEntry, ServiceNode } from '../types/echo';

interface ErrorGroup {
  fingerprint: string;
  level: string;
  serviceName: string;
  sampleMessage: string;
  count: number;
  lastSeen: string;
}

export function LogsPage() {
  const { activeProject, activeProjectId } = useProjects();
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [groups, setGroups] = useState<ErrorGroup[]>([]);
  const [services, setServices] = useState<ServiceNode[]>([]);
  const [scope, setScope] = useState<'project' | 'all'>('project');
  const [level, setLevel] = useState('ALL');
  const [serviceId, setServiceId] = useState('all');
  const [query, setQuery] = useState('');
  const [viewMode, setViewMode] = useState<'stream' | 'grouped'>('stream');
  const [selected, setSelected] = useState<LogEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const targetProjectId = scope === 'all' ? 'all' : activeProjectId || 'all';
      const res = await api.get<{ logs: LogEntry[]; groups: ErrorGroup[]; services: ServiceNode[] }>('/logs', {
        params: { projectId: targetProjectId, level, serviceId, q: query },
      });
      setLogs(res.data.logs);
      setGroups(res.data.groups);
      setServices(res.data.services);
      setSelected((cur) =>
        cur && res.data.logs.some((l) => l.id === cur.id) ? cur : res.data.logs[0] || null
      );
    } catch (err) {
      setError(extractErrorMessage(err, 'Unable to load logs.'));
    }
  }, [activeProjectId, scope, level, serviceId, query]);

  useEffect(() => {
    setScope('project');
    setServiceId('all');
    setSelected(null);
  }, [activeProjectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const emitSampleLog = async (lvl: 'WARN' | 'ERROR') => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api.post('/logs/sample', {
        projectId: activeProjectId,
        level: lvl,
        message:
          lvl === 'ERROR'
            ? 'Sample runtime exception: upstream connection reset by peer'
            : 'Sample warning: request queue depth crossed 75% soft cap',
      });
      await load();
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to emit sample log.'));
    } finally {
      setBusy(false);
    }
  };

  const levelColor = (lvl: string) =>
    lvl === 'FATAL' || lvl === 'ERROR'
      ? 'text-[#dc5a72] dark:text-[#fb7185]'
      : lvl === 'WARN'
      ? 'text-[#d97706] dark:text-[#fbbf77]'
      : 'text-[#239b78] dark:text-[#6ee7b7]';

  return (
    <AppShell
      title="Log Explorer"
      subtitle="Structured log search, severity filters, error grouping, and stack trace inspection"
      actions={
        <div className="flex items-center gap-2">
          <EchoButton size="sm" variant="secondary" disabled={busy} onClick={() => emitSampleLog('WARN')}>
            <Plus className="w-3.5 h-3.5" /> Sample WARN
          </EchoButton>
          <EchoButton size="sm" variant="danger" disabled={busy} onClick={() => emitSampleLog('ERROR')}>
            <Plus className="w-3.5 h-3.5" /> Sample ERROR
          </EchoButton>
        </div>
      }
    >
      {error && (
        <div className="echo-window-sm bg-[var(--tint-blush)] px-4 py-2.5 text-xs font-semibold text-[#dc5a72]">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--echo-muted)]" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search message, trace ID, stack..."
            className="echo-input w-full pl-9 pr-3 py-2 text-sm"
          />
        </div>
        <select value={scope} onChange={(e) => { setScope(e.target.value as 'project' | 'all'); setServiceId('all'); }} className="echo-input px-3 py-2 text-xs font-semibold">
          <option value="project">{activeProject?.name || 'Active Project'}</option>
          <option value="all">All Projects</option>
        </select>
        <select value={level} onChange={(e) => setLevel(e.target.value)} className="echo-input px-3 py-2 text-xs font-semibold">
          <option value="ALL">All Levels</option>
          <option value="INFO">INFO</option>
          <option value="WARN">WARN</option>
          <option value="ERROR">ERROR</option>
          <option value="FATAL">FATAL</option>
        </select>
        <select value={serviceId} onChange={(e) => setServiceId(e.target.value)} className="echo-input px-3 py-2 text-xs font-semibold">
          <option value="all">All Services</option>
          {services.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>
        <div className="flex items-center gap-1.5 ml-auto">
          <EchoButton size="sm" variant={viewMode === 'stream' ? 'primary' : 'ghost'} onClick={() => setViewMode('stream')}>
            Stream
          </EchoButton>
          <EchoButton size="sm" variant={viewMode === 'grouped' ? 'primary' : 'ghost'} onClick={() => setViewMode('grouped')}>
            Grouped
          </EchoButton>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <EchoWindow
          title={viewMode === 'stream' ? `Structured Logs (${logs.length})` : `Grouped Fingerprints (${groups.length})`}
          icon={<ScrollText className="w-4 h-4" />}
          className="lg:col-span-7"
        >
          {viewMode === 'stream' ? (
            logs.length === 0 ? (
              <EmptyState
                title={`No logs for ${scope === 'all' ? 'any project' : activeProject?.name || 'this project'} yet`}
                description={
                  activeProject?.repoFullName && scope !== 'all'
                    ? `Scan ${activeProject.repoFullName} from Incidents or Root-Cause AI to record real repo scan logs, or emit a sample log above.`
                    : 'Broaden your filters or emit a sample log above.'
                }
              />
            ) : (
              <div className="space-y-2 max-h-[460px] overflow-y-auto pr-1">
                {logs.map((log) => (
                  <button
                    key={log.id}
                    type="button"
                    onClick={() => setSelected(log)}
                    className={`w-full text-left echo-window-sm p-3 font-mono text-[11px] cursor-pointer ${
                      selected?.id === log.id ? 'bg-[var(--tint-sky)]' : 'bg-[var(--echo-card)] hover:bg-[var(--echo-elevated)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className={`font-bold ${levelColor(log.level)}`}>[{log.level}]</span>
                      <span className="text-[var(--echo-muted)]">{log.serviceName} · {log.traceId}</span>
                      <span className="text-[var(--echo-muted)] tabular-nums">
                        {new Date(log.timestamp).toLocaleTimeString()}
                      </span>
                    </div>
                    <div className="text-[var(--echo-text)] break-words">{log.message}</div>
                  </button>
                ))}
              </div>
            )
          ) : (
            groups.length === 0 ? (
              <EmptyState title="No grouped fingerprints" description="Adjust filters or emit sample logs." />
            ) : (
            <div className="space-y-2.5">
              {groups.map((g) => (
                <div key={g.fingerprint} className="echo-window-sm bg-[var(--echo-card)] p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold">{g.fingerprint}</span>
                    <span className="font-display font-bold text-sm tabular-nums">{g.count}x</span>
                  </div>
                  <div className="text-[11px] text-[var(--echo-muted)] mt-1">
                    {g.serviceName} · <span className={levelColor(g.level)}>{g.level}</span>
                  </div>
                  <p className="text-xs text-[var(--echo-text)] mt-1">{g.sampleMessage}</p>
                </div>
              ))}
            </div>
            )
          )}
        </EchoWindow>

        <EchoWindow title="Log Inspector & Stack Trace" tint="lavender" className="lg:col-span-5">
          {!selected ? (
            <EmptyState title="Pick a log entry" description="Select any log row to inspect trace metadata and stack frames." />
          ) : (
            <div className="space-y-3 text-xs">
              <div className="flex justify-between">
                <span className={`font-bold font-mono ${levelColor(selected.level)}`}>{selected.level}</span>
                <span className="font-mono text-[var(--echo-muted)]">{selected.traceId}</span>
              </div>
              <p className="font-semibold text-[var(--echo-text)] leading-relaxed">{selected.message}</p>
              <div className="echo-window-sm bg-[var(--echo-card)] p-3 space-y-1 text-[11px]">
                <div><strong>Service:</strong> {selected.serviceName}</div>
                <div><strong>Fingerprint:</strong> <span className="font-mono">{selected.fingerprint}</span></div>
                <div><strong>Timestamp:</strong> <span className="font-mono">{selected.timestamp}</span></div>
                <div><strong>Correlated Incident:</strong> {selected.incidentId || 'None'}</div>
                <div><strong>Source:</strong> {selected.source}</div>
              </div>
              {selected.stackTrace && (
                <div>
                  <div className="font-bold text-[11px] uppercase tracking-wider text-[var(--echo-muted)] mb-1">
                    Stack Trace
                  </div>
                  <pre className="echo-window-sm bg-[#15182a] text-[#f4f3ff] p-3 text-[11px] font-mono overflow-x-auto leading-relaxed">
                    {selected.stackTrace}
                  </pre>
                </div>
              )}
              {selected.metadata && (
                <div>
                  <div className="font-bold text-[11px] uppercase tracking-wider text-[var(--echo-muted)] mb-1">
                    Metadata
                  </div>
                  <pre className="echo-window-sm bg-[var(--echo-card)] p-3 text-[11px] font-mono overflow-x-auto">
                    {JSON.stringify(selected.metadata, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          )}
        </EchoWindow>
      </div>
    </AppShell>
  );
}
