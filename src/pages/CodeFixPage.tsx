import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Code2, Github, GitPullRequest, SearchCode, ShieldCheck, Sparkles } from 'lucide-react';
import { AppShell } from '../layouts/AppShell';
import { EchoWindow } from '../components/EchoWindow';
import { EchoButton, EmptyState } from '../components/EchoUI';
import { useProjects } from '../contexts/ProjectContext';
import { api, extractErrorMessage } from '../services/api';
import type { CodeFixSuggestion, Incident } from '../types/echo';

export function CodeFixPage() {
  const { activeProject, activeProjectId } = useProjects();
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [incidentId, setIncidentId] = useState('');
  const [fixes, setFixes] = useState<CodeFixSuggestion[]>([]);
  const [selectedFix, setSelectedFix] = useState<CodeFixSuggestion | null>(null);
  const [view, setView] = useState<'diff' | 'split'>('split');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const connectedRepo = activeProject?.repoFullName;

  const load = useCallback(async () => {
    if (!activeProjectId) {
      setIncidents([]);
      setFixes([]);
      setIncidentId('');
      setSelectedFix(null);
      return;
    }
    try {
      const [incRes, fixRes] = await Promise.all([
        api.get<{ incidents: Incident[] }>('/incidents', { params: { projectId: activeProjectId } }),
        api.get<{ fixes: CodeFixSuggestion[] }>('/code-fixes', { params: { projectId: activeProjectId } }),
      ]);
      const nextIncidents = incRes.data.incidents;
      const nextFixes = fixRes.data.fixes;
      setIncidents(nextIncidents);
      setFixes(nextFixes);
      setIncidentId((cur) => (nextIncidents.some((i) => i.id === cur) ? cur : nextIncidents[0]?.id || ''));
      setSelectedFix((cur) => (cur && nextFixes.some((f) => f.id === cur.id) ? cur : nextFixes[0] || null));
    } catch (err) {
      setError(extractErrorMessage(err, 'Unable to load project patches.'));
    }
  }, [activeProjectId]);

  useEffect(() => {
    setError('');
    setNotice('');
    setIncidentId('');
    setSelectedFix(null);
    void load();
  }, [load]);

  const handleScanRepo = async () => {
    if (!activeProjectId || !connectedRepo || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const scanRes = await api.post<{ incident: Incident }>('/github/analyze-repo', {
        projectId: activeProjectId,
      });
      setIncidents((prev) => [scanRes.data.incident, ...prev]);
      setIncidentId(scanRes.data.incident.id);
      const fixRes = await api.post<{ fix: CodeFixSuggestion }>('/code-fixes/generate', {
        incidentId: scanRes.data.incident.id,
      });
      setFixes((prev) => [fixRes.data.fix, ...prev]);
      setSelectedFix(fixRes.data.fix);
      setNotice(`Scanned ${connectedRepo} and generated a grounded patch suggestion.`);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleGenerate = async () => {
    if (!incidentId || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await api.post<{ fix: CodeFixSuggestion }>('/code-fixes/generate', { incidentId });
      setFixes((prev) => [res.data.fix, ...prev]);
      setSelectedFix(res.data.fix);
      if (res.data.fix.sourceRepo) {
        setNotice(`Generated patch grounded in connected repo ${res.data.fix.sourceRepo}.`);
      }
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleQueuePr = async (fix: CodeFixSuggestion) => {
    if (busy || fix.prNumber) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await api.post<{ fix: CodeFixSuggestion; prNumber: number }>(`/code-fixes/${fix.id}/queue-pr`);
      setFixes((prev) => prev.map((f) => (f.id === fix.id ? res.data.fix : f)));
      setSelectedFix(res.data.fix);
      setNotice(`Queued patch as PR #${res.data.prNumber} inside Approvals & Deployments. Nothing was modified silently.`);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell
      title="AI Code Fix Generator"
      subtitle="Reviewable patch suggestions grounded in your active project's connected GitHub repository"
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
          <EchoButton size="sm" variant="secondary" onClick={handleScanRepo} disabled={busy}>
            <SearchCode className="w-3.5 h-3.5" />
            {busy ? 'Scanning...' : 'Scan Repo & Generate Patch'}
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

      <EchoWindow title="Generate Fix Suggestion" icon={<Code2 className="w-4 h-4" />} tint="sky">
        {incidents.length === 0 ? (
          <div className="text-xs text-[var(--echo-muted)]">
            No incidents recorded for <strong>{activeProject?.name || 'this project'}</strong> yet.
            {connectedRepo
              ? ` Click "Scan Repo & Generate Patch" above to inspect ${connectedRepo} directly.`
              : ' Connect a repository on GitHub Repos or create an incident first.'}
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
            <select
              value={incidentId}
              onChange={(e) => setIncidentId(e.target.value)}
              className="echo-input flex-1 px-3 py-2 text-sm font-semibold"
            >
              {incidents.map((i) => (
                <option key={i.id} value={i.id}>{i.title} ({i.serviceName})</option>
              ))}
            </select>
            <EchoButton onClick={handleGenerate} disabled={busy || !incidentId}>
              <Sparkles className="w-4 h-4" />
              {busy ? 'Generating...' : 'Generate Patch'}
            </EchoButton>
          </div>
        )}
        {error && <div className="text-xs font-semibold text-[#dc5a72] mt-2">{error}</div>}
        {notice && <div className="text-xs font-semibold text-[var(--echo-success)] mt-2">{notice}</div>}
      </EchoWindow>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <EchoWindow title={`Suggested Patches (${fixes.length})`} className="lg:col-span-4">
          {fixes.length === 0 ? (
            <EmptyState
              title="No patches generated for this project"
              description={connectedRepo ? `Scan ${connectedRepo} or select an incident to propose a patch.` : 'Select an incident to propose a patch.'}
            />
          ) : (
            <div className="space-y-2.5">
              {fixes.map((fix) => (
                <button
                  key={fix.id}
                  type="button"
                  onClick={() => setSelectedFix(fix)}
                  className={`w-full text-left echo-window-sm p-3 cursor-pointer ${
                    selectedFix?.id === fix.id ? 'bg-[var(--tint-lavender)]' : 'bg-[var(--echo-card)] hover:bg-[var(--echo-elevated)]'
                  }`}
                >
                  <div className="font-display font-bold text-xs text-[var(--echo-text)]">{fix.title}</div>
                  <div className="text-[11px] font-mono text-[var(--echo-muted)] truncate mt-0.5">{fix.filePath}</div>
                  <div className="text-[10px] text-[var(--echo-muted)] capitalize mt-1">
                    Risk: {fix.riskLevel} · Status: {fix.status}
                    {fix.sourceRepo ? ` · ${fix.sourceRepo}` : ''}
                  </div>
                </button>
              ))}
            </div>
          )}
        </EchoWindow>

        <div className="lg:col-span-8 space-y-4">
          {!selectedFix ? (
            <EmptyState title="Select a patch" description="Inspect before/after code diffs and risk assessments here." />
          ) : (
            <>
              <EchoWindow
                title={selectedFix.filePath}
                subtitle={`risk: ${selectedFix.riskLevel}`}
                tint="default"
                headerRight={
                  <div className="flex items-center gap-1.5">
                    <EchoButton size="sm" variant={view === 'split' ? 'primary' : 'ghost'} onClick={() => setView('split')}>
                      Compare
                    </EchoButton>
                    <EchoButton size="sm" variant={view === 'diff' ? 'primary' : 'ghost'} onClick={() => setView('diff')}>
                      Unified Diff
                    </EchoButton>
                  </div>
                }
              >
                <div className="mb-4 space-y-1.5">
                  <h3 className="font-display font-bold text-base">{selectedFix.title}</h3>
                  <p className="text-xs text-[var(--echo-muted)] leading-relaxed">{selectedFix.explanation}</p>
                </div>

                {view === 'split' ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-wider text-[#dc5a72] dark:text-[#fb7185] mb-1">
                        Original Code
                      </div>
                      <pre className="echo-window-sm bg-[#15182a] text-[#fca5a5] p-3 text-[11px] font-mono overflow-x-auto leading-relaxed">
                        {selectedFix.originalCode}
                      </pre>
                    </div>
                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-wider text-[#239b78] dark:text-[#6ee7b7] mb-1">
                        Suggested Patch
                      </div>
                      <pre className="echo-window-sm bg-[#15182a] text-[#86efac] p-3 text-[11px] font-mono overflow-x-auto leading-relaxed">
                        {selectedFix.suggestedCode}
                      </pre>
                    </div>
                  </div>
                ) : (
                  <pre className="echo-window-sm bg-[#15182a] text-[#f4f3ff] p-3 text-[11px] font-mono overflow-x-auto leading-relaxed">
                    {selectedFix.unifiedDiff.split('\n').map((line, i) => (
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
                )}

                <div className="mt-4 pt-4 border-t border-[var(--echo-border-soft)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1 text-[11px] text-[var(--echo-muted)]">
                    <div className="font-bold text-[var(--echo-text)] inline-flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5 text-[var(--echo-success)]" /> Risk Assessment Notes
                    </div>
                    {selectedFix.riskNotes.map((n, i) => (
                      <div key={i}>• {n}</div>
                    ))}
                  </div>
                  <EchoButton
                    variant="mint"
                    disabled={busy || Boolean(selectedFix.prNumber)}
                    onClick={() => handleQueuePr(selectedFix)}
                  >
                    <GitPullRequest className="w-4 h-4" />
                    {selectedFix.prNumber ? `Queued as PR #${selectedFix.prNumber}` : 'Send to Review & PR Queue'}
                  </EchoButton>
                </div>
              </EchoWindow>
            </>
          )}
        </div>
      </div>
    </AppShell>
  );
}
