import crypto from 'node:crypto';
import { db } from '../db.ts';
import type {
  Incident,
  MetricPoint,
  OtelSpan,
  ServiceNode,
  StateComparisonMetric,
  TimeMachineEvent,
  TimeMachineEventPhase,
  TimeMachineMetricSnapshot,
  TimeMachineServiceStep,
  TimeMachineSnapshot,
} from '../types.ts';

interface CachedReplay {
  snapshot: TimeMachineSnapshot;
  expiresAt: number;
}

const replayCache = new Map<string, CachedReplay>();
const CACHE_TTL_MS = 20_000;

export function invalidateTimeMachineCache(projectId?: string): void {
  if (!projectId) {
    replayCache.clear();
    return;
  }
  for (const key of replayCache.keys()) {
    if (key.startsWith(`${projectId}:`)) {
      replayCache.delete(key);
    }
  }
}

function formatClock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function formatRelative(targetMs: number, anchorMs: number): string {
  const diffSec = Math.round((targetMs - anchorMs) / 1000);
  const absSec = Math.abs(diffSec);
  const mins = Math.floor(absSec / 60);
  const secs = absSec % 60;
  const sign = diffSec < 0 ? '-' : diffSec > 0 ? '+' : '';
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    return `T${sign}${hrs}h ${mins % 60}m`;
  }
  if (mins === 0) return `T${sign}${secs}s`;
  return `T${sign}${mins}m`;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function toSnapshot(metric: MetricPoint, poolBoost = 0): TimeMachineMetricSnapshot {
  const poolBase = clamp(Math.round((metric.dbLatencyMs / 180) * 68 + poolBoost), 14, 100);
  return {
    cpuPct: Number(metric.cpuPct.toFixed(1)),
    memoryPct: Number(metric.memoryPct.toFixed(1)),
    apiLatencyMs: Math.round(metric.apiLatencyMs),
    dbLatencyMs: Math.round(metric.dbLatencyMs),
    errorRatePct: Number(metric.errorRatePct.toFixed(2)),
    requestRateRps: Math.round(metric.requestRateRps),
    dbPoolUsedPct: poolBase,
  };
}

function pickNearestMetric(metrics: MetricPoint[], tsMs: number): MetricPoint | null {
  if (!metrics.length) return null;
  let best = metrics[0];
  let bestDiff = Math.abs(new Date(best.timestamp).getTime() - tsMs);
  for (let i = 1; i < metrics.length; i++) {
    const diff = Math.abs(new Date(metrics[i].timestamp).getTime() - tsMs);
    if (diff < bestDiff) {
      best = metrics[i];
      bestDiff = diff;
    }
  }
  return best;
}

function synthesizeBaselineSeries(incident: Incident, services: ServiceNode[]): MetricPoint[] {
  const anchorMs = new Date(incident.createdAt).getTime();
  const baseService = services.find((s) => s.id === incident.serviceId) || services[0];
  const baseLat = baseService ? Math.max(40, Math.round(baseService.avgLatencyMs * 0.6)) : 75;
  const severityMult =
    incident.severity === 'critical' ? 3.2 : incident.severity === 'high' ? 2.4 : incident.severity === 'medium' ? 1.7 : 1.3;

  const series: MetricPoint[] = [];
  for (let i = -8; i <= 3; i++) {
    const t = new Date(anchorMs + i * 3 * 60_000).toISOString();
    const pressure = i < -3 ? 0 : i <= 0 ? (i + 3) / 3 : Math.max(0.25, 1 - i * 0.22);
    series.push({
      id: `syn_${incident.id}_${i}`,
      projectId: incident.projectId,
      timestamp: t,
      cpuPct: Number(clamp(34 + pressure * 34 * (severityMult / 2.2), 16, 97).toFixed(1)),
      memoryPct: Number(clamp(48 + pressure * 28, 30, 95).toFixed(1)),
      apiLatencyMs: Math.round(baseLat + pressure * 190 * severityMult * 0.6),
      dbLatencyMs: Math.round(baseLat * 0.35 + pressure * 115 * severityMult * 0.6),
      requestRateRps: Math.round(460 + pressure * 360),
      errorRatePct: Number(clamp(0.18 + pressure * 2.4 * severityMult, 0.1, 22).toFixed(2)),
      uptimePct: Number(clamp(99.98 - (pressure > 0.6 ? 0.65 : 0), 96, 99.99).toFixed(2)),
      source: 'simulated',
      scenario: pressure > 0.35 ? 'incident_window' : 'healthy_baseline',
    });
  }
  return series;
}

