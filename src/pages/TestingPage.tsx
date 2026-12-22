import { useCallback, useEffect, useState } from 'react';
import { FlaskConical, Lock, Play } from 'lucide-react';
import { AppShell } from '../layouts/AppShell';
import { EchoWindow } from '../components/EchoWindow';
import { EchoButton, EmptyState, PastelKpiTile } from '../components/EchoUI';
import { useProjects } from '../contexts/ProjectContext';
import { api, extractErrorMessage } from '../services/api';
import type { TestExecution } from '../types/echo';

const BUILTIN_SUITES = [
  {
    name: 'Unit: Retry Backoff Jitter',
    testType: 'unit' as const,
    code: `function calcBackoff(attempt) {
  return Math.min(2000, 100 * Math.pow(2, attempt));
}
assert.equal(calcBackoff(0), 100);
assert.equal(calcBackoff(2), 400);
assert.equal(calcBackoff(10), 2000);
console.log('Unit suite passed: backoff capped cleanly at 2000ms.');`,
  },
  {
    name: 'Integration: Circuit Breaker State Machine',
    testType: 'integration' as const,
    code: `let failures = 0;
let state = 'closed';
function record(ok) {
  if (ok) { failures = 0; state = 'closed'; return; }
  failures += 1;
  if (failures >= 3) state = 'open';
}
record(false); record(false);
assert.equal(state, 'closed');
record(false);
assert.equal(state, 'open');
record(true);
assert.equal(state, 'closed');
console.log('Integration suite passed: circuit breaker opened on 3rd error and reset cleanly.');`,
  },
  {
    name: 'Regression: Sandbox Security Policy Check',
    testType: 'regression' as const,
    code: `// Confirm host filesystem/network APIs remain blocked by policy
assert.equal(typeof require, 'undefined');
assert.equal(typeof process, 'undefined');
console.log('Security policy check passed: isolated sandbox denies host globals.');`,
  },
];

