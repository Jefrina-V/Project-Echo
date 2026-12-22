import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Github, History, Plus, Search, SearchCode, ShieldAlert } from 'lucide-react';
import { AppShell } from '../layouts/AppShell';
import { EchoWindow } from '../components/EchoWindow';
import { EchoButton, EchoModal, EmptyState, SeverityText } from '../components/EchoUI';
import { useProjects } from '../contexts/ProjectContext';
import { api, extractErrorMessage } from '../services/api';
import type { Incident } from '../types/echo';

export function IncidentsPage() {
  const { projects, activeProjectId, activeProject } = useProjects();
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [selected, setSelected] = useState<Incident | null>(null);
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<'project' | 'all'>('project');
  const [statusFilter, setStatusFilter] = useState('all');
  const [severityFilter, setSeverityFilter] = useState('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [scanningRepo, setScanningRepo] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [severity, setSeverity] = useState<Incident['severity']>('high');
  const [assignee, setAssignee] = useState('Alex Rivera');

  const connectedRepo = activeProject?.repoFullName;
  const projectNameById = (pid: string) => projects.find((p) => p.id === pid)?.name || pid;

  const load = useCallback(async () => {
    try {
      const targetProjectId = scope === 'all' ? 'all' : activeProjectId || 'all';
      const res = await api.get<{ incidents: Incident[] }>('/incidents', {
        params: {
          projectId: targetProjectId,
          status: statusFilter,
          severity: severityFilter,
          q: query,
        },
      });
      setIncidents(res.data.incidents);
      setSelected((cur) => {
        if (!cur) return res.data.incidents[0] || null;
        return res.data.incidents.find((i) => i.id === cur.id) || res.data.incidents[0] || null;
      });
    } catch (err) {
      setError(extractErrorMessage(err, 'Unable to load incidents.'));
    }
  }, [activeProjectId, scope, query, statusFilter, severityFilter]);

  useEffect(() => {
    setScope('project');
    setSelected(null);
    setNotice('');
  }, [activeProjectId]);

  useEffect(() => {
    setError('');
    void load();
  }, [load]);

  const handleScanRepo = async () => {
    if (!activeProjectId || !connectedRepo || scanningRepo) return;
    setScanningRepo(true);
    setError('');
    setNotice('');
    try {
      const res = await api.post<{
        incident: Incident;
        repoSummary: { repoFullName: string; branch: string; filesRead: string[]; commitsRead: number };
      }>('/github/analyze-repo', { projectId: activeProjectId });
      setScope('project');
      setStatusFilter('all');
      setSeverityFilter('all');
      setQuery('');
      setIncidents((prev) => [res.data.incident, ...prev]);
      setSelected(res.data.incident);
      setNotice(
        `Scanned ${res.data.repoSummary.repoFullName} (${res.data.repoSummary.branch}): created incident from ${res.data.repoSummary.filesRead.length} file(s) and ${res.data.repoSummary.commitsRead} commit(s).`
      );
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to scan connected repository.'));
    } finally {
      setScanningRepo(false);
    }
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !title.trim()) return;
    setBusy(true);
    setError('');
    try {
      await api.post('/incidents', {
        projectId: activeProjectId,
        title: title.trim(),
        summary: summary.trim(),
        severity,
        assignee,
      });
      setTitle('');
      setSummary('');
      setCreateOpen(false);
      await load();
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to create incident.'));
    } finally {
      setBusy(false);
    }
  };

  const updateIncident = async (id: string, patch: { status?: Incident['status']; assignee?: string }) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api.patch(`/incidents/${id}`, patch);
      await load();
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to update incident.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell
      title="Incident Management"
      subtitle="Track, assign, triage, and resolve detected software incidents"
      actions={
        <EchoButton onClick={() => setCreateOpen(true)}>
          <Plus className="w-4 h-4" /> Log Incident
        </EchoButton>
      }
    >
      {connectedRepo ? (
        <div className="echo-window-sm bg-[var(--tint-sky)] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--echo-text)]">
            <Github className="w-4 h-4 shrink-0" />
            <span>
              Connected repo: <strong className="font-mono">{connectedRepo}</strong>{' '}
              <span className="text-[var(--echo-muted)]">({activeProject?.repoBranch || 'main'})</span>
            </span>
          </div>
          <EchoButton size="sm" variant="secondary" onClick={handleScanRepo} disabled={scanningRepo || busy}>
            <SearchCode className="w-3.5 h-3.5" />
            {scanningRepo ? 'Scanning Repo...' : 'Scan Connected Repo'}
          </EchoButton>
        </div>
      ) : (
        <div className="echo-window-sm bg-[var(--tint-butter)] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-[var(--echo-text)]">
            No GitHub repository is linked to <strong>{activeProject?.name || 'this project'}</strong> yet.
          </span>
          <Link to="/github" className="font-bold text-[var(--echo-accent)] underline shrink-0">
            Connect a GitHub Repo →
          </Link>
        </div>
      )}
      {notice && (
        <div className="echo-window-sm bg-[var(--tint-mint)] px-4 py-2.5 text-xs font-semibold text-[var(--echo-text)]">
          {notice}
        </div>
      )}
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
            placeholder="Search incidents..."
            className="echo-input w-full pl-9 pr-3 py-2 text-sm"
          />
        </div>
        <select value={scope} onChange={(e) => setScope(e.target.value as 'project' | 'all')} className="echo-input px-3 py-2 text-xs font-semibold">
          <option value="project">{activeProject?.name || 'Active Project'}</option>
          <option value="all">All Projects</option>
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="echo-input px-3 py-2 text-xs font-semibold">
          <option value="all">All Statuses</option>
          <option value="active">Active</option>
          <option value="investigating">Investigating</option>
          <option value="resolved">Resolved</option>
          <option value="rejected">Rejected</option>
        </select>
        <select value={severityFilter} onChange={(e) => setSeverityFilter(e.target.value)} className="echo-input px-3 py-2 text-xs font-semibold">
          <option value="all">All Severities</option>
          <option value="critical">Critical</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <EchoWindow title={`Incidents (${incidents.length})`} icon={<ShieldAlert className="w-4 h-4" />} className="lg:col-span-7">
          {incidents.length === 0 ? (
            <EmptyState
              title={`No incidents for ${scope === 'all' ? 'any project' : activeProject?.name || 'this project'} yet`}
              description={
                connectedRepo && scope !== 'all'
                  ? `Click "Scan Connected Repo" above to analyze ${connectedRepo} and create a repo-grounded incident, or log one manually.`
                  : 'Adjust filters, scan your connected GitHub repository, or create a new incident record.'
              }
              action={
                connectedRepo && scope !== 'all' ? (
                  <EchoButton size="sm" onClick={handleScanRepo} disabled={scanningRepo}>
                    <SearchCode className="w-3.5 h-3.5" />
                    {scanningRepo ? 'Scanning...' : `Scan ${connectedRepo}`}
                  </EchoButton>
                ) : undefined
              }
            />
          ) : (
            <div className="space-y-2.5">
              {incidents.map((inc) => (
                <button
                  key={inc.id}
                  type="button"
                  onClick={() => setSelected(inc)}
                  className={`w-full text-left echo-window-sm p-3.5 cursor-pointer transition-colors ${
                    selected?.id === inc.id ? 'bg-[var(--tint-lavender)]' : 'bg-[var(--echo-card)] hover:bg-[var(--echo-elevated)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-display font-bold text-sm text-[var(--echo-text)] truncate">{inc.title}</div>
                      <div className="text-[11px] text-[var(--echo-muted)] mt-0.5">
                        {scope === 'all' ? `${projectNameById(inc.projectId)} · ` : ''}
                        {inc.serviceName} · Owner: {inc.assignee} · {inc.errorCount} errors
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <SeverityText severity={inc.severity} />
                      <div className="text-[11px] capitalize text-[var(--echo-muted)] mt-0.5">{inc.status}</div>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </EchoWindow>

        <EchoWindow title="Incident Details & Timeline" tint="butter" className="lg:col-span-5">
          {!selected ? (
            <EmptyState title="Select an incident" description="Pick an incident from the list to inspect its history." />
          ) : (
            <div className="space-y-4">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <SeverityText severity={selected.severity} />
                  <span className="text-[11px] font-mono text-[var(--echo-muted)]">{selected.id}</span>
                </div>
                <h3 className="font-display font-bold text-base mt-1">{selected.title}</h3>
                <p className="text-xs text-[var(--echo-muted)] mt-1 leading-relaxed">{selected.summary}</p>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="text-[11px] font-semibold space-y-1">
                  <span>Status</span>
                  <select
                    value={selected.status}
                    disabled={busy}
                    onChange={(e) => updateIncident(selected.id, { status: e.target.value as Incident['status'] })}
                    className="echo-input w-full px-2.5 py-1.5 text-xs disabled:opacity-50"
                  >
                    <option value="active">Active</option>
                    <option value="investigating">Investigating</option>
                    <option value="resolved">Resolved</option>
                    <option value="rejected">Rejected</option>
                  </select>
                </label>
                <label className="text-[11px] font-semibold space-y-1">
                  <span>Assignee</span>
                  <select
                    value={selected.assignee}
                    disabled={busy}
                    onChange={(e) => updateIncident(selected.id, { assignee: e.target.value })}
                    className="echo-input w-full px-2.5 py-1.5 text-xs disabled:opacity-50"
                  >
                    {[...new Set(['Alex Rivera', 'Maya Patel', 'Samir Rao', selected.assignee].filter(Boolean))].map((owner) => (
                      <option key={owner} value={owner}>{owner}</option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap gap-2">
                <Link to={`/time-machine?incidentId=${selected.id}`}>
                  <EchoButton size="sm" variant="secondary">
                    <History className="w-3.5 h-3.5" /> Time Machine
                  </EchoButton>
                </Link>
                <Link to="/rca">
                  <EchoButton size="sm">Run AI RCA</EchoButton>
                </Link>
                <Link to="/code-fix">
                  <EchoButton size="sm" variant="ghost">Generate Fix</EchoButton>
                </Link>
                {selected.status === 'resolved' && (
                  <Link to="/test-creator">
                    <EchoButton size="sm" variant="mint">Create Regression Test</EchoButton>
                  </Link>
                )}
              </div>

              <div className="pt-3 border-t border-[var(--echo-border-soft)]">
                <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--echo-muted)] mb-2">
                  Activity Timeline
                </h4>
                <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
                  {selected.timeline.map((item) => (
                    <div key={item.id} className="echo-window-sm bg-[var(--echo-card)] px-3 py-2 text-xs">
                      <div className="flex justify-between gap-2 font-bold">
                        <span>{item.action}</span>
                        <span className="text-[10px] text-[var(--echo-muted)] font-normal tabular-nums">
                          {new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--echo-muted)] mt-0.5">{item.detail} ({item.actor})</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </EchoWindow>
      </div>

      <EchoModal open={createOpen} title="Log New Incident" onClose={() => setCreateOpen(false)}>
        <form onSubmit={handleCreate} className="space-y-3.5">
          <label className="block text-xs font-semibold space-y-1">
            <span>Title</span>
            <input required value={title} onChange={(e) => setTitle(e.target.value)} className="echo-input w-full px-3 py-2 text-sm" placeholder="Redis timeout spike on cart writes" />
          </label>
          <label className="block text-xs font-semibold space-y-1">
            <span>Summary</span>
            <textarea rows={3} value={summary} onChange={(e) => setSummary(e.target.value)} className="echo-input w-full px-3 py-2 text-sm" />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold space-y-1">
              <span>Severity</span>
              <select value={severity} onChange={(e) => setSeverity(e.target.value as Incident['severity'])} className="echo-input w-full px-3 py-2 text-sm">
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="critical">Critical</option>
              </select>
            </label>
            <label className="block text-xs font-semibold space-y-1">
              <span>Assignee</span>
              <select value={assignee} onChange={(e) => setAssignee(e.target.value)} className="echo-input w-full px-3 py-2 text-sm">
                <option value="Alex Rivera">Alex Rivera</option>
                <option value="Maya Patel">Maya Patel</option>
                <option value="Samir Rao">Samir Rao</option>
              </select>
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <EchoButton type="button" variant="ghost" onClick={() => setCreateOpen(false)}>Cancel</EchoButton>
            <EchoButton type="submit" disabled={busy}>{busy ? 'Creating...' : 'Create Incident'}</EchoButton>
          </div>
        </form>
      </EchoModal>
    </AppShell>
  );
}
