import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { EchoDatabase, MetricPoint } from './types.ts';
import { hashPassword } from './security.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'echo-db.json');

function generateSeedMetrics(projectId: string, baseLatency: number, baseCpu: number, baseMem: number, spikeAtEnd = false): MetricPoint[] {
  const points: MetricPoint[] = [];
  const now = Date.now();
  for (let i = 29; i >= 0; i--) {
    const t = new Date(now - i * 2 * 60_000).toISOString();
    const wave = Math.sin(i * 0.45) * 6;
    const ramp = spikeAtEnd && i < 6 ? (6 - i) * 1.45 : 0;
    const apiLatencyMs = Math.round(Math.max(35, baseLatency + wave * 3 + ramp * 24 + (i % 5 === 0 ? 18 : 0)));
    const dbLatencyMs = Math.round(Math.max(12, baseLatency * 0.38 + wave * 1.4 + ramp * 15));
    const cpuPct = Number(Math.min(97, Math.max(14, baseCpu + wave + ramp * 4.5)).toFixed(1));
    const memoryPct = Number(Math.min(95, Math.max(28, baseMem + (29 - i) * (spikeAtEnd ? 0.45 : 0.12) + wave * 0.4)).toFixed(1));
    const errorRatePct = Number(Math.min(18, Math.max(0.1, 0.35 + (spikeAtEnd && i < 6 ? (6 - i) * 0.65 : 0.1 * Math.abs(Math.sin(i))))).toFixed(2));
    const requestRateRps = Math.round(620 + Math.cos(i * 0.3) * 120 + (spikeAtEnd && i < 6 ? (6 - i) * 85 : 0));
    points.push({
      id: `met_${projectId}_${i}`,
      projectId,
      timestamp: t,
      cpuPct,
      memoryPct,
      apiLatencyMs,
      dbLatencyMs,
      requestRateRps,
      errorRatePct,
      uptimePct: Number((99.98 - (errorRatePct > 2 ? 0.35 : 0)).toFixed(2)),
      source: 'simulated',
      scenario: spikeAtEnd && i < 6 ? 'db_slowdown' : 'normal',
    });
  }
  return points;
}

