import crypto from 'node:crypto';
import type { MetricPoint, PredictionSnapshot } from '../types.ts';
import { IsolationForest, normalizeFeatures } from './isolationForest.ts';

function linearSlope(values: number[]): number {
  const n = values.length;
  if (n < 2) return 0;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (let i = 0; i < n; i++) {
    sumX += i;
    sumY += values[i];
    sumXY += i * values[i];
    sumXX += i * i;
  }
  const denom = n * sumXX - sumX * sumX;
  if (denom === 0) return 0;
  return (n * sumXY - sumX * sumY) / denom;
}

function ewma(values: number[], alpha = 0.25): number {
  if (values.length === 0) return 0;
  let acc = values[0];
  for (let i = 1; i < values.length; i++) {
    acc = alpha * values[i] + (1 - alpha) * acc;
  }
  return acc;
}

function meanAndStd(values: number[]): { mean: number; std: number } {
  if (values.length === 0) return { mean: 0, std: 1 };
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
  return { mean, std: Math.sqrt(variance) || 1 };
}

export function runFailurePrediction(
  projectId: string,
  metrics: MetricPoint[]
): PredictionSnapshot {
  const sorted = [...metrics].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
  const window = sorted.slice(-48);

  if (window.length < 4) {
    return {
      id: `pred_${crypto.randomBytes(4).toString('hex')}`,
      projectId,
      createdAt: new Date().toISOString(),
      modelName: 'Isolation Forest (64 trees) + EWMA Trend Regression',
      sampleSize: window.length,
      riskScore: 0,
      riskLevel: 'low',
      confidencePct: 25,
      uncertaintyRange: [0, 15],
      anomalyCount: 0,
      horizonMinutes: 60,
      caveat:
        'Insufficient telemetry points (< 4 samples). Predictions are probabilistic estimates and never guarantee an incident.',
      signals: [],
      preventiveActions: ['Collect at least 12 telemetry intervals before trusting trend forecasts.'],
      forecastSeries: [],
    };
  }

  const featureMatrix = window.map((m) => [
    m.cpuPct,
    m.memoryPct,
    m.apiLatencyMs,
    m.dbLatencyMs,
    m.errorRatePct,
    m.requestRateRps,
  ]);

  const normalized = normalizeFeatures(featureMatrix);
  const forest = new IsolationForest(64, Math.min(64, normalized.length));
  forest.fit(normalized, 2026);
  const anomalyScores = forest.scoreAll(normalized);
  const recentScores = anomalyScores.slice(-6);
  const avgRecentAnomaly =
    recentScores.reduce((a, b) => a + b, 0) / Math.max(1, recentScores.length);
  const anomalyCount = anomalyScores.filter((s) => s >= 0.6).length;

  const metricSpecs: Array<{
    key: keyof MetricPoint;
    label: string;
    unit: string;
    weight: number;
    thresholdHigh: number;
  }> = [
    { key: 'apiLatencyMs', label: 'API Latency', unit: 'ms', weight: 0.25, thresholdHigh: 350 },
    { key: 'errorRatePct', label: 'Error Rate', unit: '%', weight: 0.25, thresholdHigh: 3.0 },
    { key: 'dbLatencyMs', label: 'Database Latency', unit: 'ms', weight: 0.18, thresholdHigh: 160 },
    { key: 'cpuPct', label: 'CPU Utilization', unit: '%', weight: 0.14, thresholdHigh: 80 },
    { key: 'memoryPct', label: 'Memory Usage', unit: '%', weight: 0.12, thresholdHigh: 82 },
    { key: 'requestRateRps', label: 'Request Volume', unit: 'req/s', weight: 0.06, thresholdHigh: 1400 },
  ];

  const signals = metricSpecs.map((spec) => {
    const series = window.map((m) => Number(m[spec.key]) || 0);
    const baselineSlice = series.slice(0, Math.max(2, Math.floor(series.length * 0.6)));
    const recentSlice = series.slice(-6);
    const { mean, std } = meanAndStd(baselineSlice);
    const currentValue = ewma(recentSlice, 0.35);
    const trendPerStep = linearSlope(series.slice(-16));
    const zScore = (currentValue - mean) / std;

    const thresholdRatio = currentValue / spec.thresholdHigh;
    const rawRisk = Math.max(0, Math.min(1, 0.5 * Math.max(0, zScore / 3) + 0.5 * Math.max(0, thresholdRatio - 0.3)));
    const contributionPct = Math.round(rawRisk * spec.weight * 100);

    return {
      metric: spec.label,
      currentValue: Number(currentValue.toFixed(2)),
      baselineValue: Number(mean.toFixed(2)),
      trendPerStep: Number(trendPerStep.toFixed(3)),
      zScore: Number(zScore.toFixed(2)),
      contributionPct,
      unit: spec.unit,
    };
  });

  const signalSum = signals.reduce((acc, s) => acc + s.contributionPct, 0);
  const fusedRisk = Math.round(
    Math.min(98, Math.max(4, signalSum * 0.85 + avgRecentAnomaly * 55 + Math.min(15, anomalyCount * 2)))
  );

  const riskLevel: PredictionSnapshot['riskLevel'] =
    fusedRisk >= 72
      ? 'high'
      : fusedRisk >= 52
      ? 'elevated'
      : fusedRisk >= 30
      ? 'moderate'
      : 'low';

  // Confidence increases with sample size and decreases when variance spikes abruptly
  const latencyValues = window.map((m) => m.apiLatencyMs);
  const { mean: latMean, std: latStd } = meanAndStd(latencyValues);
  const cv = latStd / Math.max(1, latMean);
  const confidencePct = Math.round(
    Math.max(42, Math.min(92, 55 + Math.min(28, window.length * 0.7) - Math.min(20, cv * 22)))
  );
  const spread = Math.round((100 - confidencePct) * 0.32);
  const uncertaintyRange: [number, number] = [
    Math.max(0, fusedRisk - spread),
    Math.min(100, fusedRisk + spread),
  ];

  // Forecast series: last 8 actual points + 6 projected points
  const tail = window.slice(-8);
  const latSlope = linearSlope(latencyValues.slice(-14));
  const lastLat = tail[tail.length - 1].apiLatencyMs;
  const forecastSeries: PredictionSnapshot['forecastSeries'] = tail.map((pt, idx) => {
    const score = anomalyScores[anomalyScores.length - tail.length + idx] ?? 0;
    const band = Math.round(latStd * 0.55);
    return {
      step: new Date(pt.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      actualLatency: Math.round(pt.apiLatencyMs),
      predictedLatency: Math.round(ewma(latencyValues.slice(0, window.length - tail.length + idx + 1))),
      anomalyScore: Number((score * 100).toFixed(1)),
      riskBandHigh: Math.round(pt.apiLatencyMs + band),
      riskBandLow: Math.max(10, Math.round(pt.apiLatencyMs - band)),
    };
  });

  for (let i = 1; i <= 6; i++) {
    const projected = Math.max(20, lastLat + latSlope * i * 1.15);
    const band = Math.round(latStd * (0.65 + i * 0.14));
    forecastSeries.push({
      step: `+${i * 10}m`,
      predictedLatency: Math.round(projected),
      anomalyScore: Number(Math.min(99, avgRecentAnomaly * 100 + i * 2.5).toFixed(1)),
      riskBandHigh: Math.round(projected + band),
      riskBandLow: Math.max(10, Math.round(projected - band)),
    });
  }

  const preventiveActions: string[] = [];
  for (const sig of [...signals].sort((a, b) => b.contributionPct - a.contributionPct)) {
    if (sig.metric === 'API Latency' && (sig.zScore > 1.2 || sig.trendPerStep > 2)) {
      preventiveActions.push(
        'Inspect slow upstream endpoints and verify connection-pool wait times before p95 latency breaches SLA.'
      );
    } else if (sig.metric === 'Memory Usage' && (sig.currentValue > 70 || sig.trendPerStep > 0.35)) {
      preventiveActions.push(
        'Capture a heap snapshot on the hottest worker node to check for retained closures or unbounded caches.'
      );
    } else if (sig.metric === 'Error Rate' && sig.currentValue > 1.2) {
      preventiveActions.push(
        'Enable circuit breaker fallback rules and audit the latest deployment commit for unhandled exceptions.'
      );
    } else if (sig.metric === 'Database Latency' && sig.currentValue > 75) {
      preventiveActions.push(
        'Review active query plans for missing composite indexes and check read-replica replication lag.'
      );
    } else if (sig.metric === 'CPU Utilization' && sig.currentValue > 68) {
      preventiveActions.push(
        'Evaluate horizontal autoscaler min-replicas and throttle non-critical background batch jobs.'
      );
    }
  }
  if (preventiveActions.length === 0) {
    preventiveActions.push(
      'All tracked signals sit within expected variance. Continue baseline monitoring and schedule periodic chaos checks in the Digital Twin.'
    );
  }

  return {
    id: `pred_${crypto.randomBytes(4).toString('hex')}`,
    projectId,
    createdAt: new Date().toISOString(),
    modelName: 'Isolation Forest (64 trees) + EWMA Trend Regression',
    sampleSize: window.length,
    riskScore: fusedRisk,
    riskLevel,
    confidencePct,
    uncertaintyRange,
    anomalyCount,
    horizonMinutes: 60,
    caveat:
      'Probabilistic forecast generated from historical telemetry windows. High risk indicates elevated statistical anomaly similarity—not a guaranteed outage.',
    signals: signals.sort((a, b) => b.contributionPct - a.contributionPct),
    preventiveActions: preventiveActions.slice(0, 4),
    forecastSeries,
  };
}
