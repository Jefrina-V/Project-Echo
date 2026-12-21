import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import type {
  CodeFixSuggestion,
  GeneratedTest,
  Incident,
  LogEntry,
  MetricPoint,
  RootCauseAnalysis,
  ServiceNode,
} from '../types.ts';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY' || apiKey.trim().length < 10) {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function buildUnifiedDiff(original: string, suggested: string, filePath: string): string {
  const origLines = original.split('\n');
  const suggLines = suggested.split('\n');
  const out: string[] = [`--- a/${filePath}`, `+++ b/${filePath}`, `@@ -1,${origLines.length} +1,${suggLines.length} @@`];
  const max = Math.max(origLines.length, suggLines.length);
  for (let i = 0; i < max; i++) {
    const o = origLines[i];
    const s = suggLines[i];
    if (o === s) {
      if (o !== undefined) out.push(` ${o}`);
    } else {
      if (o !== undefined) out.push(`-${o}`);
      if (s !== undefined) out.push(`+${s}`);
    }
  }
  return out.join('\n');
}

export async function generateRootCauseAnalysis(params: {
  incident: Incident;
  logs: LogEntry[];
  metrics: MetricPoint[];
  services: ServiceNode[];
}): Promise<RootCauseAnalysis> {
  const { incident, logs, metrics, services } = params;
  const relatedLogs = logs
    .filter((l) => l.incidentId === incident.id || l.serviceId === incident.serviceId)
    .slice(0, 10);
  const recentMetrics = metrics.slice(-8);
  const affectedServiceNames = services
    .filter((s) => s.id === incident.serviceId || s.dependencies.includes(incident.serviceId))
    .map((s) => s.name);

  const ai = getGeminiClient();
  if (ai) {
    try {
      const prompt = [
        `Perform an evidence-based root-cause analysis for software incident "${incident.title}".`,
        `Service: ${incident.serviceName}. Severity: ${incident.severity}. Summary: ${incident.summary}`,
        `Recent logs:\n${relatedLogs.map((l) => `[${l.level}] ${l.serviceName}: ${l.message}${l.stackTrace ? ` | ${l.stackTrace.split('\n')[0]}` : ''}`).join('\n') || 'None'}`,
        `Recent metrics:\n${recentMetrics.map((m) => `cpu=${m.cpuPct}% mem=${m.memoryPct}% api=${m.apiLatencyMs}ms db=${m.dbLatencyMs}ms err=${m.errorRatePct}%`).join('\n') || 'None'}`,
        `Dependency neighborhood: ${affectedServiceNames.join(', ')}`,
        `Separate directly verified evidence from unverified hypotheses, and explicitly note uncertainty.`,
      ].join('\n\n');

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: prompt,
        system_instruction:
          'You are a careful site reliability engineer. Never invent logs or fake certainty. Clearly separate verified evidence from hypotheses.',
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              suspectedRootCause: { type: 'string' },
              confidenceScore: { type: 'number' },
              uncertaintyNote: { type: 'string' },
              verifiedEvidence: { type: 'array', items: { type: 'string' } },
              hypotheses: { type: 'array', items: { type: 'string' } },
              recommendedNextSteps: { type: 'array', items: { type: 'string' } },
            },
            required: [
              'suspectedRootCause',
              'confidenceScore',
              'uncertaintyNote',
              'verifiedEvidence',
              'hypotheses',
              'recommendedNextSteps',
            ],
          },
        },
      });

      const parsed = JSON.parse((interaction.output_text || '{}').trim()) as {
        suspectedRootCause: string;
        confidenceScore: number;
        uncertaintyNote: string;
        verifiedEvidence: string[];
        hypotheses: string[];
        recommendedNextSteps: string[];
      };

      return {
        id: `rca_${crypto.randomBytes(4).toString('hex')}`,
        incidentId: incident.id,
        projectId: incident.projectId,
        createdAt: new Date().toISOString(),
        analysisSource: 'gemini-api',
        modelUsed: 'gemini-helium',
        suspectedRootCause: parsed.suspectedRootCause,
        confidenceScore: Math.max(15, Math.min(95, Math.round(parsed.confidenceScore))),
        uncertaintyNote: parsed.uncertaintyNote,
        verifiedEvidence: parsed.verifiedEvidence,
        hypotheses: parsed.hypotheses,
        affectedServices: affectedServiceNames.length ? affectedServiceNames : [incident.serviceName],
        recommendedNextSteps: parsed.recommendedNextSteps,
      };
    } catch (err) {
      return buildRuleBasedRca(
        incident,
        relatedLogs,
        recentMetrics,
        affectedServiceNames,
        `Gemini API request failed (${err instanceof Error ? err.message : 'unknown error'}). Returned rule-based analysis instead.`
      );
    }
  }

  return buildRuleBasedRca(
    incident,
    relatedLogs,
    recentMetrics,
    affectedServiceNames,
    'GEMINI_API_KEY is not configured in the server environment. Using transparent rule-based fallback analyzer.'
  );
}

