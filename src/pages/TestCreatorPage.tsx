import { useCallback, useEffect, useState } from 'react';
import { Check, Play, Sparkles, X } from 'lucide-react';
import { AppShell } from '../layouts/AppShell';
import { EchoWindow } from '../components/EchoWindow';
import { EchoButton, EmptyState, SourceBanner } from '../components/EchoUI';
import { api, extractErrorMessage } from '../services/api';
import type { GeneratedTest, Incident, TestExecution } from '../types/echo';

export function TestCreatorPage() {
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [selectedIncidentId, setSelectedIncidentId] = useState('');
  const [tests, setTests] = useState<GeneratedTest[]>([]);
  const [activeTest, setActiveTest] = useState<GeneratedTest | null>(null);
  const [editableCode, setEditableCode] = useState('');
  const [lastExec, setLastExec] = useState<TestExecution | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const [incRes, testRes] = await Promise.all([
      api.get<{ incidents: Incident[] }>('/incidents'),
      api.get<{ tests: GeneratedTest[] }>('/tests', { params: { projectId: 'all' } }),
    ]);
    const sortedInc = [...incRes.data.incidents].sort((a, b) => (a.status === 'resolved' ? -1 : b.status === 'resolved' ? 1 : 0));
    setIncidents(sortedInc);
    setSelectedIncidentId((cur) => cur || sortedInc[0]?.id || '');
    setTests(testRes.data.tests);
    setActiveTest((cur) => {
      const next = cur ? testRes.data.tests.find((t) => t.id === cur.id) || testRes.data.tests[0] || null : testRes.data.tests[0] || null;
      if (next && !cur) setEditableCode(next.code);
      return next;
    });
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const selectTest = (t: GeneratedTest) => {
    setActiveTest(t);
    setEditableCode(t.code);
    setLastExec(null);
  };

  const handleGenerate = async () => {
    if (!selectedIncidentId) return;
    setBusy(true);
    setError('');
    try {
      const res = await api.post<{ test: GeneratedTest }>('/tests/generate', { incidentId: selectedIncidentId });
      setTests((prev) => [res.data.test, ...prev]);
      selectTest(res.data.test);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRunSandbox = async () => {
    if (!activeTest) return;
    setBusy(true);
    setError('');
    try {
      await api.patch(`/tests/${activeTest.id}`, { code: editableCode });
      const res = await api.post<{ execution: TestExecution }>('/tests/execute', {
        testId: activeTest.id,
        code: editableCode,
      });
      setLastExec(res.data.execution);
      await load();
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleApproval = async (status: 'approved' | 'rejected') => {
    if (!activeTest) return;
    await api.patch(`/tests/${activeTest.id}`, { approvalStatus: status, code: editableCode });
    await load();
  };

  return (
    <AppShell
      title="Self-Learning Test Creator"
      subtitle="Convert resolved incidents into regression tests, edit, validate in sandbox, and approve into the suite"
    >
      <EchoWindow title="Learn from an Incident" icon={<Sparkles className="w-4 h-4" />} tint="mint">
        <div className="flex flex-col sm:flex-row gap-3">
          <select
            value={selectedIncidentId}
            onChange={(e) => setSelectedIncidentId(e.target.value)}
            className="echo-input flex-1 px-3 py-2 text-sm font-semibold"
          >
            {incidents.map((inc) => (
              <option key={inc.id} value={inc.id}>
                [{inc.status.toUpperCase()}] {inc.title} ({inc.serviceName})
              </option>
            ))}
          </select>
          <EchoButton onClick={handleGenerate} disabled={busy || !selectedIncidentId}>
            <Sparkles className="w-4 h-4" />
            {busy ? 'Generating...' : 'Generate Regression Test'}
          </EchoButton>
        </div>
        {error && <div className="text-xs font-semibold text-[#dc5a72] mt-2">{error}</div>}
      </EchoWindow>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <EchoWindow title={`Generated Suite (${tests.length})`} className="lg:col-span-4">
          {tests.length === 0 ? (
            <EmptyState title="No generated tests" description="Pick a resolved incident above to synthesize a regression check." />
          ) : (
            <div className="space-y-2.5">
              {tests.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => selectTest(t)}
                  className={`w-full text-left echo-window-sm p-3 cursor-pointer ${
                    activeTest?.id === t.id ? 'bg-[var(--tint-lavender)]' : 'bg-[var(--echo-card)] hover:bg-[var(--echo-elevated)]'
                  }`}
                >
                  <div className="font-display font-bold text-xs">{t.name}</div>
                  <div className="text-[11px] text-[var(--echo-muted)] mt-0.5 truncate">{t.incidentTitle}</div>
                  <div className="text-[10px] text-[var(--echo-muted)] capitalize mt-1">
                    {t.approvalStatus} · Last run: {t.lastRunStatus || 'not run'} · Est. {t.coverageEstimatePct ?? 80}% cov
                  </div>
                </button>
              ))}
            </div>
          )}
        </EchoWindow>

        <div className="lg:col-span-8 space-y-4">
          {!activeTest ? (
            <EmptyState title="Select a test case" description="Review, edit, and execute regression tests inside the isolated VM sandbox." />
          ) : (
            <>
              <SourceBanner
                tone={activeTest.analysisSource === 'gemini-api' ? 'info' : 'warning'}
                title={activeTest.analysisSource === 'gemini-api' ? 'Gemini AI Generated Test' : 'Rule-Based Regression Test Template'}
                detail={activeTest.fallbackReason || 'Generated from incident root cause. Always execute and review before approving.'}
              />

              <EchoWindow title={activeTest.name} subtitle={`status: ${activeTest.approvalStatus}`}>
                <p className="text-xs text-[var(--echo-muted)] mb-3">{activeTest.description}</p>
                <div className="mb-3 flex flex-wrap gap-2 text-[11px]">
                  {activeTest.bugConditions.map((c, i) => (
                    <span key={i} className="echo-window-sm bg-[var(--tint-butter)] px-2.5 py-1">{c}</span>
                  ))}
                </div>

                <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--echo-muted)] mb-1">
                  Editable Sandbox Test Code (assert &amp; console available, no require/fetch/fs)
                </label>
                <textarea
                  rows={12}
                  value={editableCode}
                  onChange={(e) => setEditableCode(e.target.value)}
                  className="echo-window-sm w-full bg-[#15182a] text-[#e2e8f0] p-3 font-mono text-xs leading-relaxed"
                />

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                  <EchoButton onClick={handleRunSandbox} disabled={busy}>
                    <Play className="w-4 h-4" />
                    {busy ? 'Running...' : 'Run in Isolated Sandbox'}
                  </EchoButton>
                  <div className="flex items-center gap-2">
                    <EchoButton variant="mint" size="sm" onClick={() => handleApproval('approved')}>
                      <Check className="w-3.5 h-3.5" /> Approve into Suite
                    </EchoButton>
                    <EchoButton variant="danger" size="sm" onClick={() => handleApproval('rejected')}>
                      <X className="w-3.5 h-3.5" /> Reject
                    </EchoButton>
                  </div>
                </div>

                {lastExec && (
                  <div className="mt-4 echo-window-sm bg-[var(--echo-elevated)] p-3.5 space-y-2">
                    <div className="flex items-center justify-between text-xs font-bold">
                      <span className={lastExec.status === 'passed' ? 'text-[var(--echo-success)]' : 'text-[var(--echo-critical)]'}>
                        Sandbox Result: {lastExec.status.toUpperCase()}
                      </span>
                      <span className="font-mono tabular-nums">{lastExec.durationMs}ms · {lastExec.passedCount} passed / {lastExec.failedCount} failed</span>
                    </div>
                    <pre className="bg-[#15182a] text-[#f4f3ff] rounded-lg p-2.5 text-[11px] font-mono overflow-x-auto">
                      {lastExec.logs.join('\n')}
                    </pre>
                  </div>
                )}
              </EchoWindow>
            </>
          )}
        </div>
      </div>
    </AppShell>
  );
}
