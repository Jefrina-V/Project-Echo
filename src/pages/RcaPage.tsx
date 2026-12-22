import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bot, CheckCircle2, Github, HelpCircle, SearchCode, Sparkles } from 'lucide-react';
import { AppShell } from '../layouts/AppShell';
import { EchoWindow } from '../components/EchoWindow';
import { EchoButton, EmptyState, SegmentedMeter } from '../components/EchoUI';
import { useProjects } from '../contexts/ProjectContext';
import { api, extractErrorMessage } from '../services/api';
import type { Incident, RootCauseAnalysis, ServiceNode } from '../types/echo';

export function RcaPage() {
  const { activeProject, activeProjectId } = useProjects();
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [incidentId, setIncidentId] = useState('');
  const [rcas, setRcas] = useState<RootCauseAnalysis[]>([]);
  const [services, setServices] = useState<ServiceNode[]>([]);
  const [running, setRunning] = useState(false);
  const [scanningRepo, setScanningRepo] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadAll = useCallback(async () => {
    if (!activeProjectId) {
      setIncidents([]);
      setRcas([]);
      setServices([]);
      setIncidentId('');
      return;
    }
    try {
      const [incRes, rcaRes] = await Promise.all([
        api.get<{ incidents: Incident[] }>('/incidents', { params: { projectId: activeProjectId } }),
        api.get<{ rcas: RootCauseAnalysis[]; services: ServiceNode[] }>('/rca', {
          params: { projectId: activeProjectId },
        }),
      ]);
      const nextIncidents = incRes.data.incidents;
      setIncidents(nextIncidents);
      setRcas(rcaRes.data.rcas);
      setServices(rcaRes.data.services);
      setIncidentId((cur) =>
        nextIncidents.some((inc) => inc.id === cur) ? cur : nextIncidents[0]?.id || ''
      );
    } catch (err) {
      setError(extractErrorMessage(err, 'Unable to load project root-cause data.'));
    }
  }, [activeProjectId]);

  useEffect(() => {
    setError('');
    setNotice('');
    setIncidentId('');
    void loadAll();
  }, [loadAll]);

  const activeRca = incidentId ? rcas.find((r) => r.incidentId === incidentId) || null : null;
  const activeInc = incidents.find((i) => i.id === incidentId) || null;
  const graphServices = services.filter((s) => !activeInc || s.projectId === activeInc.projectId);
  const connectedRepo = activeProject?.repoFullName;

  const runAnalysis = async () => {
    if (!incidentId || running) return;
    setRunning(true);
    setError('');
    setNotice('');
    try {
      const res = await api.post<{ rca: RootCauseAnalysis }>('/rca/analyze', { incidentId });
      setRcas((prev) => [res.data.rca, ...prev]);
      if (res.data.rca.sourceRepo) {
        setNotice(`Analysis grounded in connected repo ${res.data.rca.sourceRepo}.`);
      }
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setRunning(false);
    }
  };

  const scanConnectedRepo = async () => {
    if (!activeProjectId || !connectedRepo || scanningRepo) return;
    setScanningRepo(true);
    setError('');
    setNotice('');
    try {
      const res = await api.post<{
        incident: Incident;
        rca: RootCauseAnalysis;
        repoSummary: { repoFullName: string; branch: string; filesRead: string[]; commitsRead: number };
      }>('/github/analyze-repo', { projectId: activeProjectId });
      setIncidents((prev) => [res.data.incident, ...prev]);
      setRcas((prev) => [res.data.rca, ...prev]);
      setIncidentId(res.data.incident.id);
      setNotice(
        `Scanned ${res.data.repoSummary.repoFullName} (${res.data.repoSummary.branch}): read ${res.data.repoSummary.filesRead.length} file(s) and ${res.data.repoSummary.commitsRead} commit(s).`
      );
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setScanningRepo(false);
    }
  };

  return (
    <AppShell
      title="AI Root-Cause Analysis"
      subtitle="Evidence-based investigation scoped strictly to your active project and connected GitHub repository"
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
          <EchoButton size="sm" variant="secondary" onClick={scanConnectedRepo} disabled={scanningRepo || running}>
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

      <EchoWindow title="Select Incident to Investigate" icon={<Bot className="w-4 h-4" />} tint="lavender">
        {incidents.length === 0 ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-[var(--echo-muted)]">
            <span>
              No incidents recorded for <strong>{activeProject?.name || 'this project'}</strong> yet.
              {connectedRepo
                ? ` Click "Scan Connected Repo" to analyze ${connectedRepo} directly.`
                : ' Connect a repository or log an incident first.'}
            </span>
            {connectedRepo ? (
              <EchoButton size="sm" onClick={scanConnectedRepo} disabled={scanningRepo}>
                <SearchCode className="w-3.5 h-3.5" />
                {scanningRepo ? 'Scanning...' : 'Scan Connected Repo'}
              </EchoButton>
            ) : (
              <Link to="/incidents" className="font-bold text-[var(--echo-accent)] underline shrink-0">
                Create Incident →
              </Link>
            )}
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
            <select
              value={incidentId}
              onChange={(e) => setIncidentId(e.target.value)}
              className="echo-input flex-1 px-3 py-2 text-sm font-semibold"
            >
              {incidents.map((inc) => (
                <option key={inc.id} value={inc.id}>
                  [{inc.severity.toUpperCase()}] {inc.title} ({inc.serviceName})
                </option>
              ))}
            </select>
            <EchoButton onClick={runAnalysis} disabled={running || scanningRepo || !incidentId}>
              <Sparkles className="w-4 h-4" />
              {running ? 'Analyzing...' : 'Run Analysis'}
            </EchoButton>
          </div>
        )}
        {error && <div className="text-xs font-semibold text-[#dc5a72] mt-2">{error}</div>}
        {notice && <div className="text-xs font-semibold text-[var(--echo-success)] mt-2">{notice}</div>}
      </EchoWindow>

      {!activeRca ? (
        <EmptyState
          title="No root-cause analysis yet for this selection"
          description={
            connectedRepo
              ? `Scan ${connectedRepo} directly or choose an incident above and click Run Analysis.`
              : 'Connect a GitHub repository or create an incident for this project, then run analysis.'
          }
        />
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <EchoWindow title="Suspected Root Cause" tint="butter" className="lg:col-span-7">
              <p className="font-display font-semibold text-base sm:text-lg text-[var(--echo-text)] leading-snug">
                {activeRca.suspectedRootCause}
              </p>
              <div className="my-4">
                <SegmentedMeter
                  label="Confidence Score"
                  valuePct={activeRca.confidenceScore}
                  tone={activeRca.confidenceScore >= 70 ? 'mint' : 'warning'}
                />
              </div>
              <p className="text-xs text-[var(--echo-muted)] leading-relaxed">
                <strong>Uncertainty note:</strong> {activeRca.uncertaintyNote}
              </p>

              <div className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="echo-window-sm bg-[var(--tint-mint)] p-3.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold mb-2">
                    <CheckCircle2 className="w-4 h-4 text-[var(--echo-success)]" />
                    Verified Evidence
                  </div>
                  <ul className="space-y-1.5 text-xs text-[var(--echo-text)] list-disc pl-4">
                    {activeRca.verifiedEvidence.map((ev, i) => (
                      <li key={i}>{ev}</li>
                    ))}
                  </ul>
                </div>
                <div className="echo-window-sm bg-[var(--tint-blush)] p-3.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold mb-2">
                    <HelpCircle className="w-4 h-4 text-[var(--echo-critical)]" />
                    Unverified Hypotheses
                  </div>
                  <ul className="space-y-1.5 text-xs text-[var(--echo-text)] list-disc pl-4">
                    {activeRca.hypotheses.map((hy, i) => (
                      <li key={i}>{hy}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </EchoWindow>

            <div className="lg:col-span-5 space-y-5">
              <EchoWindow title="Recommended Next Steps" tint="sky">
                <ol className="space-y-2 text-xs text-[var(--echo-text)] list-decimal pl-4">
                  {activeRca.recommendedNextSteps.map((step, i) => (
                    <li key={i} className="leading-relaxed">{step}</li>
                  ))}
                </ol>
              </EchoWindow>

              <EchoWindow title="Affected Service Dependency View" tint="default">
                {graphServices.length === 0 ? (
                  <div className="p-5 text-center text-xs text-[var(--echo-muted)] bg-[var(--echo-elevated)]/40 rounded-xl border border-[var(--echo-border-soft)]">
                    No dependency graph nodes recorded for <strong>{activeProject?.name || 'this project'}</strong> yet.
                    {connectedRepo ? ' Scan the connected repo to register its primary service node.' : ''}
                  </div>
                ) : (
                  <svg viewBox="0 0 780 300" className="w-full h-auto bg-[var(--echo-elevated)]/40 rounded-xl border border-[var(--echo-border-soft)]">
                    {graphServices.flatMap((svc) =>
                      svc.dependencies.map((depId) => {
                        const target = graphServices.find((t) => t.id === depId);
                        if (!target) return null;
                        return (
                          <line
                            key={`${svc.id}-${depId}`}
                            x1={svc.x}
                            y1={svc.y}
                            x2={target.x}
                            y2={target.y}
                            stroke="var(--echo-border)"
                            strokeWidth="2.5"
                            strokeDasharray="6 4"
                          />
                        );
                      })
                    )}
                    {graphServices.map((svc) => {
                      const isAffected = activeRca.affectedServices.includes(svc.name);
                      return (
                        <g key={svc.id} transform={`translate(${svc.x - 58}, ${svc.y - 22})`}>
                          <rect
                            width="116"
                            height="44"
                            rx="12"
                            fill={isAffected ? '#ffe4ef' : 'var(--echo-card)'}
                            stroke={isAffected ? '#dc5a72' : 'var(--echo-border)'}
                            strokeWidth="2.5"
                          />
                          <text
                            x="58"
                            y="20"
                            textAnchor="middle"
                            fontSize="11"
                            fontWeight="700"
                            fill={isAffected ? '#24243a' : 'var(--echo-text)'}
                          >
                            {svc.name.slice(0, 16)}
                          </text>
                          <text
                            x="58"
                            y="34"
                            textAnchor="middle"
                            fontSize="9"
                            fill={isAffected ? '#dc5a72' : 'var(--echo-muted)'}
                          >
                            {isAffected ? 'affected' : svc.kind}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                )}
              </EchoWindow>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