function buildTraceWaterfall(
  incident: Incident,
  services: ServiceNode[],
  anchorMs: number,
  failedMetrics: TimeMachineMetricSnapshot,
  commitSha: string,
  repoFullName?: string
): OtelSpan[] {
  const persisted = (db.data.spans || []).filter(
    (s) => s.projectId === incident.projectId && (!s.incidentId || s.incidentId === incident.id)
  );
  if (persisted.length > 0) {
    return [...persisted].sort((a, b) => a.startOffsetMs - b.startOffsetMs);
  }

  const traceId = `tr_${crypto.createHash('sha1').update(`${incident.id}:${incident.projectId}`).digest('hex').slice(0, 12)}`;
  const primarySvc = services.find((s) => s.id === incident.serviceId) || services[0];
  const dbSvc = services.find((s) => s.kind === 'database');
  const cacheSvc = services.find((s) => s.kind === 'cache');
  const gatewaySvc = services.find((s) => s.kind === 'gateway');
  const workerSvc = services.find((s) => s.kind === 'worker');

  const rootServiceName = gatewaySvc?.name || primarySvc?.name || 'Ingress Gateway';
  const rootServiceId = gatewaySvc?.id || primarySvc?.id || 'svc_root';
  const totalDur = Math.max(420, failedMetrics.apiLatencyMs + 280);
  const rootSpanId = `sp_${incident.id}_root`;

  const spans: OtelSpan[] = [
    {
      id: `otel_${incident.id}_1`,
      projectId: incident.projectId,
      incidentId: incident.id,
      traceId,
      spanId: rootSpanId,
      serviceId: rootServiceId,
      serviceName: rootServiceName,
      operation: `POST /api/${(incident.tags[0] || 'request').toLowerCase()}`,
      kind: 'SERVER',
      timestamp: new Date(anchorMs).toISOString(),
      startOffsetMs: 0,
      durationMs: totalDur,
      status: incident.severity === 'low' ? 'WARNING' : 'ERROR',
      attributes: {
        'http.method': 'POST',
        'http.status_code': incident.severity === 'low' ? 429 : 503,
        'service.version': gatewaySvc?.version || primarySvc?.version || '1.0.0',
        'repo.name': repoFullName || incident.serviceName,
        'repo.commit': commitSha,
      },
      source: 'reconstructed',
    },
  ];

  const apiSpanId = `sp_${incident.id}_api`;
  const apiStart = 18;
  const apiDur = Math.max(300, totalDur - 36);
  spans.push({
    id: `otel_${incident.id}_2`,
    projectId: incident.projectId,
    incidentId: incident.id,
    traceId,
    spanId: apiSpanId,
    parentSpanId: rootSpanId,
    serviceId: primarySvc?.id || 'svc_api',
    serviceName: primarySvc?.name || incident.serviceName,
    operation: `${primarySvc?.name || 'Service'}.handleRequest`,
    kind: 'SERVER',
    timestamp: new Date(anchorMs + apiStart).toISOString(),
    startOffsetMs: apiStart,
    durationMs: apiDur,
    status: incident.severity === 'low' ? 'WARNING' : 'ERROR',
    attributes: {
      'error.count': incident.errorCount,
      'incident.id': incident.id,
      'http.retry_count': incident.severity === 'critical' ? 2 : 1,
      'cpu.utilization_pct': failedMetrics.cpuPct,
    },
    source: 'reconstructed',
  });

  if (cacheSvc) {
    spans.push({
      id: `otel_${incident.id}_cache`,
      projectId: incident.projectId,
      incidentId: incident.id,
      traceId,
      spanId: `sp_${incident.id}_cache`,
      parentSpanId: apiSpanId,
      serviceId: cacheSvc.id,
      serviceName: cacheSvc.name,
      operation: 'CACHE.GET session_state',
      kind: 'CLIENT',
      timestamp: new Date(anchorMs + 34).toISOString(),
      startOffsetMs: 34,
      durationMs: Math.max(12, Math.min(88, Math.round(cacheSvc.avgLatencyMs * 1.6))),
      status: cacheSvc.avgLatencyMs > 40 ? 'WARNING' : 'OK',
      attributes: {
        'db.system': 'redis',
        'cache.hit': false,
        'cache.cluster': cacheSvc.name,
      },
      source: 'reconstructed',
    });
  }

  const dbStart = cacheSvc ? 72 : 48;
  const dbDur = Math.max(180, Math.round(failedMetrics.dbLatencyMs * 1.9));
  spans.push({
    id: `otel_${incident.id}_db`,
    projectId: incident.projectId,
    incidentId: incident.id,
    traceId,
    spanId: `sp_${incident.id}_db`,
    parentSpanId: apiSpanId,
    serviceId: dbSvc?.id || primarySvc?.id || 'svc_db',
    serviceName: dbSvc?.name || 'Primary Data Store',
    operation: dbSvc ? 'SQL SELECT orders (pool acquire)' : 'upstream.dependency.call',
    kind: 'CLIENT',
    timestamp: new Date(anchorMs + dbStart).toISOString(),
    startOffsetMs: dbStart,
    durationMs: Math.min(totalDur - dbStart - 12, dbDur),
    status: 'ERROR',
    attributes: {
      'db.system': dbSvc ? 'postgresql' : 'http',
      'db.pool.used_pct': failedMetrics.dbPoolUsedPct,
      'db.latency_ms': failedMetrics.dbLatencyMs,
      'error.type': failedMetrics.dbPoolUsedPct >= 85 ? 'DB_POOL_TIMEOUT' : 'SLOW_QUERY_TIMEOUT',
    },
    source: 'reconstructed',
  });

  if (workerSvc) {
    const wStart = Math.min(totalDur - 90, dbStart + 65);
    spans.push({
      id: `otel_${incident.id}_worker`,
      projectId: incident.projectId,
      incidentId: incident.id,
      traceId,
      spanId: `sp_${incident.id}_worker`,
      parentSpanId: apiSpanId,
      serviceId: workerSvc.id,
      serviceName: workerSvc.name,
      operation: `${workerSvc.name}.enqueueFallback`,
      kind: 'INTERNAL',
      timestamp: new Date(anchorMs + wStart).toISOString(),
      startOffsetMs: wStart,
      durationMs: Math.max(45, Math.min(180, totalDur - wStart - 10)),
      status: 'WARNING',
      attributes: {
        'messaging.system': 'queue',
        'worker.memory_pct': failedMetrics.memoryPct,
      },
      source: 'reconstructed',
    });
  }

  return spans;
}