function createInitialDb(): EchoDatabase {
  const now = Date.now();
  const iso = (minsAgo: number) => new Date(now - minsAgo * 60_000).toISOString();

  const demoUserId = 'usr_demo_alex';
  const proj1 = 'proj_aurora';
  const proj2 = 'proj_ledger';
  const proj3 = 'proj_nimbus';

  return {
    schemaVersion: 1,
    users: [
      {
        id: demoUserId,
        name: 'Alex Rivera',
        email: 'alex@projectecho.dev',
        passwordHash: hashPassword('EchoDemo!2026'),
        role: 'admin',
        team: 'Core Reliability',
        createdAt: iso(60 * 24 * 24),
        lastLoginAt: iso(40),
        preferences: {
          theme: 'light',
          mood: 'sakura',
          emailAlerts: true,
          criticalPush: true,
          weeklyDigest: true,
        },
      },
      {
        id: 'usr_maya',
        name: 'Maya Patel',
        email: 'maya@projectecho.dev',
        passwordHash: hashPassword('MayaEcho!2026'),
        role: 'engineer',
        team: 'Platform SRE',
        createdAt: iso(60 * 24 * 18),
        lastLoginAt: iso(180),
        preferences: {
          theme: 'dark',
          mood: 'lavender',
          emailAlerts: true,
          criticalPush: true,
          weeklyDigest: false,
        },
      },
      {
        id: 'usr_samir',
        name: 'Samir Rao',
        email: 'samir@projectecho.dev',
        passwordHash: hashPassword('SamirEcho!2026'),
        role: 'viewer',
        team: 'Security Review',
        createdAt: iso(60 * 24 * 10),
        preferences: {
          theme: 'light',
          mood: 'mint',
          emailAlerts: false,
          criticalPush: true,
          weeklyDigest: true,
        },
      },
    ],
    resetTokens: [],
    projects: [
      {
        id: proj1,
        name: 'Aurora Commerce API',
        slug: 'aurora-commerce-api',
        description: 'Checkout, catalog, and order fulfillment API cluster with Redis caching and PostgreSQL primary.',
        environment: 'production',
        healthStatus: 'warning',
        healthScore: 84,
        availabilityPct: 99.64,
        monitoringEnabled: true,
        telemetrySource: 'simulated',
        repoFullName: 'echo-labs/aurora-commerce-api',
        repoBranch: 'main',
        ownerId: demoUserId,
        createdAt: iso(60 * 24 * 20),
        updatedAt: iso(12),
      },
      {
        id: proj2,
        name: 'Pulse Ledger Service',
        slug: 'pulse-ledger-service',
        description: 'Idempotent payments settlement engine and webhook dispatcher with audit logging.',
        environment: 'staging',
        healthStatus: 'healthy',
        healthScore: 96,
        availabilityPct: 99.95,
        monitoringEnabled: true,
        telemetrySource: 'simulated',
        repoFullName: 'echo-labs/pulse-ledger-service',
        repoBranch: 'main',
        ownerId: demoUserId,
        createdAt: iso(60 * 24 * 15),
        updatedAt: iso(45),
      },
      {
        id: proj3,
        name: 'Nimbus Web Client',
        slug: 'nimbus-web-client',
        description: 'Customer storefront SPA, edge CDN routing, and real-time inventory status polling.',
        environment: 'sandbox',
        healthStatus: 'healthy',
        healthScore: 93,
        availabilityPct: 99.91,
        monitoringEnabled: true,
        telemetrySource: 'simulated',
        repoFullName: 'echo-labs/nimbus-web-client',
        repoBranch: 'main',
        ownerId: demoUserId,
        createdAt: iso(60 * 24 * 9),
        updatedAt: iso(90),
      },
    ],
    services: [
      { id: 'svc_web', projectId: proj1, name: 'Storefront Web', kind: 'frontend', status: 'healthy', version: '2.14.0', uptimePct: 99.98, avgLatencyMs: 62, errorRatePct: 0.14, cpuPct: 24, memoryPct: 41, rps: 740, dependencies: ['svc_gateway'], circuitBreakerThresholdMs: 450, x: 90, y: 155 },
      { id: 'svc_gateway', projectId: proj1, name: 'Edge Gateway', kind: 'gateway', status: 'healthy', version: '1.9.3', uptimePct: 99.91, avgLatencyMs: 94, errorRatePct: 0.42, cpuPct: 48, memoryPct: 54, rps: 810, dependencies: ['svc_orders', 'svc_catalog'], circuitBreakerThresholdMs: 520, x: 265, y: 155 },
      { id: 'svc_orders', projectId: proj1, name: 'Orders API', kind: 'api', status: 'degraded', version: '3.4.1', uptimePct: 99.32, avgLatencyMs: 248, errorRatePct: 2.85, cpuPct: 76, memoryPct: 79, rps: 420, dependencies: ['svc_db', 'svc_cache', 'svc_payments'], circuitBreakerThresholdMs: 420, x: 470, y: 85 },
      { id: 'svc_catalog', projectId: proj1, name: 'Catalog API', kind: 'api', status: 'healthy', version: '2.8.0', uptimePct: 99.95, avgLatencyMs: 82, errorRatePct: 0.21, cpuPct: 39, memoryPct: 51, rps: 390, dependencies: ['svc_cache', 'svc_db'], circuitBreakerThresholdMs: 380, x: 470, y: 230 },
      { id: 'svc_cache', projectId: proj1, name: 'Redis Cluster', kind: 'cache', status: 'healthy', version: '7.2.4', uptimePct: 99.99, avgLatencyMs: 14, errorRatePct: 0.02, cpuPct: 28, memoryPct: 62, rps: 1180, dependencies: [], circuitBreakerThresholdMs: 120, x: 690, y: 235 },
      { id: 'svc_db', projectId: proj1, name: 'PostgreSQL Primary', kind: 'database', status: 'degraded', version: '16.2', uptimePct: 99.51, avgLatencyMs: 118, errorRatePct: 1.4, cpuPct: 71, memoryPct: 81, rps: 630, dependencies: [], circuitBreakerThresholdMs: 280, x: 690, y: 120 },
      { id: 'svc_payments', projectId: proj1, name: 'Payment Worker', kind: 'worker', status: 'healthy', version: '1.6.2', uptimePct: 99.87, avgLatencyMs: 142, errorRatePct: 0.55, cpuPct: 35, memoryPct: 49, rps: 145, dependencies: ['svc_db'], circuitBreakerThresholdMs: 600, x: 690, y: 28 },

      { id: 'svc_ledger_gw', projectId: proj2, name: 'Ledger Ingress', kind: 'gateway', status: 'healthy', version: '1.4.0', uptimePct: 99.99, avgLatencyMs: 48, errorRatePct: 0.09, cpuPct: 29, memoryPct: 40, rps: 310, dependencies: ['svc_ledger_api'], circuitBreakerThresholdMs: 360, x: 140, y: 155 },
      { id: 'svc_ledger_api', projectId: proj2, name: 'Settlement Engine', kind: 'api', status: 'healthy', version: '2.1.5', uptimePct: 99.96, avgLatencyMs: 74, errorRatePct: 0.12, cpuPct: 41, memoryPct: 52, rps: 295, dependencies: ['svc_ledger_db'], circuitBreakerThresholdMs: 400, x: 400, y: 155 },
      { id: 'svc_ledger_db', projectId: proj2, name: 'Ledger Postgres', kind: 'database', status: 'healthy', version: '16.2', uptimePct: 99.99, avgLatencyMs: 22, errorRatePct: 0.03, cpuPct: 33, memoryPct: 48, rps: 420, dependencies: [], circuitBreakerThresholdMs: 240, x: 650, y: 155 },

      { id: 'svc_nimbus_spa', projectId: proj3, name: 'Storefront Edge', kind: 'frontend', status: 'healthy', version: '4.0.2', uptimePct: 99.96, avgLatencyMs: 42, errorRatePct: 0.08, cpuPct: 19, memoryPct: 36, rps: 520, dependencies: ['svc_nimbus_bff'], circuitBreakerThresholdMs: 320, x: 180, y: 155 },
      { id: 'svc_nimbus_bff', projectId: proj3, name: 'Catalog BFF', kind: 'api', status: 'healthy', version: '1.8.1', uptimePct: 99.92, avgLatencyMs: 68, errorRatePct: 0.19, cpuPct: 31, memoryPct: 44, rps: 480, dependencies: [], circuitBreakerThresholdMs: 350, x: 520, y: 155 },
    ],
    repos: [
      {
        id: 'repo_aurora',
        projectId: proj1,
        provider: 'github',
        mode: 'demo',
        repoFullName: 'echo-labs/aurora-commerce-api',
        defaultBranch: 'main',
        selectedBranch: 'main',
        branches: ['main', 'release/v3.4', 'fix/db-pool-timeouts'],
        webhookEnabled: true,
        webhookUrl: '/api/github/webhook/aurora-commerce-api',
        lastSyncAt: iso(14),
        status: 'connected',
        permissions: ['repo:read', 'pull_requests:write', 'webhooks:read'],
        commits: [
          { sha: '9f3c2a1', message: 'chore(telemetry): export p95 histogram buckets', author: 'Maya Patel', date: iso(120), branch: 'main' },
          { sha: '4e18b7d', message: 'fix(checkout): retry idempotent payment intents', author: 'Alex Rivera', date: iso(420), branch: 'main' },
          { sha: 'c209f11', message: 'feat(cache): warm catalog keys on startup', author: 'Samir Rao', date: iso(980), branch: 'main' },
        ],
      },
      {
        id: 'repo_ledger',
        projectId: proj2,
        provider: 'github',
        mode: 'demo',
        repoFullName: 'echo-labs/pulse-ledger-service',
        defaultBranch: 'main',
        selectedBranch: 'main',
        branches: ['main', 'staging'],
        webhookEnabled: true,
        webhookUrl: '/api/github/webhook/pulse-ledger-service',
        lastSyncAt: iso(60),
        status: 'connected',
        permissions: ['repo:read', 'pull_requests:write'],
        commits: [
          { sha: 'a51d09f', message: 'fix(ledger): lock idempotency key row before write', author: 'Maya Patel', date: iso(260), branch: 'main' },
          { sha: '72b11ee', message: 'test(webhook): verify hmac signature timing check', author: 'Alex Rivera', date: iso(1100), branch: 'main' },
        ],
      },
    ],
    metrics: [
      ...generateSeedMetrics(proj1, 138, 52, 64, true),
      ...generateSeedMetrics(proj2, 64, 34, 46, false),
      ...generateSeedMetrics(proj3, 54, 24, 38, false),
    ],
    logs: [
      {
        id: 'log_101', projectId: proj1, serviceId: 'svc_orders', serviceName: 'Orders API',
        timestamp: iso(4), level: 'ERROR', message: 'Timeout acquiring PostgreSQL connection after 2500ms (active=20/20)',
        traceId: 'tr_94f1a2', incidentId: 'inc_101', fingerprint: 'db_pool_exhausted',
        stackTrace: 'Error: Timeout acquiring client\n  at Pool.connect (pg-pool/index.js:118:17)\n  at fetchOrderById (src/services/orderRepository.ts:14:22)\n  at checkoutHandler (src/routes/checkout.ts:62:19)',
        metadata: { poolSize: 20, waiting: 14, region: 'us-east-1' }, source: 'simulated',
      },
      {
        id: 'log_102', projectId: proj1, serviceId: 'svc_db', serviceName: 'PostgreSQL Primary',
        timestamp: iso(5), level: 'WARN', message: 'Slow query detected: SELECT * FROM orders WHERE customer_id = $1 (duration=1420ms)',
        traceId: 'tr_94f1a2', incidentId: 'inc_101', fingerprint: 'slow_query_orders',
        metadata: { rowsScanned: 184220, seqScan: true }, source: 'simulated',
      },
      {
        id: 'log_103', projectId: proj1, serviceId: 'svc_gateway', serviceName: 'Edge Gateway',
        timestamp: iso(6), level: 'WARN', message: 'Upstream p95 latency exceeded SLA threshold (520ms) on /api/v3/checkout',
        traceId: 'tr_94f1a3', incidentId: 'inc_101', fingerprint: 'upstream_latency_warn',
        metadata: { status: 504, retries: 2 }, source: 'simulated',
      },
      {
        id: 'log_104', projectId: proj1, serviceId: 'svc_orders', serviceName: 'Orders API',
        timestamp: iso(11), level: 'FATAL', message: 'Uncaught rejection in order fulfillment loop: DB_POOL_TIMEOUT',
        traceId: 'tr_88b2c4', incidentId: 'inc_101', fingerprint: 'db_pool_exhausted',
        stackTrace: 'Error: DB_POOL_TIMEOUT\n  at Pool.connect (pg-pool/index.js:118:17)\n  at fulfillQueue (src/workers/fulfill.ts:44:11)',
        metadata: { attempt: 3 }, source: 'simulated',
      },
      {
        id: 'log_105', projectId: proj1, serviceId: 'svc_catalog', serviceName: 'Catalog API',
        timestamp: iso(25), level: 'INFO', message: 'Cache warmup finished cleanly: 412 keys hydrated in 184ms',
        traceId: 'tr_77d0e1', fingerprint: 'cache_warmup_ok',
        metadata: { keys: 412 }, source: 'simulated',
      },
      {
        id: 'log_106', projectId: proj1, serviceId: 'svc_payments', serviceName: 'Payment Worker',
        timestamp: iso(42), level: 'WARN', message: 'Heap utilization crossed 78% warning threshold on worker-pod-2',
        traceId: 'tr_65c910', incidentId: 'inc_102', fingerprint: 'heap_drift_worker',
        metadata: { rssMb: 1580, limitMb: 2048 }, source: 'simulated',
      },
      {
        id: 'log_107', projectId: proj1, serviceId: 'svc_cache', serviceName: 'Redis Cluster',
        timestamp: iso(70), level: 'INFO', message: 'Snapshot BGSAVE completed with zero evicted keys',
        traceId: 'tr_54a021', fingerprint: 'redis_bgsave_ok',
        metadata: { hitRatePct: 96.4 }, source: 'simulated',
      },
      {
        id: 'log_108', projectId: proj2, serviceId: 'svc_ledger_api', serviceName: 'Settlement Engine',
        timestamp: iso(19), level: 'INFO', message: 'Reconciliation batch #412 balanced with zero drift',
        traceId: 'tr_ld_101', fingerprint: 'ledger_reconciled',
        metadata: { entries: 984 }, source: 'simulated',
      },
    ],
    incidents: [
      {
        id: 'inc_101',
        projectId: proj1,
        title: 'PostgreSQL pool exhaustion on checkout surge',
        summary: 'Checkout latency climbed past 520ms after concurrent requests exhausted all 20 pooled DB connections and failed to release clients on error.',
        serviceId: 'svc_orders',
        serviceName: 'Orders API',
        severity: 'critical',
        status: 'investigating',
        assignee: 'Alex Rivera',
        createdAt: iso(18),
        updatedAt: iso(4),
        errorCount: 142,
        source: 'simulated',
        tags: ['database', 'latency', 'pool'],
        timeline: [
          { id: 'tl_1', timestamp: iso(18), actor: 'Prediction Engine', action: 'Anomaly Detected', detail: 'Isolation Forest score crossed 0.71 on API + DB latency features.' },
          { id: 'tl_2', timestamp: iso(14), actor: 'Incident Monitor', action: 'Incident Opened', detail: 'Escalated to critical after error rate breached 2.5%.' },
          { id: 'tl_3', timestamp: iso(6), actor: 'Alex Rivera', action: 'Status Changed', detail: 'Moved from active to investigating and queued RCA.' },
        ],
      },
      {
        id: 'inc_102',
        projectId: proj1,
        title: 'Memory drift in response cache middleware',
        summary: 'Unbounded in-memory response Map accumulated stale entries across burst traffic, driving heap utilization above 78%.',
        serviceId: 'svc_payments',
        serviceName: 'Payment Worker',
        severity: 'high',
        status: 'resolved',
        assignee: 'Maya Patel',
        createdAt: iso(60 * 14),
        updatedAt: iso(60 * 13),
        resolvedAt: iso(60 * 13 + 12),
        mttrMinutes: 48,
        errorCount: 39,
        source: 'simulated',
        tags: ['memory', 'cache'],
        timeline: [
          { id: 'tl_4', timestamp: iso(60 * 14), actor: 'Incident Monitor', action: 'Incident Opened', detail: 'Heap utilization warning escalated on worker-pod-2.' },
          { id: 'tl_5', timestamp: iso(60 * 13 + 35), actor: 'Alex Rivera', action: 'Fix Approved', detail: 'Bounded LRU cache patch approved after sandbox validation.' },
          { id: 'tl_6', timestamp: iso(60 * 13 + 12), actor: 'Maya Patel', action: 'Resolved', detail: 'Heap usage stabilized around 49% after rollout.' },
        ],
      },
      {
        id: 'inc_103',
        projectId: proj1,
        title: 'Gateway retry storm during catalog sync',
        summary: 'Missing AbortController timeout caused duplicate retries against Catalog API during scheduled index refresh.',
        serviceId: 'svc_gateway',
        serviceName: 'Edge Gateway',
        severity: 'medium',
        status: 'resolved',
        assignee: 'Alex Rivera',
        createdAt: iso(60 * 36),
        updatedAt: iso(60 * 35),
        resolvedAt: iso(60 * 35 + 28),
        mttrMinutes: 32,
        errorCount: 24,
        source: 'simulated',
        tags: ['timeout', 'gateway'],
        timeline: [
          { id: 'tl_7', timestamp: iso(60 * 36), actor: 'Incident Monitor', action: 'Incident Opened', detail: 'Spike in HTTP 504 retries from edge gateway.' },
          { id: 'tl_8', timestamp: iso(60 * 35 + 28), actor: 'Alex Rivera', action: 'Resolved', detail: 'Added jittered backoff + 3s timeout cap.' },
        ],
      },
      {
        id: 'inc_104',
        projectId: proj2,
        title: 'Webhook retry queue delay in staging',
        summary: 'Non-critical outbound webhook delivery lagged by 9 seconds due to upstream sandbox rate limiting.',
        serviceId: 'svc_ledger_api',
        serviceName: 'Settlement Engine',
        severity: 'low',
        status: 'active',
        assignee: 'Samir Rao',
        createdAt: iso(95),
        updatedAt: iso(40),
        errorCount: 7,
        source: 'simulated',
        tags: ['webhook', 'staging'],
        timeline: [
          { id: 'tl_9', timestamp: iso(95), actor: 'Incident Monitor', action: 'Incident Opened', detail: 'Detected HTTP 429 retries from staging webhook receiver.' },
        ],
      },
    ],
    rcas: [
      {
        id: 'rca_seed_1',
        incidentId: 'inc_101',
        projectId: proj1,
        createdAt: iso(10),
        analysisSource: 'rule-based-fallback',
        fallbackReason: 'Pre-seeded demo analysis for initial walkthrough. Click "Run Analysis" to invoke live Gemini API or fresh rule-based reasoning.',
        suspectedRootCause: 'Database connection-pool exhaustion triggered by unreleased clients during thrown checkout queries and an unindexed customer_id lookup.',
        confidenceScore: 74,
        uncertaintyNote: 'Verify pg_stat_activity lock waits and production pool metrics before finalizing the fix.',
        verifiedEvidence: [
          'Orders API logged "Timeout acquiring PostgreSQL connection after 2500ms (active=20/20)".',
          'Slow query warning captured sequential scan on orders (184,220 rows, 1,420ms).',
          'API p95 latency and DB latency rose together across the last 6 telemetry intervals.',
        ],
        hypotheses: [
          'Un-released client in catch branch leaks 1 slot per failed request until pool saturates.',
          'Missing composite index on orders(customer_id, created_at) amplifies query duration under burst traffic.',
        ],
        affectedServices: ['Orders API', 'Edge Gateway', 'Storefront Web'],
        recommendedNextSteps: [
          'Wrap client.query() inside try/finally to guarantee client.release().',
          'Enforce a 2500ms acquisition timeout with fail-fast HTTP 503 response.',
          'Simulate a DB slowdown inside the Digital Twin to validate upstream circuit-breaker settings.',
        ],
      },
    ],
    codeFixes: [
      {
        id: 'fix_seed_1',
        incidentId: 'inc_101',
        projectId: proj1,
        createdAt: iso(8),
        analysisSource: 'rule-based-fallback',
        fallbackReason: 'Pre-seeded demo patch awaiting developer review. Regenerate anytime with the button above.',
        filePath: 'src/services/orderRepository.ts',
        language: 'typescript',
        title: 'Guarantee pool client release and bounded wait timeout',
        explanation: 'Prevents leaked DB connections when queries throw and caps checkout wait time at 2500ms.',
        riskLevel: 'low',
        riskNotes: [
          'Requires human review and passing sandbox regression tests before PR creation.',
          'Requests waiting longer than 2500ms will fail fast with an explicit timeout error.',
        ],
        originalCode: `export async function fetchOrderById(pool, id) {
  const client = await pool.connect();
  const res = await client.query('SELECT * FROM orders WHERE id = $1', [id]);
  client.release();
  return res.rows[0] ?? null;
}`,
        suggestedCode: `export async function fetchOrderById(pool, id, timeoutMs = 2500) {
  const client = await Promise.race([
    pool.connect(),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error('DB_POOL_TIMEOUT')), timeoutMs)
    ),
  ]);
  try {
    const res = await client.query('SELECT * FROM orders WHERE id = $1', [id]);
    return res.rows[0] ?? null;
  } finally {
    client.release();
  }
}`,
        unifiedDiff: `--- a/src/services/orderRepository.ts
+++ b/src/services/orderRepository.ts
@@ -1,6 +1,14 @@
-export async function fetchOrderById(pool, id) {
-  const client = await pool.connect();
-  const res = await client.query('SELECT * FROM orders WHERE id = $1', [id]);
-  client.release();
-  return res.rows[0] ?? null;
+export async function fetchOrderById(pool, id, timeoutMs = 2500) {
+  const client = await Promise.race([
+    pool.connect(),
+    new Promise((_, reject) =>
+      setTimeout(() => reject(new Error('DB_POOL_TIMEOUT')), timeoutMs)
+    ),
+  ]);
+  try {
+    const res = await client.query('SELECT * FROM orders WHERE id = $1', [id]);
+    return res.rows[0] ?? null;
+  } finally {
+    client.release();
+  }
 }`,
        status: 'tested',
      },
    ],
    simulations: [],
    predictions: [],
    generatedTests: [
      {
        id: 'test_seed_1',
        projectId: proj1,
        incidentId: 'inc_102',
        incidentTitle: 'Memory drift in response cache middleware',
        createdAt: iso(60 * 12),
        analysisSource: 'rule-based-fallback',
        fallbackReason: 'Pre-seeded demo regression test learned from resolved incident inc_102.',
        name: 'Regression: bounded LRU cache eviction',
        description: 'Ensures response cache size stays capped at configured capacity and evicts oldest keys.',
        bugConditions: ['Traffic burst writes > 50 unique keys', 'Expired TTL keys read before cleanup'],
        testType: 'regression',
        code: `const MAX = 50;
const cache = new Map();
function setBounded(k, v) {
  if (cache.size >= MAX) cache.delete(cache.keys().next().value);
  cache.set(k, v);
}
for (let i = 0; i < 120; i++) {
  setBounded('key_' + i, { payload: 'ok' });
}
assert.equal(cache.size, MAX, 'Cache size must remain capped at MAX');
assert.ok(!cache.has('key_0'), 'Oldest entry should be evicted');
assert.ok(cache.has('key_119'), 'Newest entry must remain');
console.log('PASS: bounded cache cap enforced at ' + cache.size);`,
        approvalStatus: 'approved',
        lastRunStatus: 'passed',
        lastRunDurationMs: 4,
        coverageEstimatePct: 86,
      },
    ],
    testExecutions: [
      {
        id: 'exec_seed_1',
        projectId: proj1,
        testId: 'test_seed_1',
        suiteName: 'Regression: bounded LRU cache eviction',
        testType: 'regression',
        executedAt: iso(60 * 11),
        status: 'passed',
        durationMs: 4,
        passedCount: 3,
        failedCount: 0,
        sandboxLimits: {
          engine: 'Isolated Node VM (Docker-compatible policy)',
          timeoutMs: 1200,
          networkAccess: 'disabled',
          filesystemAccess: 'disabled',
          productionSecrets: 'blocked',
        },
        logs: ['PASS: bounded cache cap enforced at 50', '[SANDBOX] Completed cleanly with 3 passed assertion(s).'],
      },
    ],
    deployments: [
      {
        id: 'dep_seed_1',
        projectId: proj1,
        fixId: 'fix_seed_1',
        incidentId: 'inc_101',
        title: 'Guarantee pool client release and bounded wait timeout',
        environment: 'production',
        status: 'pending_approval',
        requestedBy: 'Alex Rivera',
        createdAt: iso(7),
        commitSha: '9f3c2a1',
        prNumber: 42,
        testStatus: 'passed',
        notes: 'Awaiting explicit human approval before creating/merging release rollout.',
      },
      {
        id: 'dep_seed_2',
        projectId: proj1,
        fixId: 'fix_seed_prev',
        incidentId: 'inc_102',
        title: 'Bound response cache with max capacity and TTL eviction',
        environment: 'production',
        status: 'deployed',
        requestedBy: 'Maya Patel',
        approvedBy: 'Alex Rivera',
        createdAt: iso(60 * 13 + 30),
        deployedAt: iso(60 * 13 + 15),
        commitSha: 'c209f11',
        prNumber: 39,
        testStatus: 'passed',
        notes: 'Verified zero heap drift for 60 minutes post-deploy.',
      },
    ],
    notifications: [
      { id: 'ntf_1', projectId: proj1, timestamp: iso(4), title: 'Critical incident active', message: 'Orders API hit PostgreSQL pool exhaustion (142 errors).', severity: 'critical', read: false },
      { id: 'ntf_2', projectId: proj1, timestamp: iso(7), title: 'Patch awaiting approval', message: 'Fix for inc_101 passed sandbox validation and is ready for review.', severity: 'warning', read: false },
      { id: 'ntf_3', projectId: proj1, timestamp: iso(60 * 11), title: 'Regression test passed', message: 'Bounded LRU cache eviction passed in isolated sandbox (4ms).', severity: 'success', read: true },
    ],
    auditLogs: [
      { id: 'aud_1', timestamp: iso(14), actor: 'System', role: 'system', action: 'incident.created', resource: 'inc_101', detail: 'Opened critical incident on Orders API (simulated telemetry).' },
      { id: 'aud_2', timestamp: iso(10), actor: 'Alex Rivera', role: 'admin', action: 'rca.generated', resource: 'rca_seed_1', detail: 'Created root-cause analysis record for inc_101.' },
      { id: 'aud_3', timestamp: iso(7), actor: 'Alex Rivera', role: 'admin', action: 'deployment.queued', resource: 'dep_seed_1', detail: 'Queued code fix fix_seed_1 for mandatory human approval.' },
      { id: 'aud_4', timestamp: iso(60 * 13 + 15), actor: 'Alex Rivera', role: 'admin', action: 'deployment.approved', resource: 'dep_seed_2', detail: 'Approved and deployed bounded cache patch (PR #39).' },
    ],
    spans: [],
  };
}

