import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { FolderKanban, Github, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { AppShell } from '../layouts/AppShell';
import { EchoWindow } from '../components/EchoWindow';
import { EchoButton, EchoModal, EmptyState, SegmentedMeter } from '../components/EchoUI';
import { useProjects } from '../contexts/ProjectContext';
import { api, extractErrorMessage } from '../services/api';
import type { Project } from '../types/echo';

export function ProjectsPage() {
  const { projects, activeProjectId, setActiveProjectId, refreshProjects } = useProjects();
  const [query, setQuery] = useState('');
  const [envFilter, setEnvFilter] = useState('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Project | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [environment, setEnvironment] = useState<'production' | 'staging' | 'sandbox'>('staging');
  const [repoFullName, setRepoFullName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const filtered = projects.filter((p) => {
    const matchQ = !query || p.name.toLowerCase().includes(query.toLowerCase()) || p.description.toLowerCase().includes(query.toLowerCase());
    const matchEnv = envFilter === 'all' || p.environment === envFilter;
    return matchQ && matchEnv;
  });

  const openCreate = () => {
    setEditing(null);
    setName('');
    setDescription('');
    setEnvironment('staging');
    setRepoFullName('');
    setError('');
    setModalOpen(true);
  };

  const openEdit = (p: Project) => {
    setEditing(p);
    setName(p.name);
    setDescription(p.description);
    setEnvironment(p.environment);
    setRepoFullName(p.repoFullName || '');
    setError('');
    setModalOpen(true);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (editing) {
        await api.patch(`/projects/${editing.id}`, { name, description, environment });
      } else {
        const res = await api.post<{ project: Project }>('/projects', { name, description, environment, repoFullName });
        setActiveProjectId(res.data.project.id);
      }
      await refreshProjects();
      setModalOpen(false);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const toggleMonitoring = async (p: Project) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api.patch(`/projects/${p.id}`, { monitoringEnabled: !p.monitoringEnabled });
      await refreshProjects();
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to toggle monitoring state.'));
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || busy) return;
    setBusy(true);
    setError('');
    try {
      await api.delete(`/projects/${deleteTarget.id}`);
      await refreshProjects();
      setDeleteTarget(null);
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to delete project.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell
      title="Projects"
      subtitle="Create, configure, monitor, and manage isolated application clusters"
      actions={
        <EchoButton onClick={openCreate}>
          <Plus className="w-4 h-4" /> New Project
        </EchoButton>
      }
    >
      {error && !modalOpen && (
        <div className="echo-window-sm bg-[var(--tint-blush)] px-4 py-2.5 text-xs font-semibold text-[#dc5a72]">
          {error}
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--echo-muted)]" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search projects..."
            className="echo-input w-full pl-9 pr-3 py-2 text-sm"
          />
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {(['all', 'production', 'staging', 'sandbox'] as const).map((env) => (
            <button
              key={env}
              type="button"
              onClick={() => setEnvFilter(env)}
              className={`echo-btn px-3 py-1.5 text-xs font-bold capitalize cursor-pointer ${
                envFilter === env ? 'bg-[var(--echo-accent)] text-[var(--echo-accent-text)]' : 'bg-[var(--echo-card)]'
              }`}
            >
              {env}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="No projects matched"
          description="Try clearing your search filter or create your first monitored Project Echo cluster."
          action={<EchoButton onClick={openCreate}>Create Project</EchoButton>}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filtered.map((p) => {
            const isSelected = p.id === activeProjectId;
            return (
              <EchoWindow
                key={p.id}
                title={p.name}
                subtitle={p.environment}
                icon={<FolderKanban className="w-4 h-4" />}
                tint={isSelected ? 'lavender' : 'default'}
              >
                <p className="text-xs text-[var(--echo-muted)] leading-relaxed min-h-[38px]">{p.description}</p>
                <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] bg-[var(--echo-card)] border border-[var(--echo-border-soft)] rounded-xl px-2.5 py-1.5">
                  <span className="inline-flex items-center gap-1.5 min-w-0 font-semibold text-[var(--echo-text)]">
                    <Github className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate font-mono">{p.repoFullName || 'No repo connected'}</span>
                  </span>
                  <Link
                    to="/github"
                    onClick={() => setActiveProjectId(p.id)}
                    className="font-bold text-[var(--echo-accent)] hover:underline shrink-0"
                  >
                    {p.repoFullName ? 'Manage' : 'Connect'}
                  </Link>
                </div>
                <div className="my-4">
                  <SegmentedMeter
                    label="Health Score"
                    valuePct={p.healthScore}
                    tone={p.healthScore >= 90 ? 'mint' : p.healthScore >= 75 ? 'warning' : 'critical'}
                  />
                </div>
                <div className="grid grid-cols-3 gap-2 text-center text-[11px] mb-4">
                  <div className="echo-window-sm bg-[var(--echo-card)] py-2">
                    <div className="font-display font-bold text-base tabular-nums">{p.serviceCount ?? 0}</div>
                    <div className="text-[var(--echo-muted)]">Services</div>
                  </div>
                  <div className="echo-window-sm bg-[var(--echo-card)] py-2">
                    <div className="font-display font-bold text-base tabular-nums">{p.activeIncidents ?? 0}</div>
                    <div className="text-[var(--echo-muted)]">Active</div>
                  </div>
                  <div className="echo-window-sm bg-[var(--echo-card)] py-2">
                    <div className="font-display font-bold text-base tabular-nums">{p.availabilityPct}%</div>
                    <div className="text-[var(--echo-muted)]">Uptime</div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--echo-border-soft)]">
                  <button
                    type="button"
                    onClick={() => toggleMonitoring(p)}
                    className="text-xs font-semibold text-[var(--echo-text)] hover:underline cursor-pointer"
                  >
                    Monitoring: {p.monitoringEnabled ? 'On' : 'Paused'}
                  </button>
                  <div className="flex items-center gap-1.5">
                    <EchoButton
                      size="sm"
                      variant={isSelected ? 'mint' : 'secondary'}
                      onClick={() => setActiveProjectId(p.id)}
                    >
                      {isSelected ? 'Active' : 'Select'}
                    </EchoButton>
                    <button
                      type="button"
                      onClick={() => openEdit(p)}
                      aria-label={`Edit ${p.name}`}
                      className="p-1.5 rounded-lg border-2 border-[var(--echo-border)] bg-[var(--echo-card)] cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(p)}
                      aria-label={`Delete ${p.name}`}
                      className="p-1.5 rounded-lg border-2 border-[var(--echo-border)] bg-[var(--tint-blush)] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </EchoWindow>
            );
          })}
        </div>
      )}

      <EchoModal open={modalOpen} title={editing ? 'Edit Project' : 'Create Project'} onClose={() => setModalOpen(false)}>
        <form onSubmit={handleSave} className="space-y-3.5">
          {error && <div className="text-xs font-semibold text-[#dc5a72]">{error}</div>}
          <label className="block text-xs font-semibold space-y-1">
            <span>Project name</span>
            <input type="text" required value={name} onChange={(e) => setName(e.target.value)} className="echo-input w-full px-3 py-2 text-sm" />
          </label>
          <label className="block text-xs font-semibold space-y-1">
            <span>Description</span>
            <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} className="echo-input w-full px-3 py-2 text-sm" />
          </label>
          <label className="block text-xs font-semibold space-y-1">
            <span>Environment</span>
            <select value={environment} onChange={(e) => setEnvironment(e.target.value as 'production' | 'staging' | 'sandbox')} className="echo-input w-full px-3 py-2 text-sm">
              <option value="production">Production</option>
              <option value="staging">Staging</option>
              <option value="sandbox">Sandbox</option>
            </select>
          </label>
          {!editing && (
            <label className="block text-xs font-semibold space-y-1">
              <span>Repository (optional)</span>
              <input type="text" value={repoFullName} onChange={(e) => setRepoFullName(e.target.value)} placeholder="org/repo-name" className="echo-input w-full px-3 py-2 text-sm" />
            </label>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <EchoButton type="button" variant="ghost" onClick={() => setModalOpen(false)}>Cancel</EchoButton>
            <EchoButton type="submit" disabled={busy}>{busy ? 'Saving...' : editing ? 'Save Changes' : 'Create'}</EchoButton>
          </div>
        </form>
      </EchoModal>

      <EchoModal open={Boolean(deleteTarget)} title="Delete Project" onClose={() => setDeleteTarget(null)}>
        <p className="text-sm text-[var(--echo-text)]">
          Remove <strong>{deleteTarget?.name}</strong> and its associated virtual services and telemetry window?
        </p>
        <div className="flex justify-end gap-2 mt-5">
          <EchoButton variant="ghost" onClick={() => setDeleteTarget(null)}>Cancel</EchoButton>
          <EchoButton variant="danger" onClick={confirmDelete} disabled={busy}>
            {busy ? 'Deleting...' : 'Confirm Delete'}
          </EchoButton>
        </div>
      </EchoModal>
    </AppShell>
  );
}