function buildComparison(
  healthy: TimeMachineMetricSnapshot,
  failed: TimeMachineMetricSnapshot
): StateComparisonMetric[] {
  const defs: Array<{ key: keyof TimeMachineMetricSnapshot; label: string; unit: string; warnPct: number; critPct: number }> = [
    { key: 'apiLatencyMs', label: 'API Latency (p95)', unit: 'ms', warnPct: 25, critPct: 75 },
    { key: 'dbLatencyMs', label: 'Database Latency', unit: 'ms', warnPct: 25, critPct: 80 },
    { key: 'errorRatePct', label: 'Error Rate', unit: '%', warnPct: 50, critPct: 150 },
    { key: 'dbPoolUsedPct', label: 'DB Pool Saturation', unit: '%', warnPct: 20, critPct: 45 },
    { key: 'cpuPct', label: 'CPU Utilization', unit: '%', warnPct: 20, critPct: 45 },
    { key: 'memoryPct', label: 'Memory Utilization', unit: '%', warnPct: 12, critPct: 25 },
    { key: 'requestRateRps', label: 'Request Throughput', unit: 'rps', warnPct: 35, critPct: 70 },
  ];

  return defs.map((d) => {
    const hVal = healthy[d.key];
    const fVal = failed[d.key];
    const deltaPct = hVal === 0 ? 0 : Math.round(((fVal - hVal) / hVal) * 100);
    let status: StateComparisonMetric['status'] = 'stable';
    if (d.key === 'requestRateRps') {
      if (Math.abs(deltaPct) >= d.critPct) status = 'degraded';
      else if (deltaPct > 15) status = 'degraded';
    } else if (deltaPct >= d.critPct) {
      status = 'critical';
    } else if (deltaPct >= d.warnPct) {
      status = 'degraded';
    } else if (deltaPct <= -5) {
      status = 'improved';
    }
    return {
      key: d.key,
      label: d.label,
      unit: d.unit,
      healthyValue: Number(hVal),
      failedValue: Number(fVal),
      deltaPct,
      status,
    };
  });
}