class EchoStore {
  public data: EchoDatabase;

  constructor() {
    this.data = this.load();
  }

  private load(): EchoDatabase {
    try {
      if (fs.existsSync(DB_FILE)) {
        const raw = fs.readFileSync(DB_FILE, 'utf8');
        const parsed = JSON.parse(raw) as EchoDatabase;
        if (parsed && parsed.schemaVersion === 1 && Array.isArray(parsed.projects)) {
          if (!Array.isArray(parsed.spans)) {
            parsed.spans = [];
          }
          return parsed;
        }
      }
    } catch (err) {
      console.warn('[EchoStore] Could not read persisted DB, initializing fresh seed:', err);
    }
    const fresh = createInitialDb();
    this.persist(fresh);
    return fresh;
  }

  public save(): void {
    this.persist(this.data);
  }

  private persist(db: EchoDatabase): void {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const tmp = `${DB_FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
      fs.renameSync(tmp, DB_FILE);
    } catch (err) {
      console.warn('[EchoStore] Failed to persist DB:', err);
    }
  }

  public recordAudit(actor: string, role: string, action: string, resource: string, detail: string, ip?: string): void {
    this.data.auditLogs.unshift({
      id: `aud_${crypto.randomBytes(4).toString('hex')}`,
      timestamp: new Date().toISOString(),
      actor,
      role,
      action,
      resource,
      detail,
      ip,
    });
    if (this.data.auditLogs.length > 250) {
      this.data.auditLogs = this.data.auditLogs.slice(0, 250);
    }
  }

  public notify(title: string, message: string, severity: 'info' | 'warning' | 'critical' | 'success', projectId?: string): void {
    this.data.notifications.unshift({
      id: `ntf_${crypto.randomBytes(4).toString('hex')}`,
      projectId,
      timestamp: new Date().toISOString(),
      title,
      message,
      severity,
      read: false,
    });
    if (this.data.notifications.length > 60) {
      this.data.notifications = this.data.notifications.slice(0, 60);
    }
  }
}

export const db = new EchoStore();
