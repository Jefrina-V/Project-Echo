import { useCallback, useEffect, useState } from 'react';
import { Code2, GitPullRequest, ShieldCheck, Sparkles } from 'lucide-react';
import { AppShell } from '../layouts/AppShell';
import { EchoWindow } from '../components/EchoWindow';
import { EchoButton, EmptyState, SourceBanner } from '../components/EchoUI';
import { api, extractErrorMessage } from '../services/api';
import type { CodeFixSuggestion, Incident } from '../types/echo';

export function CodeFixPage() {
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [incidentId, setIncidentId] = useState('');
  const [fixes, setFixes] = useState<CodeFixSuggestion[]>([]);
  const [selectedFix, setSelectedFix] = useState<CodeFixSuggestion | null>(null);
  const [view, setView] = useState<'diff' | 'split'>('split');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const [incRes, fixRes] = await Promise.all([
      api.get<{ incidents: Incident[] }>('/incidents'),
      api.get<{ fixes: CodeFixSuggestion[] }>('/code-fixes'),
    ]);
    setIncidents(incRes.data.incidents);
    setFixes(fixRes.data.fixes);
    setIncidentId((cur) => cur || incRes.data.incidents[0]?.id || '');
    setSelectedFix((cur) => cur || fixRes.data.fixes[0] || null);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleGenerate = async () => {
    if (!incidentId) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await api.post<{ fix: CodeFixSuggestion }>('/code-fixes/generate', { incidentId });
      setFixes((prev) => [res.data.fix, ...prev]);
      setSelectedFix(res.data.fix);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleQueuePr = async (fix: CodeFixSuggestion) => {
    setBusy(true);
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
      subtitle="Reviewable patch suggestions with risk notes and mandatory human approval before PR creation"
    >
      <EchoWindow title="Generate Fix Suggestion" icon={<Code2 className="w-4 h-4" />} tint="sky">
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
        {error && <div className="text-xs font-semibold text-[#dc5a72] mt-2">{error}</div>}
        {notice && <div className="text-xs font-semibold text-[var(--echo-success)] mt-2">{notice}</div>}
      </EchoWindow>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <EchoWindow title={`Suggested Patches (${fixes.length})`} className="lg:col-span-4">
          {fixes.length === 0 ? (
            <EmptyState title="No patches generated" description="Select an incident to propose a patch." />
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
              <SourceBanner
                tone={selectedFix.analysisSource === 'gemini-api' ? 'info' : 'warning'}
                title={
                  selectedFix.analysisSource === 'gemini-api'
                    ? `Gemini AI Patch (${selectedFix.modelUsed})`
                    : 'Rule-Based Fallback Patch Template'
                }
                detail={selectedFix.fallbackReason || 'Generated via server-side Gemini Interactions API. Developer review is mandatory.'}
              />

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
