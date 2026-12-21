import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Search, ShieldAlert } from 'lucide-react';
import { AppShell } from '../layouts/AppShell';
import { EchoWindow } from '../components/EchoWindow';
import { EchoButton, EchoModal, EmptyState, SeverityText } from '../components/EchoUI';
import { useProjects } from '../contexts/ProjectContext';
import { api } from '../services/api';
import type { Incident } from '../types/echo';

export function IncidentsPage() {
  const { activeProjectId } = useProjects();
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [selected, setSelected] = useState<Incident | null>(null);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [severityFilter, setSeverityFilter] = useState('all');
  const [createOpen, setCreateOpen] = useState(false);

  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [severity, setSeverity] = useState<Incident['severity']>('high');
  const [assignee, setAssignee] = useState('Alex Rivera');

  const load = useCallback(async () => {
    const res = await api.get<{ incidents: Incident[] }>('/incidents', {
      params: {
        projectId: 'all',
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
  }, [query, statusFilter, severityFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    await api.post('/incidents', {
      projectId: activeProjectId,
      title,
      summary,
      severity,
      assignee,
    });
    setTitle('');
    setSummary('');
    setCreateOpen(false);
    await load();
  };

  const updateIncident = async (id: string, patch: { status?: Incident['status']; assignee?: string }) => {
    await api.patch(`/incidents/${id}`, patch);
    await load();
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
            <EmptyState title="No incidents found" description="Adjust filters or create a new incident record." />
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
                    onChange={(e) => updateIncident(selected.id, { status: e.target.value as Incident['status'] })}
                    className="echo-input w-full px-2.5 py-1.5 text-xs"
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
                    onChange={(e) => updateIncident(selected.id, { assignee: e.target.value })}
                    className="echo-input w-full px-2.5 py-1.5 text-xs"
                  >
                    <option value="Alex Rivera">Alex Rivera</option>
                    <option value="Maya Patel">Maya Patel</option>
                    <option value="Samir Rao">Samir Rao</option>
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap gap-2">
                <Link to="/rca">
                  <EchoButton size="sm">Run AI RCA</EchoButton>
                </Link>
                <Link to="/code-fix">
                  <EchoButton size="sm" variant="secondary">Generate Fix</EchoButton>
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
            <EchoButton type="submit">Create Incident</EchoButton>
          </div>
        </form>
      </EchoModal>
    </AppShell>
  );
}
