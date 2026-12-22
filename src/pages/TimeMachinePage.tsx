import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Clock,
  GitCommit,
  History,
  Layers,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  RotateCcw,
  ScrollText,
  SkipBack,
  SkipForward,
  Zap,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AppShell } from '../layouts/AppShell';
import { EchoWindow } from '../components/EchoWindow';
import { EchoButton, EchoModal, EmptyState, PastelKpiTile, SeverityText } from '../components/EchoUI';
import { useProjects } from '../contexts/ProjectContext';
import { api, extractErrorMessage } from '../services/api';
import type { Incident, OtelSpan, TimeMachineEventCategory, TimeMachineSnapshot } from '../types/echo';

const CATEGORY_META: Record<TimeMachineEventCategory, { label: string; badge: string }> = {
  deployment: { label: 'Deploy', badge: 'bg-[var(--tint-lavender)]' },
  commit: { label: 'Commit', badge: 'bg-[var(--tint-sky)]' },
  metric: { label: 'Metric', badge: 'bg-[var(--tint-butter)]' },
  log: { label: 'Log', badge: 'bg-[var(--echo-elevated)]' },
  trace: { label: 'OTel Trace', badge: 'bg-[var(--tint-mint)]' },
  incident: { label: 'Incident', badge: 'bg-[var(--tint-blush)]' },
};

const PHASE_BADGE: Record<string, { label: string; cls: string }> = {
  before: { label: 'Before Failure', cls: 'bg-[var(--tint-mint)] text-[var(--echo-text)]' },
  warning: { label: 'Early Warning', cls: 'bg-[var(--tint-butter)] text-[var(--echo-text)]' },
  during: { label: 'During Outage', cls: 'bg-[var(--tint-blush)] text-[#dc5a72] dark:text-[#fda4af]' },
  after: { label: 'Post-Incident', cls: 'bg-[var(--tint-sky)] text-[var(--echo-text)]' },
};