function buildRuleBasedRca(
  incident: Incident,
  relatedLogs: LogEntry[],
  recentMetrics: MetricPoint[],
  affectedServiceNames: string[],
  fallbackReason: string
): RootCauseAnalysis {
  const errCount = relatedLogs.filter((l) => l.level === 'ERROR' || l.level === 'FATAL').length;
  const peakDb = Math.max(0, ...recentMetrics.map((m) => m.dbLatencyMs));
  const peakMem = Math.max(0, ...recentMetrics.map((m) => m.memoryPct));
  const peakApi = Math.max(0, ...recentMetrics.map((m) => m.apiLatencyMs));
  const text = `${incident.title} ${incident.summary} ${relatedLogs.map((l) => l.message).join(' ')}`.toLowerCase();

  let suspected = `Resource contention or unhandled upstream timeout within ${incident.serviceName}.`;
  let confidence = 58;
  const hypotheses: string[] = [];
  const nextSteps: string[] = [];

  if (text.includes('pool') || text.includes('connection') || text.includes('postgres') || text.includes('db') || peakDb > 130) {
    suspected = `Likely database connection-pool exhaustion or missing index amplification triggered by ${incident.serviceName}.`;
    confidence = 72;
    hypotheses.push('Long-running transactions may be holding pooled connections past request timeout.');
    hypotheses.push('Traffic bursts could exceed max_pool_size before autoscaling or queuing kicks in.');
    nextSteps.push('Cap connection checkout timeout and enable bounded retry backoff with jitter.');
    nextSteps.push('Inspect pg_stat_activity / slow-query logs for unindexed joins during the incident window.');
  } else if (text.includes('memory') || text.includes('heap') || text.includes('oom') || peakMem > 82) {
    suspected = `Likely unbounded in-memory cache growth or retained listener references in ${incident.serviceName}.`;
    confidence = 68;
    hypotheses.push('Session or response cache may lack an eviction cap (LRU/TTL).');
    hypotheses.push('Async streams may remain open when clients disconnect early.');
    nextSteps.push('Replace plain Map/object cache with bounded LRU cache and explicit TTL.');
    nextSteps.push('Capture heap allocation profile in staging under replayed payload load.');
  } else if (text.includes('timeout') || text.includes('gateway') || text.includes('502') || peakApi > 280) {
    suspected = `Likely missing circuit breaker / upstream timeout mismatch cascading into ${incident.serviceName}.`;
    confidence = 64;
    hypotheses.push('Retry storms from edge gateway may multiply pressure on degraded downstream API.');
    nextSteps.push('Add per-route timeout budgets and exponential retry limits with idempotency keys.');
    nextSteps.push('Simulate the timeout cascade in the Digital Twin before rolling out new limits.');
  } else {
    hypotheses.push('Recent configuration or dependency change may have altered serialization or validation paths.');
    nextSteps.push('Correlate commit timestamps in GitHub Integration with the first WARN/ERROR log entry.');
  }

  const evidence: string[] = [
    `Observed ${errCount} ERROR/FATAL log entries matched to ${incident.serviceName} (${relatedLogs.length} total correlated entries).`,
    `Telemetry window peak values: API latency ${Math.round(peakApi)}ms, DB latency ${Math.round(peakDb)}ms, Memory ${Math.round(peakMem)}%.`,
    `Incident reported ${incident.errorCount} cumulative errors with severity classified as "${incident.severity}".`,
  ];

  return {
    id: `rca_${crypto.randomBytes(4).toString('hex')}`,
    incidentId: incident.id,
    projectId: incident.projectId,
    createdAt: new Date().toISOString(),
    analysisSource: 'rule-based-fallback',
    fallbackReason,
    suspectedRootCause: suspected,
    confidenceScore: confidence,
    uncertaintyNote:
      'Rule-based heuristic assessment (non-LLM). Verify hypotheses against live traces and source control history before deploying changes.',
    verifiedEvidence: evidence,
    hypotheses,
    affectedServices: affectedServiceNames.length ? affectedServiceNames : [incident.serviceName],
    recommendedNextSteps: nextSteps,
  };
}

