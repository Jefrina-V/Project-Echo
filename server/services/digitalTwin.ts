import crypto from 'node:crypto';
import type { ServiceNode, SimulationRun, SimulationScenario } from '../types.ts';

export function simulateDigitalTwinFailure(params: {
  projectId: string;
  services: ServiceNode[];
  targetServiceId: string;
  scenario: SimulationScenario;
  intensityPct: number;
  durationSec: number;
}): SimulationRun {
  const { projectId, services, targetServiceId, scenario, intensityPct, durationSec } = params;
  const target = services.find((s) => s.id === targetServiceId) || services[0];
  if (!target) {
    throw new Error('No services available in project virtual model.');
  }

  const intensity = Math.max(10, Math.min(100, intensityPct)) / 100;

  // Build reverse dependency map: dependentId -> service depends on targetId
  const dependents = new Map<string, string[]>();
  for (const s of services) {
    for (const depId of s.dependencies) {
      const list = dependents.get(depId) || [];
      list.push(s.id);
      dependents.set(depId, list);
    }
  }

  // BFS propagation depth from target service
  const depthMap = new Map<string, number>();
  depthMap.set(target.id, 0);
  const queue: string[] = [target.id];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const curDepth = depthMap.get(cur)!;
    for (const nextId of dependents.get(cur) || []) {
      if (!depthMap.has(nextId)) {
        depthMap.set(nextId, curDepth + 1);
        queue.push(nextId);
      }
    }
  }

  const scenarioMultiplier: Record<SimulationScenario, { latFactor: number; errBoost: number; label: string }> = {
    api_latency: { latFactor: 4.5, errBoost: 14, label: 'API Latency Spike' },
    db_outage: { latFactor: 9.0, errBoost: 72, label: 'Database Outage' },
    server_overload: { latFactor: 5.2, errBoost: 38, label: 'Server Overload (CPU/RAM)' },
    service_unavailable: { latFactor: 8.5, errBoost: 90, label: 'Service Unavailability' },
    cache_stampede: { latFactor: 6.0, errBoost: 29, label: 'Cache Stampede' },
  };

  const spec = scenarioMultiplier[scenario];

  const affectedServices = services.map((svc) => {
    const depth = depthMap.get(svc.id);
    if (depth === undefined) {
      return {
        serviceId: svc.id,
        serviceName: svc.name,
        impactLevel: 'unaffected' as const,
        baselineLatencyMs: svc.avgLatencyMs,
        projectedLatencyMs: svc.avgLatencyMs,
        projectedErrorPct: svc.errorRatePct,
        notes: 'No upstream dependency path from injected fault node.',
      };
    }

    const attenuation = Math.pow(0.68, depth);
    const addedLatency = svc.avgLatencyMs * (spec.latFactor - 1) * intensity * attenuation;
    const projectedLatencyMs = Math.round(svc.avgLatencyMs + addedLatency);
    const projectedErrorPct = Number(
      Math.min(100, svc.errorRatePct + spec.errBoost * intensity * attenuation).toFixed(2)
    );

    const impactLevel =
      depth === 0
        ? ('direct' as const)
        : projectedErrorPct >= 15 || projectedLatencyMs > svc.circuitBreakerThresholdMs
        ? ('cascading' as const)
        : ('degraded' as const);

    const notes =
      depth === 0
        ? `Primary fault target (${spec.label} at ${Math.round(intensity * 100)}% intensity).`
        : projectedLatencyMs > svc.circuitBreakerThresholdMs
        ? `Projected latency exceeds circuit-breaker threshold (${svc.circuitBreakerThresholdMs}ms).`
        : `Secondary latency ripple (${depth} hop${depth > 1 ? 's' : ''} upstream).`;

    return {
      serviceId: svc.id,
      serviceName: svc.name,
      impactLevel,
      baselineLatencyMs: svc.avgLatencyMs,
      projectedLatencyMs,
      projectedErrorPct,
      notes,
    };
  });

  const impactedCount = affectedServices.filter((s) => s.impactLevel !== 'unaffected').length;
  const blastRadiusPct = Math.round((impactedCount / Math.max(1, services.length)) * 100);
  const cascadingCount = affectedServices.filter((s) => s.impactLevel === 'cascading').length;
  const predictedDowntimeMin = Number(
    ((durationSec / 60) * (0.25 + intensity * 0.65) * (1 + cascadingCount * 0.28)).toFixed(1)
  );

  const recommendations: string[] = [];
  if (cascadingCount > 0) {
    recommendations.push(
      `Tighten circuit-breaker thresholds on ${cascadingCount} cascading upstream service(s) to shed load faster.`
    );
  }
  if (scenario === 'db_outage') {
    recommendations.push('Configure read-replica failover and graceful read-only fallback mode in the API tier.');
  } else if (scenario === 'cache_stampede') {
    recommendations.push('Add single-flight request coalescing and randomized TTL jitter on hot cache keys.');
  } else if (scenario === 'server_overload') {
    recommendations.push('Set predictive horizontal autoscaling target below 65% CPU with burst queue caps.');
  } else {
    recommendations.push('Apply hedged requests or fallback timeouts before retrying downstream calls.');
  }
  recommendations.push('Validated on the virtual dependency model only — zero production traffic was touched.');

  return {
    id: `sim_${crypto.randomBytes(4).toString('hex')}`,
    projectId,
    createdAt: new Date().toISOString(),
    scenario,
    targetServiceId: target.id,
    targetServiceName: target.name,
    intensityPct: Math.round(intensity * 100),
    durationSec,
    blastRadiusPct,
    predictedDowntimeMin,
    affectedServices,
    summary: `${spec.label} targeting ${target.name} impacts ${impactedCount}/${services.length} services (${blastRadiusPct}% blast radius) with ${cascadingCount} cascading threshold breach(es).`,
    recommendations,
    mode: 'virtual-model',
  };
}
