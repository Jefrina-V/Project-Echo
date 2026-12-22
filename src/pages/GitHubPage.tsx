import { useCallback, useEffect, useState } from 'react';
import { GitBranch, GitCommit, Github, Unplug, Webhook } from 'lucide-react';
import { AppShell } from '../layouts/AppShell';
import { EchoWindow } from '../components/EchoWindow';
import { EchoButton, EmptyState } from '../components/EchoUI';
import { GitHubOAuthButton } from '../components/GitHubOAuthButton';
import { useProjects } from '../contexts/ProjectContext';
import { api, extractErrorMessage } from '../services/api';
import type { RepoConnection } from '../types/echo';

interface RepoSummary {
  fullName: string;
  defaultBranch: string;
  description: string;
  isPrivate: boolean;
  updatedAt: string;
  mode: 'live' | 'demo';
}

export function GitHubPage() {
  const { activeProjectId, refreshProjects } = useProjects();
  const [mode, setMode] = useState<'live' | 'demo'>('demo');
  const [note, setNote] = useState('');
  const [availableRepos, setAvailableRepos] = useState<RepoSummary[]>([]);
  const [connection, setConnection] = useState<RepoConnection | null>(null);
  const [selectedRepo, setSelectedRepo] = useState('');
  const [selectedBranch, setSelectedBranch] = useState('main');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [oauthConnected, setOauthConnected] = useState(false);
  const [oauthLogin, setOauthLogin] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeProjectId) return;
    try {
      const [statusRes, oauthRes] = await Promise.all([
        api.get<{
          mode: 'live' | 'demo';
          note: string;
          availableRepos: RepoSummary[];
          connection: RepoConnection | null;
        }>('/github/status', { params: { projectId: activeProjectId } }),
        api.get<{ oauthConnected: boolean; githubUser?: { login?: string } | null }>('/auth/github/status'),
      ]);
      setMode(statusRes.data.mode);
      setNote(statusRes.data.note);
      setAvailableRepos(statusRes.data.availableRepos);
      setConnection(statusRes.data.connection);
      setSelectedRepo(statusRes.data.connection?.repoFullName || statusRes.data.availableRepos[0]?.fullName || '');
      const defaultBr =
        statusRes.data.connection?.selectedBranch ||
        statusRes.data.availableRepos[0]?.defaultBranch ||
        'main';
      setSelectedBranch(defaultBr);
      setOauthConnected(Boolean(oauthRes.data.oauthConnected));
      setOauthLogin(oauthRes.data.githubUser?.login || null);
    } catch (err) {
      setError(extractErrorMessage(err, 'Unable to load GitHub integration status.'));
    }
  }, [activeProjectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleConnect = async () => {
    if (!selectedRepo || !activeProjectId || busy) return;
    setBusy(true);
    setError('');
    try {
      const repoMeta = availableRepos.find((r) => r.fullName === selectedRepo);
      await api.post('/github/connect', {
        projectId: activeProjectId,
        repoFullName: selectedRepo,
        branch: selectedBranch.trim() || repoMeta?.defaultBranch || 'main',
        defaultBranch: repoMeta?.defaultBranch || selectedBranch.trim() || 'main',
      });
      await Promise.all([load(), refreshProjects()]);
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to connect repository.'));
    } finally {
      setBusy(false);
    }
  };

  const handleBranchChange = async (branch: string) => {
    if (!connection || busy) return;
    setBusy(true);
    setError('');
    try {
      await api.patch(`/github/${connection.id}/branch`, { branch });
      await load();
    } catch {
      setError('Could not switch branch. Please refresh and try again.');
      await load();
    } finally {
      setBusy(false);
    }
  };

  const handleToggleWebhook = async () => {
    if (!connection || busy) return;
    setBusy(true);
    setError('');
    try {
      await api.patch(`/github/${connection.id}/branch`, { webhookEnabled: !connection.webhookEnabled });
      await load();
    } catch {
      setError('Could not update webhook status.');
      await load();
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    if (!connection || busy) return;
    const targetId = connection.id;
    setBusy(true);
    setError('');
    // Optimistically clear to prevent duplicate DELETE calls
    setConnection(null);
    try {
      await api.delete(`/github/${targetId}`);
      await Promise.all([load(), refreshProjects()]);
    } catch (err: unknown) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status !== 404) {
        setError('Failed to disconnect repository.');
      }
      await Promise.all([load(), refreshProjects()]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell
      title="GitHub Repository Integration"
      subtitle="Connect repositories, track commit history, select branches, and manage webhooks"
    >
      {error && (
        <div className="echo-window-sm bg-[var(--tint-blush)] px-4 py-2.5 text-xs font-semibold text-[#dc5a72]">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <EchoWindow title="Connect Repository" icon={<Github className="w-4 h-4" />} tint="sky" className="lg:col-span-5">
          <div className="space-y-3.5">
            <label className="block text-xs font-semibold space-y-1">
              <span>Select repository</span>
              <select
                value={selectedRepo}
                onChange={(e) => {
                  const nextRepo = e.target.value;
                  setSelectedRepo(nextRepo);
                  const meta = availableRepos.find((r) => r.fullName === nextRepo);
                  if (meta?.defaultBranch) setSelectedBranch(meta.defaultBranch);
                }}
                disabled={busy || availableRepos.length === 0}
                className="echo-input w-full px-3 py-2 text-sm disabled:opacity-50"
              >
                {availableRepos.map((r) => (
                  <option key={r.fullName} value={r.fullName}>
                    {r.fullName} ({r.mode})
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-semibold space-y-1">
              <span>Default branch</span>
              <input
                type="text"
                value={selectedBranch}
                onChange={(e) => setSelectedBranch(e.target.value)}
                className="echo-input w-full px-3 py-2 text-sm font-mono"
              />
            </label>
            <EchoButton onClick={handleConnect} disabled={busy || !selectedRepo} className="w-full">
              <GitBranch className="w-4 h-4" />
              {busy ? 'Syncing...' : connection ? 'Update Repository Link' : 'Connect Repository'}
            </EchoButton>

            <div className="pt-3 border-t border-[var(--echo-border-soft)] space-y-2.5 text-[11px] text-[var(--echo-muted)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-[var(--echo-text)]">
                  {oauthConnected ? `GitHub OAuth: @${oauthLogin || 'connected'}` : 'GitHub OAuth Account'}
                </span>
                {oauthConnected ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      if (busy) return;
                      setBusy(true);
                      setError('');
                      try {
                        await api.post('/auth/github/disconnect');
                        await load();
                      } catch {
                        setError('Could not revoke GitHub OAuth session. Please try again.');
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="text-[11px] font-bold text-[#dc5a72] underline cursor-pointer disabled:opacity-50"
                  >
                    {busy ? 'Revoking...' : 'Revoke Session'}
                  </button>
                ) : (
                  <GitHubOAuthButton
                    label="Connect GitHub OAuth"
                    size="sm"
                    variant="secondary"
                    onSuccess={() => void load()}
                    onError={(msg) => setError(msg)}
                  />
                )}
              </div>
              <div>
                <strong>Callback URL:</strong>{' '}
                <span className="font-mono break-all">
                  {typeof window !== 'undefined' ? `${window.location.origin}/auth/callback` : '/auth/callback'}
                </span>
              </div>
              <div>repo:read · pull_requests:write · webhooks:read · tokens stay server-side only.</div>
            </div>
          </div>
        </EchoWindow>

        <EchoWindow
          title={connection ? connection.repoFullName : 'Connected Repository Details'}
          subtitle={connection ? connection.mode : 'not connected'}
          icon={<GitBranch className="w-4 h-4" />}
          tint={connection ? 'mint' : 'default'}
          className="lg:col-span-7"
          headerRight={
            connection && (
              <EchoButton size="sm" variant="danger" disabled={busy} onClick={handleDisconnect}>
                <Unplug className="w-3.5 h-3.5" /> {busy ? 'Disconnecting...' : 'Disconnect'}
              </EchoButton>
            )
          }
        >
          {!connection ? (
            <EmptyState
              title="No repository linked to this project"
              description="Choose a repository on the left to inspect branches, commit history, and webhook routing."
            />
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="echo-window-sm bg-[var(--echo-card)] p-3">
                  <div className="text-[11px] text-[var(--echo-muted)] font-semibold">Branch</div>
                  <select
                    value={connection.selectedBranch}
                    disabled={busy}
                    onChange={(e) => handleBranchChange(e.target.value)}
                    className="echo-input w-full mt-1 px-2 py-1 text-xs font-mono disabled:opacity-50"
                  >
                    {connection.branches.map((b) => (
                      <option key={b} value={b}>{b}</option>
                    ))}
                  </select>
                </div>
                <div className="echo-window-sm bg-[var(--echo-card)] p-3">
                  <div className="text-[11px] text-[var(--echo-muted)] font-semibold">Webhook</div>
                  <div className="flex items-center justify-between mt-1.5">
                    <span className="text-xs font-bold inline-flex items-center gap-1">
                      <Webhook className="w-3.5 h-3.5" />
                      {connection.webhookEnabled ? 'Enabled' : 'Paused'}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleToggleWebhook}
                      className="text-[11px] font-bold text-[var(--echo-accent)] underline cursor-pointer disabled:opacity-50"
                    >
                      Toggle
                    </button>
                  </div>
                </div>
                <div className="echo-window-sm bg-[var(--echo-card)] p-3">
                  <div className="text-[11px] text-[var(--echo-muted)] font-semibold">Last Sync</div>
                  <div className="text-xs font-mono mt-1.5 tabular-nums">
                    {new Date(connection.lastSyncAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </div>
                </div>
              </div>

              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--echo-muted)] mb-2">
                  Recent Commits ({connection.selectedBranch})
                </h3>
                <div className="space-y-2">
                  {connection.commits.map((c) => (
                    <div
                      key={c.sha}
                      className="echo-window-sm bg-[var(--echo-card)] px-3.5 py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <GitCommit className="w-4 h-4 text-[var(--echo-accent)] shrink-0" />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[var(--echo-text)] truncate">{c.message}</div>
                          <div className="text-[11px] text-[var(--echo-muted)]">
                            {c.author} · {new Date(c.date).toLocaleDateString()}
                          </div>
                        </div>
                      </div>
                      <span className="font-mono text-[11px] font-semibold text-[var(--echo-muted)] shrink-0">
                        {c.sha}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </EchoWindow>
      </div>
    </AppShell>
  );
}