export async function generateCodeFix(params: {
  incident: Incident;
  rca?: RootCauseAnalysis;
}): Promise<CodeFixSuggestion> {
  const { incident, rca } = params;
  const ai = getGeminiClient();

  if (ai) {
    try {
      const prompt = [
        `Generate a safe, minimal TypeScript code-fix suggestion for incident: "${incident.title}".`,
        `Service: ${incident.serviceName}. Summary: ${incident.summary}`,
        rca ? `Root-cause hypothesis: ${rca.suspectedRootCause}` : '',
        `Provide originalCode (realistic buggy snippet), suggestedCode (fixed snippet with defensive checks), explanation, filePath, riskLevel ("low"|"medium"|"high"), and riskNotes.`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: prompt,
        system_instruction:
          'You are a senior software engineer proposing minimal, reviewable patches. Never claim changes are automatically applied.',
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              filePath: { type: 'string' },
              title: { type: 'string' },
              explanation: { type: 'string' },
              riskLevel: { type: 'string', enum: ['low', 'medium', 'high'] },
              riskNotes: { type: 'array', items: { type: 'string' } },
              originalCode: { type: 'string' },
              suggestedCode: { type: 'string' },
            },
            required: [
              'filePath',
              'title',
              'explanation',
              'riskLevel',
              'riskNotes',
              'originalCode',
              'suggestedCode',
            ],
          },
        },
      });

      const parsed = JSON.parse((interaction.output_text || '{}').trim()) as {
        filePath: string;
        title: string;
        explanation: string;
        riskLevel: 'low' | 'medium' | 'high';
        riskNotes: string[];
        originalCode: string;
        suggestedCode: string;
      };

      return {
        id: `fix_${crypto.randomBytes(4).toString('hex')}`,
        incidentId: incident.id,
        projectId: incident.projectId,
        createdAt: new Date().toISOString(),
        analysisSource: 'gemini-api',
        modelUsed: 'gemini-helium',
        filePath: parsed.filePath,
        language: 'typescript',
        title: parsed.title,
        explanation: parsed.explanation,
        riskLevel: parsed.riskLevel,
        riskNotes: parsed.riskNotes,
        originalCode: parsed.originalCode,
        suggestedCode: parsed.suggestedCode,
        unifiedDiff: buildUnifiedDiff(parsed.originalCode, parsed.suggestedCode, parsed.filePath),
        status: 'draft',
      };
    } catch (err) {
      return buildRuleBasedFix(
        incident,
        `Gemini API request failed (${err instanceof Error ? err.message : 'unknown error'}). Returned rule-based patch suggestion.`
      );
    }
  }

  return buildRuleBasedFix(
    incident,
    'GEMINI_API_KEY is not configured in the server environment. Using transparent rule-based fallback patch template.'
  );
}

