import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Rocket, RotateCcw, XCircle } from 'lucide-react';
import { AppShell } from '../layouts/AppShell';
import { EchoWindow } from '../components/EchoWindow';
import { EchoButton, EmptyState } from '../components/EchoUI';
import { useProjects } from '../contexts/ProjectContext';
import { api, extractErrorMessage } from '../services/api';
import type { CodeFixSuggestion, DeploymentRecord } from '../types/echo';

export function DeploymentsPage() {
  const { activeProject, activeProjectId } = useProjects();
  const [scope, setScope] = useState<'project' | 'all'>('project');
  const [deployments, setDeployments] = useState<DeploymentRecord[]>([]);
  const [fixes, setFixes] = useState<CodeFixSuggestion[]>([]);
  const [selected, setSelected] = useState<DeploymentRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const targetProjectId = scope === 'all' ? 'all' : activeProjectId || 'all';
      const res = await api.get<{ deployments: DeploymentRecord[]; fixes: CodeFixSuggestion[] }>('/deployments', {
        params: { projectId: targetProjectId },
      });
      setDeployments(res.data.deployments);
      setFixes(res.data.fixes);
      setSelected((cur) => {
        if (!cur) return res.data.deployments[0] || null;
        return res.data.deployments.find((d) => d.id === cur.id) || res.data.deployments[0] || null;
      });
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }, [activeProjectId, scope]);

  useEffect(() => {
    setScope('project');
    setSelected(null);
  }, [activeProjectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (id: string, action: 'approve' | 'reject' | 'deploy' | 'rollback') => {
    setBusy(true);
    setError('');
    try {
      await api.post(`/deployments/${id}/action`, { action });
      await load();
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const linkedFix = selected ? fixes.find((f) => f.id === selected.fixId) : null;

  return (
    <AppShell
      title="Approval & Deployment"
      subtitle="Human-in-the-loop patch approval, pull request review, deployment gate, and rollback controls"
      actions={
        <select value={scope} onChange={(e) => setScope(e.target.value as 'project' | 'all')} className="echo-input px-3 py-1.5 text-xs font-semibold">
          <option value="project">{activeProject?.name || 'Active Project'}</option>
          <option value="all">All Projects</option>
        </select>
      }
    >
      {error && (
        <div className="echo-window-sm bg-[var(--tint-blush)] px-4 py-2.5 text-xs font-semibold text-[#dc5a72]">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <EchoWindow title={`Deployment Queue (${deployments.length})`} icon={<Rocket className="w-4 h-4" />} className="lg:col-span-5">
          {deployments.length === 0 ? (
            <EmptyState title="Queue empty" description="Queue a patch from the Code Fix Generator to review it here." />
          ) : (
            <div className="space-y-2.5">
              {deployments.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setSelected(d)}
                  className={`w-full text-left echo-window-sm p-3.5 cursor-pointer ${
                    selected?.id === d.id ? 'bg-[var(--tint-lavender)]' : 'bg-[var(--echo-card)] hover:bg-[var(--echo-elevated)]'
                  }`}
                >
                  <div className="font-display font-bold text-xs">{d.title}</div>
                  <div className="text-[11px] text-[var(--echo-muted)] mt-0.5">
                    {d.environment} · PR #{d.prNumber ?? '—'} · commit <span className="font-mono">{d.commitSha}</span>
                  </div>
                  <div className="flex items-center justify-between mt-1.5 text-[10px] font-bold uppercase">
                    <span className="capitalize">{d.status.replace('_', ' ')}</span>
                    <span className={d.testStatus === 'passed' ? 'text-[var(--echo-success)]' : 'text-[var(--echo-warning)]'}>
                      Tests: {d.testStatus}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </EchoWindow>

        <EchoWindow title="Review & Controls" tint="butter" className="lg:col-span-7">
          {!selected ? (
            <EmptyState title="Select a deployment" description="Inspect test results, diffs, and approval controls." />
          ) : (
            <div className="space-y-4">
              <div>
                <h3 className="font-display font-bold text-lg">{selected.title}</h3>
                <div className="text-xs text-[var(--echo-muted)] mt-1">
                  Requested by <strong>{selected.requestedBy}</strong> · Env: {selected.environment} · Status:{' '}
                  <strong className="capitalize">{selected.status.replace('_', ' ')}</strong>
                  {selected.approvedBy && ` · Reviewed by ${selected.approvedBy}`}
                </div>
                <p className="text-xs text-[var(--echo-text)] mt-2">{selected.notes}</p>
              </div>

              {linkedFix && (
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--echo-muted)] mb-1">
                    Patch Diff ({linkedFix.filePath})
                  </div>
                  <pre className="echo-window-sm bg-[#15182a] text-[#f4f3ff] p-3 text-[11px] font-mono overflow-x-auto max-h-[240px]">
                    {linkedFix.unifiedDiff.split('\n').map((line, i) => (
                      <div
                        key={i}
                        className={
                          line.startsWith('+') && !line.startsWith('+++')
                            ? 'text-[#6ee7b7]'
                            : line.startsWith('-') && !line.startsWith('---')
                            ? 'text-[#fb7185]'
                            : 'text-[#a6a9c3]'
                        }
                      >
                        {line}
                      </div>
                    ))}
                  </pre>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-[var(--echo-border-soft)]">
                {selected.status === 'pending_approval' && (
                  <>
                    <EchoButton variant="mint" disabled={busy} onClick={() => act(selected.id, 'approve')}>
                      <CheckCircle2 className="w-4 h-4" /> Approve Change
                    </EchoButton>
                    <EchoButton variant="danger" disabled={busy} onClick={() => act(selected.id, 'reject')}>
                      <XCircle className="w-4 h-4" /> Reject
                    </EchoButton>
                  </>
                )}
                {selected.status === 'approved' && (
                  <EchoButton variant="primary" disabled={busy} onClick={() => act(selected.id, 'deploy')}>
                    <Rocket className="w-4 h-4" /> Authorize Deployment
                  </EchoButton>
                )}
                {selected.status === 'deployed' && (
                  <EchoButton variant="danger" disabled={busy} onClick={() => act(selected.id, 'rollback')}>
                    <RotateCcw className="w-4 h-4" /> Rollback Release
                  </EchoButton>
                )}
                {(selected.status === 'rejected' || selected.status === 'rolled_back') && (
                  <span className="text-xs font-semibold text-[var(--echo-muted)]">
                    Workflow finalized ({selected.status.replace('_', ' ')}). Audit record stored.
                  </span>
                )}
              </div>
            </div>
          )}
        </EchoWindow>
      </div>
    </AppShell>
  );
}