function buildServiceSequence(
  incident: Incident,
  services: ServiceNode[],
  healthy: TimeMachineMetricSnapshot,
  failed: TimeMachineMetricSnapshot
): TimeMachineServiceStep[] {
  const ordered: ServiceNode[] = [];
  const dbNode = services.find((s) => s.kind === 'database');
  const cacheNode = services.find((s) => s.kind === 'cache');
  const targetNode = services.find((s) => s.id === incident.serviceId);
  const gwNode = services.find((s) => s.kind === 'gateway');
  const feNode = services.find((s) => s.kind === 'frontend');

  for (const node of [dbNode, cacheNode, targetNode, gwNode, feNode, ...services]) {
    if (node && !ordered.some((o) => o.id === node.id)) {
      ordered.push(node);
    }
    if (ordered.length >= 4) break;
  }

  return ordered.map((node, idx) => {
    const isDb = node.kind === 'database';
    const isTarget = node.id === incident.serviceId;
    const baseline = isDb ? Math.max(12, Math.round(healthy.dbLatencyMs)) : Math.max(14, Math.round(node.avgLatencyMs * 0.65));
    const peak = isDb
      ? Math.max(baseline + 40, Math.round(failed.dbLatencyMs))
      : isTarget
      ? Math.max(baseline + 60, Math.round(failed.apiLatencyMs))
      : Math.round(baseline * (1.2 + (ordered.length - idx) * 0.25));
    const offsetMin = Math.max(0, 12 - idx * 3);
    const offsetLabel = offsetMin === 0 ? 'T+0m' : `T-${offsetMin}m`;
    const summary = isDb
      ? 'Slow queries & connection pool wait times climbed first.'
      : node.kind === 'cache'
      ? 'Cache misses amplified upstream read pressure on primary store.'
      : isTarget
      ? `Primary error surge surfaced here (${incident.errorCount} recorded errors).`
      : 'Upstream caller experienced elevated p95 latency and retry amplification.';
    return {
      step: idx + 1,
      serviceId: node.id,
      serviceName: node.name,
      kind: node.kind,
      status: isTarget || isDb ? (incident.severity === 'critical' ? 'critical' : 'degraded') : node.status,
      baselineLatencyMs: baseline,
      peakLatencyMs: peak,
      errorRatePct: isTarget ? failed.errorRatePct : Number((failed.errorRatePct * 0.35 * (idx === 0 ? 1.1 : 0.7)).toFixed(2)),
      offsetLabel,
      summary,
    };
  });
}