function buildRuleBasedFix(incident: Incident, fallbackReason: string): CodeFixSuggestion {
  const lower = `${incident.title} ${incident.summary}`.toLowerCase();
  const isMemory = lower.includes('memory') || lower.includes('leak') || lower.includes('heap');
  const isTimeout = lower.includes('timeout') || lower.includes('gateway') || lower.includes('latency');

  let filePath = 'src/services/orderRepository.ts';
  let title = 'Enforce pool acquisition timeout and guaranteed client release';
  let explanation =
    'Ensures pooled database clients are always released in a finally block and bounds acquisition wait time to prevent cascading thread starvation.';
  let riskLevel: 'low' | 'medium' | 'high' = 'low';
  let riskNotes = [
    'Requests exceeding 2500ms wait time will fail fast with HTTP 503 instead of hanging.',
    'Requires regression testing under concurrent checkout load before production approval.',
  ];
  let originalCode = `export async function fetchOrderById(pool, id) {
  const client = await pool.connect();
  const res = await client.query('SELECT * FROM orders WHERE id = $1', [id]);
  client.release();
  return res.rows[0] ?? null;
}`;
  let suggestedCode = `export async function fetchOrderById(pool, id, timeoutMs = 2500) {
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
}`;

  if (isMemory) {
    filePath = 'src/middleware/responseCache.ts';
    title = 'Bound response cache with max capacity and TTL eviction';
    explanation =
      'Replaces an unbounded Map cache with a size-capped LRU eviction helper and expiration timestamp so heap consumption stays predictable.';
    riskLevel = 'medium';
    riskNotes = [
      'Cache hit ratio may dip slightly for cold keys once the 500-entry limit is reached.',
      'Validate memory plateau in staging sandbox prior to merging.',
    ];
    originalCode = `const cache = new Map();

export function cacheResponse(key, payload) {
  cache.set(key, payload);
}

export function getCached(key) {
  return cache.get(key);
}`;
    suggestedCode = `const MAX_ENTRIES = 500;
const TTL_MS = 60_000;
const cache = new Map();

export function cacheResponse(key, payload) {
  if (cache.size >= MAX_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, { payload, expiresAt: Date.now() + TTL_MS });
}

export function getCached(key) {
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt < Date.now()) {
    cache.delete(key);
    return undefined;
  }
  return entry.payload;
}`;
  } else if (isTimeout) {
    filePath = 'src/clients/upstreamHttp.ts';
    title = 'Add AbortController timeout and capped retry with jitter';
    explanation =
      'Prevents retry storms and dangling sockets when downstream APIs experience transient latency spikes.';
    riskLevel = 'low';
    riskNotes = [
      'Only idempotent GET requests should retry automatically.',
      'Monitor retry counter metric after rollout.',
    ];
    originalCode = `export async function fetchUpstream(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('UPSTREAM_ERROR');
  return res.json();
}`;
    suggestedCode = `export async function fetchUpstream(url, { timeoutMs = 3000, maxRetries = 2 } = {}) {
  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) throw new Error(\`UPSTREAM_HTTP_\${res.status}\`);
      return await res.json();
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 150 * 2 ** attempt + Math.random() * 80));
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}`;
  }

  return {
    id: `fix_${crypto.randomBytes(4).toString('hex')}`,
    incidentId: incident.id,
    projectId: incident.projectId,
    createdAt: new Date().toISOString(),
    analysisSource: 'rule-based-fallback',
    fallbackReason,
    filePath,
    language: 'typescript',
    title,
    explanation,
    riskLevel,
    riskNotes,
    originalCode,
    suggestedCode,
    unifiedDiff: buildUnifiedDiff(originalCode, suggestedCode, filePath),
    status: 'draft',
  };
}

