import { useCallback, useEffect, useState } from 'react';
import { Boxes, Play } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AppShell } from '../layouts/AppShell';
import { EchoWindow } from '../components/EchoWindow';
import { EchoButton, EmptyState, PastelKpiTile } from '../components/EchoUI';
import { useProjects } from '../contexts/ProjectContext';
import { api, extractErrorMessage } from '../services/api';
import type { ServiceNode, SimulationRun } from '../types/echo';

export function DigitalTwinPage() {
  const { activeProjectId } = useProjects();
  const [services, setServices] = useState<ServiceNode[]>([]);
  const [simulations, setSimulations] = useState<SimulationRun[]>([]);
  const [targetId, setTargetId] = useState('');
  const [scenario, setScenario] = useState<SimulationRun['scenario']>('db_outage');
  const [intensity, setIntensity] = useState(75);
  const [durationSec, setDurationSec] = useState(180);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!activeProjectId) return;
    setError('');
    try {
      const res = await api.get<{ services: ServiceNode[]; simulations: SimulationRun[] }>('/digital-twin', {
        params: { projectId: activeProjectId },
      });
      setServices(res.data.services);
      setSimulations(res.data.simulations);
      setTargetId((cur) => (res.data.services.some((s) => s.id === cur) ? cur : res.data.services[0]?.id || ''));
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }, [activeProjectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const runSim = async () => {
    if (!activeProjectId || !targetId || running) return;
    setRunning(true);
    setError('');
    try {
      const res = await api.post<{ simulation: SimulationRun }>('/digital-twin/simulate', {
        projectId: activeProjectId,
        targetServiceId: targetId,
        scenario,
        intensityPct: intensity,
        durationSec,
      });
      setSimulations((prev) => [res.data.simulation, ...prev]);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setRunning(false);
    }
  };

  const activeSim = simulations[0] || null;

  const impactColor = (impact?: string) => {
    if (impact === 'direct') return { fill: '#fb7185', stroke: '#24243a', text: '#24243a' };
    if (impact === 'cascading') return { fill: '#fbbf77', stroke: '#24243a', text: '#24243a' };
    if (impact === 'degraded') return { fill: '#fde68a', stroke: '#24243a', text: '#24243a' };
    return { fill: 'var(--echo-card)', stroke: 'var(--echo-border)', text: 'var(--echo-text)' };
  };

  const barData = (activeSim?.affectedServices || []).map((s) => ({
    name: s.serviceName.split(' ')[0],
    baseline: s.baselineLatencyMs,
    projected: s.projectedLatencyMs,
  }));

  return (
    <AppShell
      title="Digital Twin Failure Simulator"
      subtitle="Safely rehearse outages, latency spikes, and cascading risk on a virtual architecture model"
    >
      {error && (
        <div className="echo-window-sm bg-[var(--tint-blush)] px-4 py-2.5 text-xs font-semibold text-[#dc5a72]">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <EchoWindow title="Simulation Controls" icon={<Boxes className="w-4 h-4" />} tint="sky" className="lg:col-span-4">
          <div className="space-y-4">
            <label className="block text-xs font-semibold space-y-1">
              <span>Target Service Node</span>
              <select value={targetId} onChange={(e) => setTargetId(e.target.value)} className="echo-input w-full px-3 py-2 text-sm">
                {services.map((s) => (
                  <option key={s.id} value={s.id}>{s.name} ({s.kind})</option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-semibold space-y-1">
              <span>Failure Scenario</span>
              <select value={scenario} onChange={(e) => setScenario(e.target.value as SimulationRun['scenario'])} className="echo-input w-full px-3 py-2 text-sm">
                <option value="db_outage">Database Outage</option>
                <option value="api_latency">API Latency Spike</option>
                <option value="server_overload">Server Overload (CPU/RAM)</option>
                <option value="service_unavailable">Service Unavailability</option>
                <option value="cache_stampede">Cache Stampede</option>
              </select>
            </label>
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-bold">
                <span>Fault Intensity</span>
                <span className="font-mono tabular-nums">{intensity}%</span>
              </div>
              <input type="range" min={15} max={100} value={intensity} onChange={(e) => setIntensity(Number(e.target.value))} className="echo-slider" />
            </div>
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-bold">
                <span>Duration</span>
                <span className="font-mono tabular-nums">{durationSec}s</span>
              </div>
              <input type="range" min={60} max={600} step={30} value={durationSec} onChange={(e) => setDurationSec(Number(e.target.value))} className="echo-slider" />
            </div>
            <EchoButton onClick={runSim} disabled={running || !targetId} className="w-full">
              <Play className="w-4 h-4" />
              {running ? 'Simulating...' : 'Run Virtual Simulation'}
            </EchoButton>
          </div>
        </EchoWindow>

        <EchoWindow title="Virtual Dependency Graph & Blast Radius" tint="default" className="lg:col-span-8">
          {services.length === 0 ? (
            <EmptyState
              title="No modeled services yet"
              description="Connect a GitHub repository and scan it from Root-Cause AI to populate service nodes for this project."
            />
          ) : (
            <svg viewBox="0 0 800 300" className="w-full h-auto bg-[var(--echo-elevated)]/40 rounded-2xl border-2 border-[var(--echo-border)]">
              {services.flatMap((svc) =>
                svc.dependencies.map((depId) => {
                  const target = services.find((t) => t.id === depId);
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
              {services.map((svc) => {
                const simRow = activeSim?.affectedServices.find((a) => a.serviceId === svc.id);
                const isTarget = svc.id === targetId;
                const colors = impactColor(simRow?.impactLevel);
                return (
                  <g key={svc.id} transform={`translate(${svc.x - 62}, ${svc.y - 25})`} onClick={() => setTargetId(svc.id)} className="cursor-pointer">
                    <rect
                      width="124"
                      height="50"
                      rx="14"
                      fill={colors.fill}
                      stroke={isTarget ? 'var(--echo-accent)' : colors.stroke}
                      strokeWidth={isTarget ? '3.5' : '2.2'}
                    />
                    <text x="62" y="22" textAnchor="middle" fontSize="11" fontWeight="700" fill={colors.text}>
                      {svc.name.slice(0, 17)}
                    </text>
                    <text x="62" y="38" textAnchor="middle" fontSize="9.5" fill={colors.text}>
                      {simRow ? `${simRow.impactLevel} · ${simRow.projectedLatencyMs}ms` : `${svc.kind} · ${svc.avgLatencyMs}ms`}
                    </text>
                  </g>
                );
              })}
            </svg>
          )}

          {activeSim && (
            <div className="mt-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <PastelKpiTile label="Blast Radius" value={`${activeSim.blastRadiusPct}%`} subtext="of modeled services" tone="blush" />
                <PastelKpiTile label="Predicted Downtime" value={`${activeSim.predictedDowntimeMin}m`} subtext={`over ${activeSim.durationSec}s window`} tone="butter" />
                <PastelKpiTile label="Target Node" value={activeSim.targetServiceName.split(' ')[0]} subtext={activeSim.scenario.replace('_', ' ')} tone="sky" />
              </div>
              <p className="text-xs font-semibold text-[var(--echo-text)]">{activeSim.summary}</p>
            </div>
          )}
        </EchoWindow>
      </div>

      {activeSim && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <EchoWindow title="Baseline vs Projected Latency" className="lg:col-span-6">
            <div className="h-[240px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={barData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--echo-border-soft)" />
                  <XAxis dataKey="name" tick={{ fontSize: 10, fill: 'var(--echo-muted)' }} />
                  <YAxis tick={{ fontSize: 10, fill: 'var(--echo-muted)' }} unit="ms" />
                  <Tooltip contentStyle={{ backgroundColor: 'var(--echo-card)', border: '2px solid var(--echo-border)', borderRadius: '12px', fontSize: '12px' }} />
                  <Bar dataKey="baseline" name="Baseline ms" fill="#6ee7b7" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="projected" name="Projected ms" fill="#fb7185" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </EchoWindow>

          <EchoWindow title="Service Impact & Recommendations" tint="mint" className="lg:col-span-6">
            <div className="overflow-x-auto max-h-[170px]">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--echo-border-soft)] text-[var(--echo-muted)]">
                    <th className="py-1.5 pr-2">Service</th>
                    <th className="py-1.5 px-2">Impact</th>
                    <th className="py-1.5 px-2 text-right">Latency</th>
                    <th className="py-1.5 pl-2 text-right">Err %</th>
                  </tr>
                </thead>
                <tbody>
                  {activeSim.affectedServices.map((row) => (
                    <tr key={row.serviceId} className="border-b border-[var(--echo-border-soft)]/50">
                      <td className="py-1.5 pr-2 font-semibold">{row.serviceName}</td>
                      <td className="py-1.5 px-2 capitalize">{row.impactLevel}</td>
                      <td className="py-1.5 px-2 text-right font-mono tabular-nums">{row.projectedLatencyMs}ms</td>
                      <td className="py-1.5 pl-2 text-right font-mono tabular-nums">{row.projectedErrorPct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="mt-3 pt-3 border-t border-[var(--echo-border-soft)] space-y-1 text-[11px] text-[var(--echo-text)] list-disc pl-4">
              {activeSim.recommendations.map((rec, i) => (
                <li key={i}>{rec}</li>
              ))}
            </ul>
          </EchoWindow>
        </div>
      )}
    </AppShell>
  );
}
