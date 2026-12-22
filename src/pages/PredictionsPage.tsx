import { useCallback, useEffect, useState } from 'react';
import { BrainCircuit, RefreshCw } from 'lucide-react';
import {
  Area,
  ComposedChart,
  CartesianGrid,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AppShell } from '../layouts/AppShell';
import { EchoWindow } from '../components/EchoWindow';
import { EchoButton, PastelKpiTile, SegmentedMeter } from '../components/EchoUI';
import { useProjects } from '../contexts/ProjectContext';
import { api, extractErrorMessage } from '../services/api';
import type { PredictionSnapshot } from '../types/echo';

export function PredictionsPage() {
  const { activeProject, activeProjectId } = useProjects();
  const [prediction, setPrediction] = useState<PredictionSnapshot | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!activeProjectId) return;
    setError('');
    try {
      const res = await api.get<{ prediction: PredictionSnapshot }>('/predictions', {
        params: { projectId: activeProjectId },
      });
      setPrediction(res.data.prediction);
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }, [activeProjectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const runFresh = async () => {
    if (!activeProjectId || running) return;
    setRunning(true);
    setError('');
    try {
      const res = await api.post<{ prediction: PredictionSnapshot }>('/predictions/run', {
        projectId: activeProjectId,
      });
      setPrediction(res.data.prediction);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setRunning(false);
    }
  };

  return (
    <AppShell
      title="Before-the-Bug Prediction Engine"
      subtitle="Real Isolation Forest + EWMA trend regression scoring on recent telemetry windows"
      actions={
        <EchoButton onClick={runFresh} disabled={running}>
          <RefreshCw className={`w-4 h-4 ${running ? 'animate-spin' : ''}`} />
          {running ? 'Scoring...' : 'Re-Run ML Forecast'}
        </EchoButton>
      }
    >
      {error && (
        <div className="echo-window-sm bg-[var(--tint-blush)] px-4 py-2.5 text-xs font-semibold text-[#dc5a72]">
          {error}
        </div>
      )}

      {prediction && (
        <div className="space-y-5">
          <EchoWindow
            title={prediction.modelName}
            subtitle={`${activeProject?.repoFullName || activeProject?.name || 'Active project'} · ${prediction.sampleSize} samples analyzed`}
            icon={<BrainCircuit className="w-4 h-4" />}
            tint="butter"
          >
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 mb-4">
              <PastelKpiTile
                label="Failure Risk"
                value={`${prediction.riskScore}%`}
                subtext={`level: ${prediction.riskLevel}`}
                tone={prediction.riskScore >= 70 ? 'blush' : prediction.riskScore >= 45 ? 'butter' : 'mint'}
              />
              <PastelKpiTile
                label="Confidence"
                value={`${prediction.confidencePct}%`}
                subtext={`range ${prediction.uncertaintyRange[0]}–${prediction.uncertaintyRange[1]}%`}
                tone="sky"
              />
              <PastelKpiTile
                label="Anomalies"
                value={prediction.anomalyCount}
                subtext="points >= 0.60 score"
                tone="lavender"
              />
              <PastelKpiTile
                label="Horizon"
                value={`${prediction.horizonMinutes}m`}
                subtext="forward trend window"
                tone="mint"
              />
            </div>

            <SegmentedMeter
              label="Composite Failure Risk Score"
              valuePct={prediction.riskScore}
              tone={prediction.riskScore >= 72 ? 'critical' : prediction.riskScore >= 52 ? 'warning' : 'mint'}
            />
          </EchoWindow>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <EchoWindow title="Predicted Latency & Risk Band" subtitle="actual + 60m projection" className="lg:col-span-7">
              <div className="h-[270px]">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={prediction.forecastSeries} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--echo-border-soft)" />
                    <XAxis dataKey="step" tick={{ fontSize: 10, fill: 'var(--echo-muted)' }} />
                    <YAxis tick={{ fontSize: 10, fill: 'var(--echo-muted)' }} unit="ms" />
                    <Tooltip contentStyle={{ backgroundColor: 'var(--echo-card)', border: '2px solid var(--echo-border)', borderRadius: '12px', fontSize: '12px' }} />
                    <Area type="monotone" dataKey="riskBandHigh" name="Upper Band" stroke="none" fill="#fbbf77" fillOpacity={0.22} />
                    <Line type="monotone" dataKey="actualLatency" name="Actual ms" stroke="#438deb" strokeWidth={2.5} dot={{ r: 3 }} />
                    <Line type="monotone" dataKey="predictedLatency" name="EWMA / Forecast ms" stroke="#ec4899" strokeWidth={2.5} strokeDasharray="5 4" dot={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </EchoWindow>

            <EchoWindow title="Preventive Actions" tint="mint" className="lg:col-span-5">
              <ul className="space-y-2.5 text-xs text-[var(--echo-text)]">
                {prediction.preventiveActions.map((act, i) => (
                  <li key={i} className="echo-window-sm bg-[var(--echo-card)] p-3 leading-relaxed">
                    {act}
                  </li>
                ))}
              </ul>
            </EchoWindow>
          </div>

          <EchoWindow title="Contributing Feature Signals" subtitle="explainable attribution">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b-2 border-[var(--echo-border-soft)] text-[var(--echo-muted)]">
                    <th className="py-2 pr-3">Metric Signal</th>
                    <th className="py-2 px-2 text-right">Current EWMA</th>
                    <th className="py-2 px-2 text-right">Baseline</th>
                    <th className="py-2 px-2 text-right">Trend / step</th>
                    <th className="py-2 px-2 text-right">Z-Score</th>
                    <th className="py-2 pl-2 text-right">Risk Share</th>
                  </tr>
                </thead>
                <tbody>
                  {prediction.signals.map((sig) => (
                    <tr key={sig.metric} className="border-b border-[var(--echo-border-soft)]/60">
                      <td className="py-2.5 pr-3 font-semibold">{sig.metric}</td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums">{sig.currentValue} {sig.unit}</td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[var(--echo-muted)]">{sig.baselineValue} {sig.unit}</td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums">{sig.trendPerStep > 0 ? `+${sig.trendPerStep}` : sig.trendPerStep}</td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums">{sig.zScore}</td>
                      <td className="py-2.5 pl-2 text-right font-bold tabular-nums">{sig.contributionPct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </EchoWindow>
        </div>
      )}
    </AppShell>
  );
}