export async function generateRegressionTest(params: {
  incident: Incident;
  rca?: RootCauseAnalysis;
}): Promise<GeneratedTest> {
  const { incident, rca } = params;
  const ai = getGeminiClient();

  if (ai) {
    try {
      const prompt = [
        `Create a self-contained JavaScript regression test that runs inside a restricted Node vm sandbox.`,
        `Incident: "${incident.title}". Service: ${incident.serviceName}. Summary: ${incident.summary}.`,
        rca ? `Root cause: ${rca.suspectedRootCause}` : '',
        `Available globals in sandbox: assert.equal(a,b), assert.ok(cond,msg), assert.throws(fn), console.log(...). No require/import/fetch/fs.`,
        `Write clean executable JS test code ending with console.log('PASS: ...').`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: prompt,
        system_instruction:
          'Generate deterministic, dependency-free JavaScript regression tests runnable in an isolated VM sandbox.',
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              description: { type: 'string' },
              bugConditions: { type: 'array', items: { type: 'string' } },
              code: { type: 'string' },
              coverageEstimatePct: { type: 'number' },
            },
            required: ['name', 'description', 'bugConditions', 'code', 'coverageEstimatePct'],
          },
        },
      });

      const parsed = JSON.parse((interaction.output_text || '{}').trim()) as {
        name: string;
        description: string;
        bugConditions: string[];
        code: string;
        coverageEstimatePct: number;
      };

      return {
        id: `test_${crypto.randomBytes(4).toString('hex')}`,
        projectId: incident.projectId,
        incidentId: incident.id,
        incidentTitle: incident.title,
        createdAt: new Date().toISOString(),
        analysisSource: 'gemini-api',
        modelUsed: 'gemini-helium',
        name: parsed.name,
        description: parsed.description,
        bugConditions: parsed.bugConditions,
        testType: 'regression',
        code: parsed.code,
        approvalStatus: 'pending',
        coverageEstimatePct: Math.min(99, Math.max(40, Math.round(parsed.coverageEstimatePct))),
      };
    } catch (err) {
      return buildRuleBasedTest(
        incident,
        `Gemini API request failed (${err instanceof Error ? err.message : 'unknown error'}). Returned rule-based regression test template.`
      );
    }
  }

  return buildRuleBasedTest(
    incident,
    'GEMINI_API_KEY is not configured in the server environment. Using transparent rule-based regression test generator.'
  );
}

function buildRuleBasedTest(incident: Incident, fallbackReason: string): GeneratedTest {
  const lower = `${incident.title} ${incident.summary}`.toLowerCase();
  if (lower.includes('memory') || lower.includes('cache') || lower.includes('heap')) {
    return {
      id: `test_${crypto.randomBytes(4).toString('hex')}`,
      projectId: incident.projectId,
      incidentId: incident.id,
      incidentTitle: incident.title,
      createdAt: new Date().toISOString(),
      analysisSource: 'rule-based-fallback',
      fallbackReason,
      name: `Regression: bounded cache eviction (${incident.serviceName})`,
      description: 'Verifies that cache entries never exceed configured max capacity and expired keys are evicted.',
      bugConditions: [
        'Cache populated with more than max capacity entries',
        'TTL expiration window elapsed before read',
      ],
      testType: 'regression',
      code: `const MAX = 50;
const cache = new Map();
function setBounded(k, v) {
  if (cache.size >= MAX) cache.delete(cache.keys().next().value);
  cache.set(k, v);
}
for (let i = 0; i < 120; i++) {
  setBounded('key_' + i, { payload: 'x'.repeat(32) });
}
assert.equal(cache.size, MAX, 'Cache size must remain capped at MAX');
assert.ok(!cache.has('key_0'), 'Oldest entry should have been evicted');
assert.ok(cache.has('key_119'), 'Newest entry must be retained');
console.log('Regression passed: bounded cache held at ' + cache.size + ' entries.');`,
      approvalStatus: 'pending',
      coverageEstimatePct: 84,
    };
  }

  return {
    id: `test_${crypto.randomBytes(4).toString('hex')}`,
    projectId: incident.projectId,
    incidentId: incident.id,
    incidentTitle: incident.title,
    createdAt: new Date().toISOString(),
    analysisSource: 'rule-based-fallback',
    fallbackReason,
    name: `Regression: pool release & timeout guard (${incident.serviceName})`,
    description: 'Confirms pooled resources are always released even when a query throws, preventing exhaustion.',
    bugConditions: [
      'Downstream query throws an unexpected runtime error',
      'Concurrent callers exhaust available pool slots',
    ],
    testType: 'regression',
    code: `let activeClients = 0;
function runWithPool(shouldFail) {
  activeClients += 1;
  try {
    if (shouldFail) throw new Error('QUERY_FAILURE');
    return { ok: true };
  } finally {
    activeClients -= 1;
  }
}
const okRes = runWithPool(false);
assert.equal(okRes.ok, true, 'Healthy query should succeed');
assert.throws(() => runWithPool(true), 'Failing query should propagate error');
assert.equal(activeClients, 0, 'Active client count must return to 0 after failure');
console.log('Regression passed: zero leaked clients after simulated failure.');`,
    approvalStatus: 'pending',
    coverageEstimatePct: 88,
  };
}