export function reconstructIncidentTimeline(
  incidentId: string,
  projectId?: string,
  forceRefresh = false
): TimeMachineSnapshot | null {
  const incident = db.data.incidents.find(
    (i) => i.id === incidentId && (!projectId || projectId === 'all' || i.projectId === projectId)
  );
  if (!incident) return null;

  const cacheKey = `${incident.projectId}:${incident.id}`;
  if (!forceRefresh) {
    const cached = replayCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return {
        ...cached.snapshot,
        windowMeta: {
          ...cached.snapshot.windowMeta,
          cacheHit: true,
        },
      };
    }
  }

  const project = db.data.projects.find((p) => p.id === incident.projectId);
  const services = db.data.services.filter((s) => s.projectId === incident.projectId);
  const repo = db.data.repos.find((r) => r.projectId === incident.projectId && r.status === 'connected');
  const projectMetrics = db.data.metrics
    .filter((m) => m.projectId === incident.projectId)
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  const anchorMs = new Date(incident.createdAt).getTime();
  const windowStartMs = anchorMs - 90 * 60_000;
  const windowEndMs = anchorMs + 45 * 60_000;

  let relevantMetrics = projectMetrics.filter((m) => {
    const t = new Date(m.timestamp).getTime();
    return t >= windowStartMs && t <= windowEndMs;
  });
  if (relevantMetrics.length < 4) {
    relevantMetrics = projectMetrics.length >= 4 ? projectMetrics.slice(-14) : synthesizeBaselineSeries(incident, services);
  }

  // Healthy baseline = average of earliest ~30% of metrics
  const baseSlice = relevantMetrics.slice(0, Math.max(1, Math.floor(relevantMetrics.length * 0.3)));
  const avg = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / Math.max(1, arr.length);
  const healthyMetrics: TimeMachineMetricSnapshot = {
    cpuPct: Number(avg(baseSlice.map((m) => m.cpuPct)).toFixed(1)),
    memoryPct: Number(avg(baseSlice.map((m) => m.memoryPct)).toFixed(1)),
    apiLatencyMs: Math.round(avg(baseSlice.map((m) => m.apiLatencyMs))),
    dbLatencyMs: Math.round(avg(baseSlice.map((m) => m.dbLatencyMs))),
    errorRatePct: Number(avg(baseSlice.map((m) => m.errorRatePct)).toFixed(2)),
    requestRateRps: Math.round(avg(baseSlice.map((m) => m.requestRateRps))),
    dbPoolUsedPct: clamp(Math.round((avg(baseSlice.map((m) => m.dbLatencyMs)) / 180) * 62), 16, 48),
  };

  // Failed state = peak metric point in window
  const peakMetric = relevantMetrics.reduce((best, cur) => {
    const bestScore = best.apiLatencyMs + best.dbLatencyMs * 1.4 + best.errorRatePct * 60;
    const curScore = cur.apiLatencyMs + cur.dbLatencyMs * 1.4 + cur.errorRatePct * 60;
    return curScore > bestScore ? cur : best;
  }, relevantMetrics[relevantMetrics.length - 1]);

  const poolBump = incident.severity === 'critical' ? 32 : incident.severity === 'high' ? 22 : 12;
  const failedMetrics = toSnapshot(peakMetric, poolBump);
  // Ensure failed state visibly reflects degradation if synthetic data was flat
  if (failedMetrics.apiLatencyMs <= healthyMetrics.apiLatencyMs * 1.1) {
    failedMetrics.apiLatencyMs = Math.round(healthyMetrics.apiLatencyMs * 2.1);
  }
  if (failedMetrics.dbLatencyMs <= healthyMetrics.dbLatencyMs * 1.1) {
    failedMetrics.dbLatencyMs = Math.round(healthyMetrics.dbLatencyMs * 2.4);
  }
  if (failedMetrics.errorRatePct <= healthyMetrics.errorRatePct + 0.4) {
    failedMetrics.errorRatePct = Number((healthyMetrics.errorRatePct + (incident.severity === 'critical' ? 3.8 : 1.9)).toFixed(2));
  }
  if (failedMetrics.dbPoolUsedPct <= healthyMetrics.dbPoolUsedPct + 10) {
    failedMetrics.dbPoolUsedPct = clamp(healthyMetrics.dbPoolUsedPct + poolBump + 18, 52, 98);
  }

  const latestCommit = repo?.commits?.[0];
  const healthyCommit = repo?.commits?.[1] || latestCommit;
  const commitSha = latestCommit?.sha || 'main';

  const events: TimeMachineEvent[] = [];

  // 1. Deployment / Repo commits preceding the incident
  const deployments = db.data.deployments.filter((d) => d.projectId === incident.projectId);
  for (const dep of deployments) {
    const depTs = dep.deployedAt || dep.createdAt;
    const depMs = new Date(depTs).getTime();
    const nearMetric = pickNearestMetric(relevantMetrics, depMs);
    events.push({
      id: `tm_dep_${dep.id}`,
      timestamp: depTs,
      relativeLabel: formatRelative(depMs, anchorMs),
      phase: depMs < anchorMs ? 'before' : 'after',
      category: 'deployment',
      severity: dep.status === 'rolled_back' ? 'warning' : 'info',
      serviceName: project?.name || 'Workspace',
      title: `Deployment (${dep.status.replace('_', ' ')}): ${dep.title}`,
      detail: `Commit ${dep.commitSha} in ${dep.environment} by ${dep.approvedBy || dep.requestedBy}.`,
      metricSnapshot: nearMetric ? toSnapshot(nearMetric) : healthyMetrics,
    });
  }

  if (repo?.commits?.length) {
    for (const c of repo.commits.slice(0, 2)) {
      const cMs = new Date(c.date).getTime();
      const clampedMs = Math.min(cMs, anchorMs - 24 * 60_000);
      events.push({
        id: `tm_cmt_${c.sha}`,
        timestamp: new Date(clampedMs).toISOString(),
        relativeLabel: formatRelative(clampedMs, anchorMs),
        phase: 'before',
        category: 'commit',
        severity: 'info',
        serviceName: repo.repoFullName,
        title: `Commit ${c.sha} on ${c.branch}`,
        detail: `${c.message} — ${c.author}`,
        metricSnapshot: healthyMetrics,
      });
    }
  }

  // 2. Sampled metric checkpoints leading into failure
  const stride = Math.max(1, Math.floor(relevantMetrics.length / 6));
  const sampledMetrics = relevantMetrics.filter((_, idx) => idx % stride === 0 || idx === relevantMetrics.length - 1);
  for (let i = 0; i < sampledMetrics.length; i++) {
    const m = sampledMetrics[i];
    const mMs = new Date(m.timestamp).getTime();
    const latRatio = m.apiLatencyMs / Math.max(1, healthyMetrics.apiLatencyMs);
    const dbRatio = m.dbLatencyMs / Math.max(1, healthyMetrics.dbLatencyMs);
    const isDegraded = latRatio >= 1.35 || dbRatio >= 1.4 || m.errorRatePct >= 1.5;
    const isCritical = latRatio >= 1.9 || m.errorRatePct >= 2.8;
    const phase: TimeMachineEventPhase = mMs < anchorMs ? (isDegraded ? 'warning' : 'before') : isDegraded ? 'during' : 'after';
    events.push({
      id: `tm_met_${m.id}`,
      timestamp: m.timestamp,
      relativeLabel: formatRelative(mMs, anchorMs),
      phase,
      category: 'metric',
      severity: isCritical ? 'critical' : isDegraded ? 'warning' : 'healthy',
      serviceName: incident.serviceName,
      title: isCritical
        ? `Latency & error surge (${m.apiLatencyMs}ms API / ${m.errorRatePct}% err)`
        : isDegraded
        ? `Early latency drift (${m.dbLatencyMs}ms DB / ${m.apiLatencyMs}ms API)`
        : `Healthy baseline (${m.apiLatencyMs}ms API / ${m.errorRatePct}% err)`,
      detail: `CPU ${m.cpuPct}% · Memory ${m.memoryPct}% · Throughput ${m.requestRateRps} rps`,
      metricSnapshot: toSnapshot(m, isCritical ? poolBump : isDegraded ? Math.round(poolBump * 0.5) : 0),
    });
  }

  // 3. Correlated logs (direct match first, fallback to project logs)
  let logs = db.data.logs.filter((l) => l.projectId === incident.projectId && l.incidentId === incident.id);
  if (logs.length === 0) {
    logs = db.data.logs.filter((l) => l.projectId === incident.projectId).slice(0, 4);
  }
  for (const log of logs) {
    const lMs = new Date(log.timestamp).getTime();
    const nearMetric = pickNearestMetric(relevantMetrics, lMs);
    const sev =
      log.level === 'FATAL'
        ? 'critical'
        : log.level === 'ERROR'
        ? 'error'
        : log.level === 'WARN'
        ? 'warning'
        : 'info';
    events.push({
      id: `tm_log_${log.id}`,
      timestamp: log.timestamp,
      relativeLabel: formatRelative(lMs, anchorMs),
      phase: lMs < anchorMs ? (sev === 'warning' ? 'warning' : 'before') : sev === 'info' ? 'after' : 'during',
      category: 'log',
      severity: sev,
      serviceName: log.serviceName,
      title: `[${log.level}] ${log.message.slice(0, 86)}${log.message.length > 86 ? '…' : ''}`,
      detail: `Trace ${log.traceId} · Source: ${log.source}`,
      traceId: log.traceId,
      metricSnapshot: nearMetric ? toSnapshot(nearMetric, sev === 'critical' || sev === 'error' ? poolBump : 10) : failedMetrics,
    });
  }

  // 4. Incident timeline milestones
  for (const item of incident.timeline) {
    const tMs = new Date(item.timestamp).getTime();
    const nearMetric = pickNearestMetric(relevantMetrics, tMs);
    const isResolved = item.action.toLowerCase().includes('resolv');
    events.push({
      id: `tm_inc_${item.id}`,
      timestamp: item.timestamp,
      relativeLabel: formatRelative(tMs, anchorMs),
      phase: isResolved ? 'after' : tMs <= anchorMs ? 'warning' : 'during',
      category: 'incident',
      severity: isResolved ? 'healthy' : item.action.toLowerCase().includes('anomaly') ? 'warning' : 'critical',
      serviceName: incident.serviceName,
      title: `${item.action} · ${item.actor}`,
      detail: item.detail,
      metricSnapshot: isResolved ? healthyMetrics : nearMetric ? toSnapshot(nearMetric, poolBump * 0.7) : failedMetrics,
    });
  }

  // 5. OpenTelemetry spans (ingested or reconstructed waterfall)
  const traces = buildTraceWaterfall(incident, services, anchorMs, failedMetrics, commitSha, repo?.repoFullName);
  const rootSpan = traces[0];
  if (rootSpan) {
    events.push({
      id: `tm_tr_${rootSpan.id}`,
      timestamp: rootSpan.timestamp,
      relativeLabel: formatRelative(new Date(rootSpan.timestamp).getTime(), anchorMs),
      phase: 'during',
      category: 'trace',
      severity: rootSpan.status === 'ERROR' ? 'error' : 'warning',
      serviceName: rootSpan.serviceName,
      title: `Trace ${rootSpan.traceId}: ${rootSpan.operation} (${rootSpan.durationMs}ms)`,
      detail: `${traces.length} OpenTelemetry span(s) captured across ${new Set(traces.map((t) => t.serviceName)).size} service(s).`,
      traceId: rootSpan.traceId,
      metricSnapshot: failedMetrics,
    });
  }

  // Sort strictly chronologically
  events.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  // Identify earliest observable warning signal
  let earliestWarning: TimeMachineEvent | null = null;
  for (const ev of events) {
    if (ev.severity === 'warning' || ev.severity === 'error' || ev.severity === 'critical') {
      earliestWarning = ev;
      break;
    }
  }
  if (earliestWarning) {
    earliestWarning.isEarliestWarning = true;
  }

  const warningLeadMinutes = earliestWarning
    ? Math.max(0, Math.round((new Date(peakMetric.timestamp).getTime() - new Date(earliestWarning.timestamp).getTime()) / 60_000))
    : 0;

  const metricSeries = events.map((ev, idx) => ({
    timestamp: ev.timestamp,
    label: formatClock(ev.timestamp),
    apiLatencyMs: ev.metricSnapshot.apiLatencyMs,
    dbLatencyMs: ev.metricSnapshot.dbLatencyMs,
    errorRatePct: ev.metricSnapshot.errorRatePct,
    cpuPct: ev.metricSnapshot.cpuPct,
    memoryPct: ev.metricSnapshot.memoryPct,
    requestRateRps: ev.metricSnapshot.requestRateRps,
    dbPoolUsedPct: ev.metricSnapshot.dbPoolUsedPct,
    eventIndex: idx,
  }));

  const snapshot: TimeMachineSnapshot = {
    incident,
    project: {
      id: project?.id || incident.projectId,
      name: project?.name || 'Workspace Project',
      repoFullName: repo?.repoFullName || project?.repoFullName,
      repoBranch: repo?.selectedBranch || project?.repoBranch,
    },
    earliestWarning,
    warningLeadMinutes,
    healthyState: {
      timestamp: relevantMetrics[0]?.timestamp || new Date(anchorMs - 30 * 60_000).toISOString(),
      commitSha: healthyCommit?.sha || commitSha,
      label: 'Healthy Baseline',
      metrics: healthyMetrics,
    },
    failedState: {
      timestamp: peakMetric.timestamp,
      commitSha,
      label: 'Incident Peak',
      metrics: failedMetrics,
    },
    comparison: buildComparison(healthyMetrics, failedMetrics),
    events,
    traces,
    serviceSequence: buildServiceSequence(incident, services, healthyMetrics, failedMetrics),
    metricSeries,
    windowMeta: {
      startTime: events[0]?.timestamp || new Date(windowStartMs).toISOString(),
      endTime: events[events.length - 1]?.timestamp || new Date(windowEndMs).toISOString(),
      totalEvents: events.length,
      logCount: logs.length,
      traceCount: traces.length,
      metricCount: sampledMetrics.length,
      deployCount: deployments.length,
      cacheHit: false,
      generatedAt: new Date().toISOString(),
    },
  };

  replayCache.set(cacheKey, {
    snapshot,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });

  return snapshot;
}
