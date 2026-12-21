import { useCallback, useEffect, useState } from 'react';
import { Bot, CheckCircle2, HelpCircle, Sparkles } from 'lucide-react';
import { AppShell } from '../layouts/AppShell';
import { EchoWindow } from '../components/EchoWindow';
import { EchoButton, EmptyState, SegmentedMeter, SourceBanner } from '../components/EchoUI';
import { api, extractErrorMessage } from '../services/api';
import type { Incident, RootCauseAnalysis, ServiceNode } from '../types/echo';

export function RcaPage() {
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [incidentId, setIncidentId] = useState('');
  const [rcas, setRcas] = useState<RootCauseAnalysis[]>([]);
  const [services, setServices] = useState<ServiceNode[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');

  const loadAll = useCallback(async () => {
    const [incRes, rcaRes] = await Promise.all([
      api.get<{ incidents: Incident[] }>('/incidents'),
      api.get<{ rcas: RootCauseAnalysis[]; services: ServiceNode[] }>('/rca'),
    ]);
    setIncidents(incRes.data.incidents);
    setRcas(rcaRes.data.rcas);
    setServices(rcaRes.data.services);
    setIncidentId((cur) => cur || incRes.data.incidents[0]?.id || '');
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activeRca = rcas.find((r) => r.incidentId === incidentId) || rcas[0] || null;
  const activeInc = incidents.find((i) => i.id === incidentId);
  const graphServices = services.filter((s) => !activeInc || s.projectId === activeInc.projectId);

  const runAnalysis = async () => {
    if (!incidentId) return;
    setRunning(true);
    setError('');
    try {
      const res = await api.post<{ rca: RootCauseAnalysis }>('/rca/analyze', { incidentId });
      setRcas((prev) => [res.data.rca, ...prev]);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setRunning(false);
    }
  };

  return (
    <AppShell
      title="AI Root-Cause Analysis"
      subtitle="Evidence-based investigation separating verified logs/metrics from hypotheses"
    >
      <EchoWindow title="Select Incident to Investigate" icon={<Bot className="w-4 h-4" />} tint="lavender">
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
          <EchoButton onClick={runAnalysis} disabled={running || !incidentId}>
            <Sparkles className="w-4 h-4" />
            {running ? 'Analyzing...' : 'Run Analysis'}
          </EchoButton>
        </div>
        {error && <div className="text-xs font-semibold text-[#dc5a72] mt-2">{error}</div>}
      </EchoWindow>

      {!activeRca ? (
        <EmptyState
          title="No root-cause analysis yet"
          description="Choose an incident above and click Run Analysis to correlate logs, metrics, and dependencies."
        />
      ) : (
        <div className="space-y-5">
          <SourceBanner
            tone={activeRca.analysisSource === 'gemini-api' ? 'info' : 'warning'}
            title={
              activeRca.analysisSource === 'gemini-api'
                ? `Live Gemini AI (${activeRca.modelUsed || 'gemini-helium'})`
                : 'Rule-Based Fallback Analyzer (Non-LLM)'
            }
            detail={
              activeRca.fallbackReason ||
              'Generated directly via server-side Gemini Interactions API from correlated logs and metrics.'
            }
          />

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
              </EchoWindow>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