const SPAN_STATUS_COLOR: Record<OtelSpan['status'], string> = {
  OK: '#6ee7b7',
  WARNING: '#fbbf77',
  ERROR: '#fb7185',
};

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function TimeMachinePage() {
  const { activeProjectId, activeProject } = useProjects();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryIncidentId = searchParams.get('incidentId') || '';

  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [selectedIncidentId, setSelectedIncidentId] = useState(queryIncidentId);
  const [snapshot, setSnapshot] = useState<TimeMachineSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Replay cursor & playback state
  const [cursorIdx, setCursorIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2 | 4>(1);

  // Filters & span selection
  const [categoryFilter, setCategoryFilter] = useState<'all' | TimeMachineEventCategory>('all');
  const [selectedSpan, setSelectedSpan] = useState<OtelSpan | null>(null);
  const [activeTab, setActiveTab] = useState<'timeline' | 'traces'>('timeline');

  // Ingest OTel Span modal
  const [spanModalOpen, setSpanModalOpen] = useState(false);
  const [spanService, setSpanService] = useState('');
  const [spanOperation, setSpanOperation] = useState('');
  const [spanDuration, setSpanDuration] = useState('480');
  const [spanOffset, setSpanOffset] = useState('60');
  const [spanStatus, setSpanStatus] = useState<OtelSpan['status']>('ERROR');
  const [spanKind, setSpanKind] = useState<OtelSpan['kind']>('CLIENT');
  const [ingesting, setIngesting] = useState(false);

  const loadIncidents = useCallback(async () => {
    try {
      const res = await api.get<{ incidents: Incident[] }>('/incidents', {
        params: { projectId: activeProjectId || 'all' },
      });
      setIncidents(res.data.incidents);
      setSelectedIncidentId((cur) => {
        if (queryIncidentId && res.data.incidents.some((i) => i.id === queryIncidentId)) {
          return queryIncidentId;
        }
        if (cur && res.data.incidents.some((i) => i.id === cur)) {
          return cur;
        }
        return res.data.incidents[0]?.id || '';
      });
    } catch (err) {
      setError(extractErrorMessage(err, 'Unable to load incidents for Time Machine.'));
    }
  }, [activeProjectId, queryIncidentId]);

  useEffect(() => {
    setSnapshot(null);
    setPlaying(false);
    setError('');
    setNotice('');
    void loadIncidents();
  }, [loadIncidents]);

  const loadSnapshot = useCallback(
    async (incidentId: string, refresh = false) => {
      if (!incidentId) {
        setSnapshot(null);
        return;
      }
      setLoading(true);
      setError('');
      try {
        const res = await api.get<{ snapshot: TimeMachineSnapshot }>('/time-machine/reconstruct', {
          params: {
            incidentId,
            projectId: activeProjectId || 'all',
            refresh: refresh ? 'true' : undefined,
          },
        });
        const snap = res.data.snapshot;
        setSnapshot(snap);
        setSelectedSpan(snap.traces[0] || null);
        // Start replay cursor at earliest warning if found, otherwise midpoint
        const warnIdx = snap.events.findIndex((e) => e.isEarliestWarning);
        setCursorIdx(warnIdx >= 0 ? warnIdx : 0);
        setPlaying(false);
      } catch (err) {
        setSnapshot(null);
        setError(extractErrorMessage(err, 'Unable to reconstruct incident timeline.'));
      } finally {
        setLoading(false);
      }
    },
    [activeProjectId]
  );

  useEffect(() => {
    if (selectedIncidentId) {
      void loadSnapshot(selectedIncidentId);
    } else {
      setSnapshot(null);
    }
  }, [selectedIncidentId, loadSnapshot]);

  // Playback timer
  useEffect(() => {
    if (!playing || !snapshot || snapshot.events.length === 0) return;
    const intervalMs = Math.round(1400 / speed);
    const timer = setInterval(() => {
      setCursorIdx((prev) => {
        if (prev >= snapshot.events.length - 1) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, intervalMs);
    return () => clearInterval(timer);
  }, [playing, speed, snapshot]);

  const handleIncidentChange = (id: string) => {
    setSelectedIncidentId(id);
    if (id) setSearchParams({ incidentId: id });
  };

  const handleJumpEarliestWarning = () => {
    if (!snapshot) return;
    const idx = snapshot.events.findIndex((e) => e.isEarliestWarning);
    if (idx >= 0) {
      setCursorIdx(idx);
      setPlaying(false);
    }
  };

  const handleJumpPeak = () => {
    if (!snapshot) return;
    let peakIdx = 0;
    let bestScore = -1;
    snapshot.events.forEach((e, idx) => {
      const score = e.metricSnapshot.apiLatencyMs + e.metricSnapshot.dbLatencyMs * 1.3 + e.metricSnapshot.errorRatePct * 50;
      if (score > bestScore) {
        bestScore = score;
        peakIdx = idx;
      }
    });
    setCursorIdx(peakIdx);
    setPlaying(false);
  };

  const handleIngestSpan = async (e: FormEvent) => {
    e.preventDefault();
    if (!snapshot || !spanOperation.trim() || ingesting) return;
    setIngesting(true);
    setError('');
    setNotice('');
    try {
      const rootSpan = snapshot.traces[0];
      await api.post('/time-machine/ingest-spans', {
        projectId: snapshot.project.id,
        incidentId: snapshot.incident.id,
        spans: [
          {
            traceId: rootSpan?.traceId || undefined,
            parentSpanId: rootSpan?.spanId || undefined,
            serviceName: spanService.trim() || snapshot.incident.serviceName,
            operation: spanOperation.trim(),
            kind: spanKind,
            startOffsetMs: Number(spanOffset) || 0,
            durationMs: Number(spanDuration) || 240,
            status: spanStatus,
            attributes: {
              'incident.id': snapshot.incident.id,
              'otel.ingested_via': 'ui',
            },
          },
        ],
      });
      setSpanModalOpen(false);
      setSpanOperation('');
      setSpanService('');
      setActiveTab('traces');
      setNotice('OpenTelemetry span ingested and timeline re-indexed.');
      await loadSnapshot(snapshot.incident.id, true);
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to ingest OpenTelemetry span.'));
    } finally {
      setIngesting(false);
    }
  };

  const currentEvent = snapshot?.events[cursorIdx] || null;
  const earliestWarnIdx = useMemo(
    () => (snapshot ? snapshot.events.findIndex((e) => e.isEarliestWarning) : -1),
    [snapshot]
  );

  const filteredEvents = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.events
      .map((ev, idx) => ({ ev, idx }))
      .filter(({ ev }) => categoryFilter === 'all' || ev.category === categoryFilter);
  }, [snapshot, categoryFilter]);

  const totalTraceDuration = useMemo(() => {
    if (!snapshot || snapshot.traces.length === 0) return 100;
    return Math.max(...snapshot.traces.map((s) => s.startOffsetMs + s.durationMs), 100);
  }, [snapshot]);

  return (
    <AppShell
      title="Incident Time Machine"
      subtitle="Replay timestamped logs, metrics, deployments, and OpenTelemetry traces leading up to an outage"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Select incident to replay"
            value={selectedIncidentId}
            onChange={(e) => handleIncidentChange(e.target.value)}
            className="echo-input px-3 py-1.5 text-xs font-semibold max-w-[260px]"
          >
            {incidents.length === 0 && <option value="">No incidents yet</option>}
            {incidents.map((inc) => (
              <option key={inc.id} value={inc.id}>
                [{inc.severity.toUpperCase()}] {inc.title}
              </option>
            ))}
          </select>
          <EchoButton
            size="sm"
            variant="secondary"
            disabled={!snapshot || loading}
            onClick={() => setSpanModalOpen(true)}
          >
            <Plus className="w-3.5 h-3.5" /> Ingest Trace Span
          </EchoButton>
          <EchoButton
            size="sm"
            variant="ghost"
            disabled={!selectedIncidentId || loading}
            onClick={() => void loadSnapshot(selectedIncidentId, true)}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Rebuild
          </EchoButton>
        </div>
      }
    >
      {notice && (
        <div className="echo-window-sm bg-[var(--tint-mint)] px-4 py-2.5 text-xs font-semibold text-[var(--echo-text)]">
          {notice}
        </div>
      )}
      {error && (
        <div className="echo-window-sm bg-[var(--tint-blush)] px-4 py-2.5 text-xs font-semibold text-[#dc5a72]">
          {error}
        </div>
      )}

      {!loading && incidents.length === 0 ? (
        <EmptyState
          title={`No incidents to replay for ${activeProject?.name || 'this project'}`}
          description="Log an incident or scan your connected GitHub repository first, then return here to replay its timeline."
          action={
            <Link to="/incidents">
              <EchoButton size="sm">Go to Incidents</EchoButton>
            </Link>
          }
        />
      ) : loading && !snapshot ? (
        <div className="echo-window p-10 text-center text-sm font-semibold text-[var(--echo-muted)]">
          Reconstructing incident state, logs, metrics, and trace waterfall...
        </div>
      ) : snapshot ? (
        <div className="space-y-5">
          {/* Summary KPI Row */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <PastelKpiTile
              label="Events Replayed"
              value={snapshot.windowMeta.totalEvents}
              subtext={`${snapshot.windowMeta.logCount} logs · ${snapshot.windowMeta.metricCount} metrics · ${snapshot.windowMeta.deployCount} deploys`}
              tone="sky"
              icon={<History className="w-4 h-4" />}
            />
            <PastelKpiTile
              label="Earliest Lead Time"
              value={`${snapshot.warningLeadMinutes}m`}
              subtext={snapshot.earliestWarning ? `${snapshot.earliestWarning.serviceName} warned first` : 'No early drift'}
              tone="butter"
              icon={<Clock className="w-4 h-4" />}
            />
            <PastelKpiTile
              label="Trace Spans"
              value={snapshot.windowMeta.traceCount}
              subtext={`${new Set(snapshot.traces.map((t) => t.serviceName)).size} services in waterfall`}
              tone="mint"
              icon={<Layers className="w-4 h-4" />}
            />
            <PastelKpiTile
              label="Peak Error Rate"
              value={`${snapshot.failedState.metrics.errorRatePct}%`}
              subtext={`vs ${snapshot.healthyState.metrics.errorRatePct}% healthy baseline`}
              tone="blush"
              icon={<Zap className="w-4 h-4" />}
            />
          </div>

          {/* Earliest Observable Warning Signal */}
          {snapshot.earliestWarning && (
            <EchoWindow
              title="Earliest Observable Warning Signal"
              subtitle={`Detected ${snapshot.warningLeadMinutes}m before failure peak`}
              icon={<Activity className="w-4 h-4" />}
              tint="butter"
              headerRight={
                <EchoButton size="sm" variant="primary" onClick={handleJumpEarliestWarning}>
                  Jump to Signal
                </EchoButton>
              }
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                    <span className="font-mono px-2 py-0.5 rounded-lg border-2 border-[var(--echo-border)] bg-[var(--echo-card)]">
                      {snapshot.earliestWarning.relativeLabel}
                    </span>
                    <span className="text-[var(--echo-text)]">{snapshot.earliestWarning.serviceName}</span>
                    <span className="text-[var(--echo-muted)]">· {formatTime(snapshot.earliestWarning.timestamp)}</span>
                  </div>
                  <p className="font-display font-bold text-sm sm:text-base text-[var(--echo-text)] mt-1.5">
                    {snapshot.earliestWarning.title}
                  </p>
                  <p className="text-xs text-[var(--echo-muted)] mt-0.5">{snapshot.earliestWarning.detail}</p>
                </div>
                <div className="grid grid-cols-2 gap-2 shrink-0 text-xs">
                  <div className="echo-window-sm bg-[var(--echo-card)] px-3 py-2 text-center">
                    <div className="text-[10px] uppercase font-bold text-[var(--echo-muted)]">DB Latency</div>
                    <div className="font-mono font-bold tabular-nums">{snapshot.earliestWarning.metricSnapshot.dbLatencyMs}ms</div>
                  </div>
                  <div className="echo-window-sm bg-[var(--echo-card)] px-3 py-2 text-center">
                    <div className="text-[10px] uppercase font-bold text-[var(--echo-muted)]">Pool Used</div>
                    <div className="font-mono font-bold tabular-nums">{snapshot.earliestWarning.metricSnapshot.dbPoolUsedPct}%</div>
                  </div>
                </div>
              </div>
            </EchoWindow>
          )}

          {/* Hero Interactive Replay Scrubber */}
          <EchoWindow
            title="Replay Timeline Scrubber"
            subtitle={currentEvent ? `${currentEvent.relativeLabel} · ${formatTime(currentEvent.timestamp)}` : ''}
            icon={<History className="w-4 h-4" />}
            tint="lavender"
            headerRight={
              currentEvent && (
                <span
                  className={`px-2.5 py-0.5 rounded-lg border-2 border-[var(--echo-border)] text-[11px] font-bold ${
                    PHASE_BADGE[currentEvent.phase]?.cls || 'bg-[var(--echo-card)]'
                  }`}
                >
                  {PHASE_BADGE[currentEvent.phase]?.label || currentEvent.phase}
                </span>
              )
            }
          >
            <div className="space-y-4">
              {/* Scrubber Controls */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <EchoButton
                    size="sm"
                    variant="ghost"
                    disabled={cursorIdx <= 0}
                    onClick={() => {
                      setPlaying(false);
                      setCursorIdx((i) => Math.max(0, i - 1));
                    }}
                    aria-label="Previous event"
                  >
                    <SkipBack className="w-3.5 h-3.5" />
                  </EchoButton>
                  <EchoButton
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      if (cursorIdx >= snapshot.events.length - 1) setCursorIdx(0);
                      setPlaying((p) => !p);
                    }}
                  >
                    {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    {playing ? 'Pause' : 'Replay'}
                  </EchoButton>
                  <EchoButton
                    size="sm"
                    variant="ghost"
                    disabled={cursorIdx >= snapshot.events.length - 1}
                    onClick={() => {
                      setPlaying(false);
                      setCursorIdx((i) => Math.min(snapshot.events.length - 1, i + 1));
                    }}
                    aria-label="Next event"
                  >
                    <SkipForward className="w-3.5 h-3.5" />
                  </EchoButton>
                  <div className="flex items-center gap-1 ml-1">
                    {([1, 2, 4] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setSpeed(s)}
                        className={`px-2 py-1 rounded-lg border-2 border-[var(--echo-border)] text-[11px] font-bold cursor-pointer ${
                          speed === s ? 'bg-[var(--echo-accent)] text-[var(--echo-accent-text)]' : 'bg-[var(--echo-card)]'
                        }`}
                      >
                        {s}x
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <EchoButton size="sm" variant="secondary" onClick={handleJumpEarliestWarning}>
                    First Warning
                  </EchoButton>
                  <EchoButton size="sm" variant="danger" onClick={handleJumpPeak}>
                    Failure Peak
                  </EchoButton>
                  <EchoButton
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setPlaying(false);
                      setCursorIdx(0);
                    }}
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Reset
                  </EchoButton>
                </div>
              </div>

              {/* Timeline Slider with Phase Track */}
              <div className="space-y-1.5">
                <div className="relative pt-3 pb-1">
                  {earliestWarnIdx >= 0 && snapshot.events.length > 1 && (
                    <div
                      title="Earliest Observable Warning"
                      className="absolute top-0 w-2.5 h-2.5 -translate-x-1/2 rounded-full bg-[#d97706] border-[1.5px] border-[var(--echo-border)] pointer-events-none"
                      style={{ left: `${(earliestWarnIdx / (snapshot.events.length - 1)) * 100}%` }}
                    />
                  )}
                  <input
                    type="range"
                    aria-label="Replay timeline cursor"
                    min={0}
                    max={Math.max(0, snapshot.events.length - 1)}
                    value={cursorIdx}
                    onChange={(e) => {
                      setPlaying(false);
                      setCursorIdx(Number(e.target.value));
                    }}
                    className="w-full accent-[var(--echo-accent)] cursor-pointer"
                  />
                </div>
                <div className="flex justify-between text-[11px] font-mono text-[var(--echo-muted)]">
                  <span>{formatTime(snapshot.windowMeta.startTime)} (Healthy)</span>
                  <span>
                    Event {cursorIdx + 1} of {snapshot.events.length}
                  </span>
                  <span>{formatTime(snapshot.windowMeta.endTime)}</span>
                </div>
              </div>

              {/* Current Cursor State Readout */}
              {currentEvent && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-stretch">
                  <div className="lg:col-span-6 echo-window-sm bg-[var(--echo-card)] p-3.5 flex flex-col justify-between">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
                        <span className={`px-2 py-0.5 rounded-md border border-[var(--echo-border)] ${CATEGORY_META[currentEvent.category].badge}`}>
                          {CATEGORY_META[currentEvent.category].label}
                        </span>
                        <span className="font-mono text-[var(--echo-muted)]">{currentEvent.serviceName}</span>
                        {currentEvent.traceId && (
                          <span className="font-mono text-[10px] text-[var(--echo-accent)]">trace: {currentEvent.traceId}</span>
                        )}
                      </div>
                      <h3 className="font-display font-bold text-sm sm:text-base text-[var(--echo-text)] mt-2">
                        {currentEvent.title}
                      </h3>
                      <p className="text-xs text-[var(--echo-muted)] mt-1 leading-relaxed">{currentEvent.detail}</p>
                    </div>
                  </div>
                  <div className="lg:col-span-6 grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {[
                      { label: 'API Latency', value: `${currentEvent.metricSnapshot.apiLatencyMs}ms` },
                      { label: 'DB Latency', value: `${currentEvent.metricSnapshot.dbLatencyMs}ms` },
                      { label: 'Error Rate', value: `${currentEvent.metricSnapshot.errorRatePct}%` },
                      { label: 'DB Pool', value: `${currentEvent.metricSnapshot.dbPoolUsedPct}%` },
                      { label: 'CPU', value: `${currentEvent.metricSnapshot.cpuPct}%` },
                      { label: 'Throughput', value: `${currentEvent.metricSnapshot.requestRateRps} rps` },
                    ].map((tile) => (
                      <div key={tile.label} className="echo-window-sm bg-[var(--echo-card)] p-2.5 text-center">
                        <div className="text-[10px] font-bold uppercase tracking-wide text-[var(--echo-muted)]">{tile.label}</div>
                        <div className="font-mono font-bold text-base tabular-nums text-[var(--echo-text)] mt-0.5">{tile.value}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Synchronized Telemetry Replay Chart */}
              <div className="h-[230px] w-full echo-window-sm bg-[var(--echo-card)] p-3">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={snapshot.metricSeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--echo-border-soft)" />
                    <XAxis dataKey="label" tick={{ fontSize: 10, fill: 'var(--echo-muted)' }} />
                    <YAxis tick={{ fontSize: 10, fill: 'var(--echo-muted)' }} unit="ms" width={48} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--echo-card)',
                        border: '2px solid var(--echo-border)',
                        borderRadius: '12px',
                        fontSize: '12px',
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="apiLatencyMs"
                      name="API Latency (ms)"
                      stroke="#7e5be6"
                      fill="#cbb8f8"
                      fillOpacity={0.35}
                      strokeWidth={2.5}
                    />
                    <Area
                      type="monotone"
                      dataKey="dbLatencyMs"
                      name="DB Latency (ms)"
                      stroke="#d97706"
                      fill="#fbbf77"
                      fillOpacity={0.3}
                      strokeWidth={2}
                    />
                    {earliestWarnIdx >= 0 && snapshot.metricSeries[earliestWarnIdx] && (
                      <ReferenceLine
                        x={snapshot.metricSeries[earliestWarnIdx].label}
                        stroke="#d97706"
                        strokeDasharray="4 4"
                        label={{ value: 'First Warning', position: 'insideTopLeft', fontSize: 10, fill: '#d97706' }}
                      />
                    )}
                    {snapshot.metricSeries[cursorIdx] && (
                      <ReferenceLine
                        x={snapshot.metricSeries[cursorIdx].label}
                        stroke="#dc5a72"
                        strokeWidth={2.5}
                        label={{ value: 'Cursor', position: 'insideTopRight', fontSize: 10, fill: '#dc5a72' }}
                      />
                    )}
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          </EchoWindow>

          {/* Service Event Cascade */}
          <EchoWindow
            title="Reconstructed Service Event Sequence"
            subtitle="Causal propagation order leading into the incident"
            icon={<Layers className="w-4 h-4" />}
            tint="sky"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
              {snapshot.serviceSequence.map((step, idx) => (
                <div key={step.serviceId} className="relative echo-window-sm bg-[var(--echo-card)] p-3.5 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded-md border border-[var(--echo-border)] bg-[var(--tint-lavender)]">
                        Step {step.step} · {step.offsetLabel}
                      </span>
                      <span className="text-[10px] uppercase font-bold text-[var(--echo-muted)]">{step.kind}</span>
                    </div>
                    <h3 className="font-display font-bold text-sm text-[var(--echo-text)] mt-2">{step.serviceName}</h3>
                    <p className="text-[11px] text-[var(--echo-muted)] mt-1 leading-relaxed">{step.summary}</p>
                  </div>
                  <div className="mt-3 pt-2 border-t border-[var(--echo-border-soft)] flex items-center justify-between text-[11px] font-mono">
                    <span>
                      {step.baselineLatencyMs}ms → <strong className="text-[#dc5a72] dark:text-[#fda4af]">{step.peakLatencyMs}ms</strong>
                    </span>
                    <span className="text-[var(--echo-muted)]">{step.errorRatePct}% err</span>
                  </div>
                  {idx < snapshot.serviceSequence.length - 1 && (
                    <ArrowRight className="hidden lg:block w-4 h-4 text-[var(--echo-accent)] absolute -right-3 top-1/2 -translate-y-1/2 z-10 bg-[var(--tint-sky)] rounded-full p-0.5 border border-[var(--echo-border)]" />
                  )}
                </div>
              ))}
            </div>
          </EchoWindow>

          {/* Healthy vs Failed State Comparison */}
          <EchoWindow
            title="Healthy Baseline vs Failed State Comparison"
            subtitle={`Commit ${snapshot.healthyState.commitSha} → ${snapshot.failedState.commitSha}`}
            icon={<GitCommit className="w-4 h-4" />}
            tint="mint"
          >
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b-2 border-[var(--echo-border)] text-left text-[11px] uppercase tracking-wider text-[var(--echo-muted)]">
                    <th className="py-2 pr-4">Metric</th>
                    <th className="py-2 pr-4">Healthy State</th>
                    <th className="py-2 pr-4">Failed State</th>
                    <th className="py-2 pr-4">Change</th>
                    <th className="py-2">Impact</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--echo-border-soft)]">
                  {snapshot.comparison.map((row) => (
                    <tr key={row.key} className="hover:bg-[var(--echo-card)]/60">
                      <td className="py-2.5 pr-4 font-semibold text-[var(--echo-text)]">{row.label}</td>
                      <td className="py-2.5 pr-4 font-mono tabular-nums text-[#239b78] dark:text-[#6ee7b7]">
                        {row.healthyValue}
                        {row.unit}
                      </td>
                      <td className="py-2.5 pr-4 font-mono tabular-nums font-bold text-[#dc5a72] dark:text-[#fda4af]">
                        {row.failedValue}
                        {row.unit}
                      </td>
                      <td className="py-2.5 pr-4 font-mono tabular-nums font-bold">
                        {row.deltaPct > 0 ? `+${row.deltaPct}%` : `${row.deltaPct}%`}
                      </td>
                      <td className="py-2.5">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-md border border-[var(--echo-border)] text-[10px] font-bold capitalize ${
                            row.status === 'critical'
                              ? 'bg-[var(--tint-blush)] text-[#dc5a72] dark:text-[#fda4af]'
                              : row.status === 'degraded'
                              ? 'bg-[var(--tint-butter)] text-[var(--echo-text)]'
                              : 'bg-[var(--tint-mint)] text-[var(--echo-text)]'
                          }`}
                        >
                          {row.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </EchoWindow>

          {/* Event Timeline & OpenTelemetry Trace Waterfall */}
          <EchoWindow
            title={activeTab === 'timeline' ? 'Chronological Event Timeline' : 'OpenTelemetry Distributed Trace Waterfall'}
            subtitle={
              activeTab === 'timeline'
                ? 'Click any event to snap the replay scrubber to that exact moment'
                : `Trace ${snapshot.traces[0]?.traceId || 'n/a'} · Total ${totalTraceDuration}ms`
            }
            icon={activeTab === 'timeline' ? <ScrollText className="w-4 h-4" /> : <Layers className="w-4 h-4" />}
            headerRight={
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setActiveTab('timeline')}
                  className={`px-2.5 py-1 rounded-lg border-2 border-[var(--echo-border)] text-[11px] font-bold cursor-pointer ${
                    activeTab === 'timeline' ? 'bg-[var(--echo-accent)] text-[var(--echo-accent-text)]' : 'bg-[var(--echo-card)]'
                  }`}
                >
                  Events ({snapshot.events.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('traces')}
                  className={`px-2.5 py-1 rounded-lg border-2 border-[var(--echo-border)] text-[11px] font-bold cursor-pointer ${
                    activeTab === 'traces' ? 'bg-[var(--echo-accent)] text-[var(--echo-accent-text)]' : 'bg-[var(--echo-card)]'
                  }`}
                >
                  OTel Traces ({snapshot.traces.length})
                </button>
              </div>
            }
          >
            {activeTab === 'timeline' ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(['all', 'deployment', 'commit', 'metric', 'log', 'trace', 'incident'] as const).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategoryFilter(cat)}
                      className={`px-2.5 py-1 rounded-lg border-2 border-[var(--echo-border)] text-[11px] font-bold cursor-pointer capitalize ${
                        categoryFilter === cat ? 'bg-[var(--echo-accent-soft)] text-[var(--echo-text)]' : 'bg-[var(--echo-card)] text-[var(--echo-muted)]'
                      }`}
                    >
                      {cat === 'all' ? 'All Events' : CATEGORY_META[cat].label}
                    </button>
                  ))}
                </div>
                <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
                  {filteredEvents.map(({ ev, idx }) => {
                    const isActive = idx === cursorIdx;
                    return (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() => {
                          setPlaying(false);
                          setCursorIdx(idx);
                        }}
                        className={`w-full text-left echo-window-sm px-3.5 py-2.5 cursor-pointer transition-colors ${
                          isActive
                            ? 'bg-[var(--tint-lavender)]'
                            : ev.isEarliestWarning
                            ? 'bg-[var(--tint-butter)]'
                            : 'bg-[var(--echo-card)] hover:bg-[var(--echo-elevated)]'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`px-2 py-0.5 rounded-md border border-[var(--echo-border)] font-bold ${CATEGORY_META[ev.category].badge}`}>
                              {CATEGORY_META[ev.category].label}
                            </span>
                            <span className="font-mono font-bold text-[var(--echo-text)]">{ev.relativeLabel}</span>
                            <span className="text-[var(--echo-muted)]">{ev.serviceName}</span>
                            {ev.isEarliestWarning && (
                              <span className="px-2 py-0.5 rounded-md border border-[var(--echo-border)] bg-[var(--echo-card)] font-bold text-[#d97706]">
                                Earliest Warning
                              </span>
                            )}
                          </div>
                          <span className="font-mono text-[10px] text-[var(--echo-muted)]">{formatTime(ev.timestamp)}</span>
                        </div>
                        <div className="font-display font-bold text-xs sm:text-sm text-[var(--echo-text)] mt-1">{ev.title}</div>
                        <div className="text-[11px] text-[var(--echo-muted)] mt-0.5">{ev.detail}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-8 space-y-2">
                  {snapshot.traces.map((span) => {
                    const leftPct = Math.min(95, (span.startOffsetMs / totalTraceDuration) * 100);
                    const widthPct = Math.max(4, Math.min(100 - leftPct, (span.durationMs / totalTraceDuration) * 100));
                    const isRoot = !span.parentSpanId;
                    const active = selectedSpan?.id === span.id;
                    return (
                      <button
                        key={span.id}
                        type="button"
                        onClick={() => setSelectedSpan(span)}
                        className={`w-full text-left echo-window-sm p-2.5 cursor-pointer transition-colors ${
                          active ? 'bg-[var(--tint-lavender)]' : 'bg-[var(--echo-card)] hover:bg-[var(--echo-elevated)]'
                        }`}
                      >
                        <div className={`flex items-center justify-between gap-2 text-xs ${isRoot ? '' : 'pl-4'}`}>
                          <div className="min-w-0 truncate">
                            <span className="font-bold text-[var(--echo-text)]">{span.serviceName}</span>{' '}
                            <span className="font-mono text-[11px] text-[var(--echo-muted)]">{span.operation}</span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 font-mono text-[11px]">
                            <span className="text-[var(--echo-muted)]">{span.kind}</span>
                            <span className="font-bold tabular-nums">{span.durationMs}ms</span>
                          </div>
                        </div>
                        <div className="mt-2 h-4 rounded-md border border-[var(--echo-border)] bg-[var(--echo-elevated)] relative overflow-hidden">
                          <div
                            className="h-full rounded-sm border-r border-[var(--echo-border)]"
                            style={{
                              marginLeft: `${leftPct}%`,
                              width: `${widthPct}%`,
                              backgroundColor: SPAN_STATUS_COLOR[span.status],
                            }}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
                <div className="lg:col-span-4 echo-window-sm bg-[var(--tint-sky)] p-3.5 space-y-2.5">
                  {selectedSpan ? (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-display font-bold text-sm">Span Attributes</span>
                        <span className="font-mono text-[10px] px-2 py-0.5 rounded-md border border-[var(--echo-border)] bg-[var(--echo-card)] font-bold">
                          {selectedSpan.status}
                        </span>
                      </div>
                      <div className="text-xs font-mono space-y-1 text-[var(--echo-text)]">
                        <div>
                          <span className="text-[var(--echo-muted)]">spanId:</span> {selectedSpan.spanId}
                        </div>
                        <div>
                          <span className="text-[var(--echo-muted)]">traceId:</span> {selectedSpan.traceId}
                        </div>
                        <div>
                          <span className="text-[var(--echo-muted)]">service:</span> {selectedSpan.serviceName}
                        </div>
                        <div>
                          <span className="text-[var(--echo-muted)]">offset:</span> +{selectedSpan.startOffsetMs}ms
                        </div>
                        <div>
                          <span className="text-[var(--echo-muted)]">duration:</span> {selectedSpan.durationMs}ms
                        </div>
                        <div>
                          <span className="text-[var(--echo-muted)]">source:</span> {selectedSpan.source}
                        </div>
                      </div>
                      <div className="pt-2 border-t border-[var(--echo-border-soft)] space-y-1">
                        {Object.entries(selectedSpan.attributes).map(([k, v]) => (
                          <div key={k} className="flex items-start justify-between gap-2 text-[11px] font-mono">
                            <span className="text-[var(--echo-muted)] break-all">{k}</span>
                            <span className="font-bold text-right break-all">{String(v)}</span>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : (
                    <div className="text-xs text-[var(--echo-muted)]">Click any waterfall span to inspect its OpenTelemetry attributes.</div>
                  )}
                </div>
              </div>
            )}
          </EchoWindow>

          {/* Action Handoff Footer */}
          <EchoWindow title="Next Investigation Actions" tint="default">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs">
                <SeverityText severity={snapshot.incident.severity} />
                <span className="font-semibold text-[var(--echo-text)]">{snapshot.incident.title}</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link to="/rca">
                  <EchoButton size="sm">Open Root-Cause AI</EchoButton>
                </Link>
                <Link to="/digital-twin">
                  <EchoButton size="sm" variant="secondary">Simulate in Digital Twin</EchoButton>
                </Link>
                <Link to="/code-fix">
                  <EchoButton size="sm" variant="mint">Generate Fix</EchoButton>
                </Link>
              </div>
            </div>
          </EchoWindow>
        </div>
      ) : null}

      <EchoModal open={spanModalOpen} title="Ingest OpenTelemetry Trace Span" onClose={() => setSpanModalOpen(false)}>
        <form onSubmit={handleIngestSpan} className="space-y-3">
          <label className="block text-xs font-semibold space-y-1">
            <span>Service Name</span>
            <input
              value={spanService}
              onChange={(e) => setSpanService(e.target.value)}
              placeholder={snapshot?.incident.serviceName || 'Payment API'}
              className="echo-input w-full px-3 py-2 text-sm"
            />
          </label>
          <label className="block text-xs font-semibold space-y-1">
            <span>Operation Name</span>
            <input
              required
              value={spanOperation}
              onChange={(e) => setSpanOperation(e.target.value)}
              placeholder="SQL SELECT payments WHERE status = 'pending'"
              className="echo-input w-full px-3 py-2 text-sm"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold space-y-1">
              <span>Start Offset (ms)</span>
              <input
                type="number"
                min={0}
                value={spanOffset}
                onChange={(e) => setSpanOffset(e.target.value)}
                className="echo-input w-full px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-semibold space-y-1">
              <span>Duration (ms)</span>
              <input
                type="number"
                min={1}
                value={spanDuration}
                onChange={(e) => setSpanDuration(e.target.value)}
                className="echo-input w-full px-3 py-2 text-sm"
              />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold space-y-1">
              <span>Span Kind</span>
              <select
                value={spanKind}
                onChange={(e) => setSpanKind(e.target.value as OtelSpan['kind'])}
                className="echo-input w-full px-3 py-2 text-sm"
              >
                <option value="SERVER">SERVER</option>
                <option value="CLIENT">CLIENT</option>
                <option value="INTERNAL">INTERNAL</option>
              </select>
            </label>
            <label className="block text-xs font-semibold space-y-1">
              <span>Status</span>
              <select
                value={spanStatus}
                onChange={(e) => setSpanStatus(e.target.value as OtelSpan['status'])}
                className="echo-input w-full px-3 py-2 text-sm"
              >
                <option value="OK">OK</option>
                <option value="WARNING">WARNING</option>
                <option value="ERROR">ERROR</option>
              </select>
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <EchoButton type="button" variant="ghost" onClick={() => setSpanModalOpen(false)}>
              Cancel
            </EchoButton>
            <EchoButton type="submit" disabled={ingesting}>
              <Rocket className="w-3.5 h-3.5" />
              {ingesting ? 'Ingesting...' : 'Ingest Span'}
            </EchoButton>
          </div>
        </form>
      </EchoModal>
    </AppShell>
  );
}