export function TestingPage() {
  const { activeProject, activeProjectId } = useProjects();
  const [executions, setExecutions] = useState<TestExecution[]>([]);
  const [selectedLog, setSelectedLog] = useState<TestExecution | null>(null);
  const [scope, setScope] = useState<'project' | 'all'>('project');
  const [customName, setCustomName] = useState('Custom Sandbox Check');
  const [customType, setCustomType] = useState<'unit' | 'integration' | 'regression'>('unit');
  const [customCode, setCustomCode] = useState(
    `const latencyMs = 142;\nassert.ok(latencyMs < 250, 'Latency must remain under SLA');\nconsole.log('Custom check passed: ' + latencyMs + 'ms');`
  );
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const targetProjectId = scope === 'all' ? 'all' : activeProjectId || 'all';
      const res = await api.get<{ executions: TestExecution[] }>('/tests', { params: { projectId: targetProjectId } });
      setExecutions(res.data.executions);
      setSelectedLog((cur) =>
        cur && res.data.executions.some((e) => e.id === cur.id) ? cur : res.data.executions[0] || null
      );
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }, [activeProjectId, scope]);

  useEffect(() => {
    setScope('project');
    setSelectedLog(null);
  }, [activeProjectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const runSuite = async (suite: { name: string; testType: 'unit' | 'integration' | 'regression'; code: string }) => {
    if (running || !suite.code.trim()) return;
    setRunning(true);
    setError('');
    try {
      const res = await api.post<{ execution: TestExecution }>('/tests/execute', {
        projectId: activeProjectId,
        suiteName: suite.name,
        testType: suite.testType,
        code: suite.code,
      });
      setExecutions((prev) => [res.data.execution, ...prev]);
      setSelectedLog(res.data.execution);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setRunning(false);
    }
  };

  const passedTotal = executions.filter((e) => e.status === 'passed').length;
  const avgDuration = executions.length
    ? Math.round(executions.reduce((a, e) => a + e.durationMs, 0) / executions.length)
    : 0;

  return (
    <AppShell
      title="Testing & Validation"
      subtitle="Execute unit, integration, and regression tests inside an isolated restricted sandbox"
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

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <PastelKpiTile label="Total Runs" value={executions.length} subtext="recorded executions" tone="sky" />
        <PastelKpiTile label="Passed" value={passedTotal} subtext={`${executions.length - passedTotal} failed/error`} tone="mint" />
        <PastelKpiTile label="Avg Duration" value={`${avgDuration}ms`} subtext="per sandbox run" tone="butter" />
        <PastelKpiTile label="Network Access" value="Blocked" subtext="strict isolation" tone="blush" icon={<Lock className="w-3.5 h-3.5" />} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <EchoWindow title="Built-In Test Suites" icon={<FlaskConical className="w-4 h-4" />} tint="lavender" className="lg:col-span-5">
          <div className="space-y-3">
            {BUILTIN_SUITES.map((s) => (
              <div key={s.name} className="echo-window-sm bg-[var(--echo-card)] p-3.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-bold truncate">{s.name}</div>
                  <div className="text-[11px] text-[var(--echo-muted)] capitalize">{s.testType} suite</div>
                </div>
                <EchoButton size="sm" variant="mint" disabled={running} onClick={() => runSuite(s)}>
                  <Play className="w-3 h-3" /> Run
                </EchoButton>
              </div>
            ))}
          </div>

          <div className="mt-5 pt-4 border-t-2 border-[var(--echo-border-soft)] space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--echo-muted)]">Ad-Hoc Sandbox Runner</h3>
            <div className="grid grid-cols-2 gap-2">
              <input value={customName} onChange={(e) => setCustomName(e.target.value)} className="echo-input px-2.5 py-1.5 text-xs" />
              <select value={customType} onChange={(e) => setCustomType(e.target.value as 'unit' | 'integration' | 'regression')} className="echo-input px-2.5 py-1.5 text-xs">
                <option value="unit">Unit</option>
                <option value="integration">Integration</option>
                <option value="regression">Regression</option>
              </select>
            </div>
            <textarea
              rows={5}
              value={customCode}
              onChange={(e) => setCustomCode(e.target.value)}
              className="echo-window-sm w-full bg-[#15182a] text-[#e2e8f0] p-2.5 text-xs font-mono"
            />
            <EchoButton
              size="sm"
              disabled={running || !customCode.trim()}
              onClick={() => runSuite({ name: customName, testType: customType, code: customCode })}
              className="w-full"
            >
              <Play className="w-3.5 h-3.5" /> Execute Custom Check
            </EchoButton>
          </div>
        </EchoWindow>

        <div className="lg:col-span-7 space-y-5">
          <EchoWindow title="Execution History">
            {executions.length === 0 ? (
              <EmptyState title="No test runs yet" description="Run a built-in suite or execute a custom check to inspect sandbox logs here." />
            ) : (
              <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
                {executions.map((ex) => (
                  <button
                    key={ex.id}
                    type="button"
                    onClick={() => setSelectedLog(ex)}
                    className={`w-full text-left echo-window-sm p-3 flex items-center justify-between gap-2 cursor-pointer ${
                      selectedLog?.id === ex.id ? 'bg-[var(--tint-sky)]' : 'bg-[var(--echo-card)]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold truncate">{ex.suiteName}</div>
                      <div className="text-[11px] text-[var(--echo-muted)] capitalize">
                        {ex.testType} · {new Date(ex.executedAt).toLocaleTimeString()}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className={`text-xs font-bold uppercase ${ex.status === 'passed' ? 'text-[var(--echo-success)]' : 'text-[var(--echo-critical)]'}`}>
                        {ex.status}
                      </div>
                      <div className="text-[10px] font-mono tabular-nums text-[var(--echo-muted)]">{ex.durationMs}ms</div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </EchoWindow>

          {selectedLog && (
            <EchoWindow title={`Test Logs · ${selectedLog.suiteName}`} tint="butter">
              <div className="text-[11px] text-[var(--echo-muted)] mb-2 flex flex-wrap gap-3">
                <span>Engine: {selectedLog.sandboxLimits.engine}</span>
                <span>Timeout: {selectedLog.sandboxLimits.timeoutMs}ms</span>
                <span>Passed: {selectedLog.passedCount}</span>
                <span>Failed: {selectedLog.failedCount}</span>
              </div>
              <pre className="echo-window-sm bg-[#15182a] text-[#f4f3ff] p-3 text-[11px] font-mono overflow-x-auto leading-relaxed">
                {selectedLog.logs.join('\n')}
              </pre>
            </EchoWindow>
          )}
        </div>
      </div>
    </AppShell>
  );
}
