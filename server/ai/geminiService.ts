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
import type { GitHubRepoContext } from '../integrations/github.ts';

function formatRepoContextBlock(repoContext?: GitHubRepoContext | null): string {
  if (!repoContext) return '';
  const commitsText = repoContext.recentCommits
    .slice(0, 6)
    .map((c) => `- ${c.sha}: ${c.message} (${c.author})`)
    .join('\n');
  const filesText = repoContext.files
    .map((f) => `--- FILE: ${f.path} ---\n${f.content}`)
    .join('\n\n');
  return [
    `CONNECTED GITHUB REPOSITORY (ground your analysis strictly in THIS repository — do NOT invent or mention unrelated demo services like Orders API or Aurora Commerce):`,
    `Repository: ${repoContext.repoFullName} (branch: ${repoContext.branch})`,
    `Primary language: ${repoContext.primaryLanguage}. Description: ${repoContext.description}`,
    `Repository files (${repoContext.filePaths.length} sampled):\n${repoContext.filePaths.slice(0, 50).join(', ') || 'None'}`,
    `Recent commits:\n${commitsText || 'None'}`,
    filesText ? `Key source file snippets:\n${filesText}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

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
  repoContext?: GitHubRepoContext | null;
}): Promise<RootCauseAnalysis> {
  const { incident, logs, metrics, services, repoContext } = params;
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
        formatRepoContextBlock(repoContext),
        `Recent logs:\n${relatedLogs.map((l) => `[${l.level}] ${l.serviceName}: ${l.message}${l.stackTrace ? ` | ${l.stackTrace.split('\n')[0]}` : ''}`).join('\n') || 'None'}`,
        `Recent metrics:\n${recentMetrics.map((m) => `cpu=${m.cpuPct}% mem=${m.memoryPct}% api=${m.apiLatencyMs}ms db=${m.dbLatencyMs}ms err=${m.errorRatePct}%`).join('\n') || 'None'}`,
        `Dependency neighborhood: ${affectedServiceNames.join(', ') || incident.serviceName}`,
        `Separate directly verified evidence (citing actual file paths, commits, or logs when provided) from unverified hypotheses, and explicitly note uncertainty.`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: prompt,
        system_instruction:
          'You are a careful site reliability engineer. Never invent logs, fake certainty, or reference unrelated demo repos. Ground every claim in the provided incident, logs, and connected repository files.',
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
        sourceRepo: repoContext?.repoFullName,
        sourceBranch: repoContext?.branch,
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
        `Gemini API request failed (${err instanceof Error ? err.message : 'unknown error'}). Returned rule-based analysis instead.`,
        repoContext
      );
    }
  }

  return buildRuleBasedRca(
    incident,
    relatedLogs,
    recentMetrics,
    affectedServiceNames,
    'GEMINI_API_KEY is not configured in the server environment. Using transparent rule-based fallback analyzer.',
    repoContext
  );
}

function buildRuleBasedRca(
  incident: Incident,
  relatedLogs: LogEntry[],
  recentMetrics: MetricPoint[],
  affectedServiceNames: string[],
  fallbackReason: string,
  repoContext?: GitHubRepoContext | null
): RootCauseAnalysis {
  const errCount = relatedLogs.filter((l) => l.level === 'ERROR' || l.level === 'FATAL').length;
  const peakDb = Math.max(0, ...recentMetrics.map((m) => m.dbLatencyMs));
  const peakMem = Math.max(0, ...recentMetrics.map((m) => m.memoryPct));
  const peakApi = Math.max(0, ...recentMetrics.map((m) => m.apiLatencyMs));
  const text = `${incident.title} ${incident.summary} ${relatedLogs.map((l) => l.message).join(' ')}`.toLowerCase();

  let suspected = repoContext
    ? `Potential reliability or error-handling risk identified in ${repoContext.repoFullName} (${repoContext.primaryLanguage}).`
    : `Resource contention or unhandled upstream timeout within ${incident.serviceName}.`;
  let confidence = repoContext ? 62 : 58;
  const hypotheses: string[] = [];
  const nextSteps: string[] = [];

  if (text.includes('pool') || text.includes('connection') || text.includes('postgres') || text.includes('db') || peakDb > 130) {
    suspected = `Likely database connection-pool exhaustion or missing index amplification triggered by ${incident.serviceName}.`;
    confidence = 72;
    hypotheses.push('Long-running transactions may be holding pooled connections past request timeout.');
    hypotheses.push('Traffic bursts could exceed max_pool_size before autoscaling or queuing kicks in.');
    nextSteps.push('Cap connection checkout timeout and enable bounded retry backoff with jitter.');
    nextSteps.push('Inspect slow-query logs for unindexed joins during the incident window.');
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
  } else if (repoContext) {
    const sampleFiles = repoContext.files.map((f) => f.path).slice(0, 3).join(', ');
    hypotheses.push(`Review input validation, exception handling, and timeouts in ${sampleFiles || repoContext.repoFullName}.`);
    nextSteps.push(`Inspect recent commits on branch "${repoContext.branch}" for ${repoContext.repoFullName}.`);
    nextSteps.push('Add automated regression tests for critical code paths before deployment.');
  } else {
    hypotheses.push('Recent configuration or dependency change may have altered serialization or validation paths.');
    nextSteps.push('Correlate commit timestamps in GitHub Integration with the first WARN/ERROR log entry.');
  }

  const evidence: string[] = repoContext
    ? [
        `Scanned connected repository ${repoContext.repoFullName} (branch: ${repoContext.branch}, ${repoContext.filePaths.length} files sampled).`,
        `Read ${repoContext.files.length} source files: ${repoContext.files.map((f) => f.path).join(', ') || 'metadata only'}.`,
        `Observed ${repoContext.recentCommits.length} recent commit(s); latest: "${repoContext.recentCommits[0]?.message || 'n/a'}".`,
      ]
    : [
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
    sourceRepo: repoContext?.repoFullName,
    sourceBranch: repoContext?.branch,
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
  repoContext?: GitHubRepoContext | null;
}): Promise<CodeFixSuggestion> {
  const { incident, rca, repoContext } = params;
  const ai = getGeminiClient();

  if (ai) {
    try {
      const prompt = [
        `Generate a safe, minimal code-fix suggestion for incident: "${incident.title}".`,
        `Service: ${incident.serviceName}. Summary: ${incident.summary}`,
        rca ? `Root-cause hypothesis: ${rca.suspectedRootCause}` : '',
        formatRepoContextBlock(repoContext),
        repoContext
          ? `Use an actual filePath and real snippet from ${repoContext.repoFullName} above for originalCode, matching its programming language.`
          : '',
        `Provide originalCode, suggestedCode (fixed snippet with defensive checks), explanation, filePath, language, riskLevel ("low"|"medium"|"high"), and riskNotes.`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: prompt,
        system_instruction:
          'You are a senior software engineer proposing minimal, reviewable patches. Ground filePath and originalCode strictly in the provided connected repository whenever present. Never claim changes are automatically applied.',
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
        sourceRepo: repoContext?.repoFullName,
        sourceBranch: repoContext?.branch,
        filePath: parsed.filePath,
        language: repoContext?.primaryLanguage?.toLowerCase() || 'typescript',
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
        `Gemini API request failed (${err instanceof Error ? err.message : 'unknown error'}). Returned rule-based patch suggestion.`,
        repoContext
      );
    }
  }

  return buildRuleBasedFix(
    incident,
    'GEMINI_API_KEY is not configured in the server environment. Using transparent rule-based fallback patch template.',
    repoContext
  );
}

function buildRuleBasedFix(
  incident: Incident,
  fallbackReason: string,
  repoContext?: GitHubRepoContext | null
): CodeFixSuggestion {
  const lower = `${incident.title} ${incident.summary}`.toLowerCase();
  const isMemory = lower.includes('memory') || lower.includes('leak') || lower.includes('heap');
  const isTimeout = lower.includes('timeout') || lower.includes('gateway') || lower.includes('latency');

  let filePath = repoContext?.files[0]?.path || 'src/services/orderRepository.ts';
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
    sourceRepo: repoContext?.repoFullName,
    sourceBranch: repoContext?.branch,
    filePath,
    language: repoContext?.primaryLanguage?.toLowerCase() || 'typescript',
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
  repoContext?: GitHubRepoContext | null;
}): Promise<GeneratedTest> {
  const { incident, rca, repoContext } = params;
  const ai = getGeminiClient();

  if (ai) {
    try {
      const prompt = [
        `Create a self-contained JavaScript regression test that runs inside a restricted Node vm sandbox.`,
        `Incident: "${incident.title}". Service: ${incident.serviceName}. Summary: ${incident.summary}.`,
        rca ? `Root cause: ${rca.suspectedRootCause}` : '',
        formatRepoContextBlock(repoContext),
        `Available globals in sandbox: assert.equal(a,b), assert.ok(cond,msg), assert.throws(fn), console.log(...). No require/import/fetch/fs.`,
        `Write clean executable JS test code modeling the real behavior/invariant from the incident and connected repository, ending with console.log('PASS: ...').`,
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
        sourceRepo: repoContext?.repoFullName,
        sourceBranch: repoContext?.branch,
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
        `Gemini API request failed (${err instanceof Error ? err.message : 'unknown error'}). Returned rule-based regression test template.`,
        repoContext
      );
    }
  }

  return buildRuleBasedTest(
    incident,
    'GEMINI_API_KEY is not configured in the server environment. Using transparent rule-based regression test generator.',
    repoContext
  );
}

function buildRuleBasedTest(
  incident: Incident,
  fallbackReason: string,
  repoContext?: GitHubRepoContext | null
): GeneratedTest {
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
      sourceRepo: repoContext?.repoFullName,
      sourceBranch: repoContext?.branch,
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
    sourceRepo: repoContext?.repoFullName,
    sourceBranch: repoContext?.branch,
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

export async function analyzeConnectedRepository(params: {
  projectId: string;
  serviceId: string;
  serviceName: string;
  repoContext: GitHubRepoContext;
}): Promise<{ incident: Incident; rca: RootCauseAnalysis }> {
  const { projectId, serviceId, serviceName, repoContext } = params;
  const now = new Date().toISOString();
  const ai = getGeminiClient();

  let title = `Reliability & security review for ${repoContext.repoFullName}`;
  let summary = `Automated repository scan of ${repoContext.repoFullName} (branch: ${repoContext.branch}, ${repoContext.primaryLanguage}).`;
  let severity: Incident['severity'] = 'medium';
  let suspectedRootCause = `Potential resilience, input-validation, or error-handling gaps across ${repoContext.files.map((f) => f.path).slice(0, 3).join(', ') || repoContext.repoFullName}.`;
  let confidenceScore = 64;
  let uncertaintyNote = 'Generated from static inspection of repository metadata and key source files; runtime telemetry was not yet attached.';
  let verifiedEvidence: string[] = [
    `Connected repository: ${repoContext.repoFullName} on branch "${repoContext.branch}" (${repoContext.primaryLanguage}).`,
    `Sampled ${repoContext.filePaths.length} file paths and read ${repoContext.files.length} source files: ${repoContext.files.map((f) => f.path).join(', ') || 'none'}.`,
    `Latest commit: "${repoContext.recentCommits[0]?.message || 'n/a'}" (${repoContext.recentCommits[0]?.sha || 'n/a'}).`,
  ];
  let hypotheses: string[] = [
    'Review error handling, timeout limits, and dependency security checks in the primary entry files.',
    'Confirm test coverage exists for high-risk parsing, networking, or model inference routes.',
  ];
  let recommendedNextSteps: string[] = [
    `Inspect ${repoContext.files[0]?.path || 'main application entrypoint'} for unhandled exceptions or missing validation.`,
    'Generate a suggested patch in Code Fixer grounded in the connected repository.',
    'Create and run regression checks in Test Creator before merging changes.',
  ];
  let analysisSource: RootCauseAnalysis['analysisSource'] = 'rule-based-fallback';
  let modelUsed: string | undefined;
  let fallbackReason: string | undefined =
    'GEMINI_API_KEY is not configured in the server environment. Using transparent rule-based repository scan.';

  if (ai) {
    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: [
          `Review the connected GitHub repository below and identify the single most important real reliability, bug, error-handling, or security issue visible in the actual files and commits.`,
          formatRepoContextBlock(repoContext),
          `Do NOT invent files, services, or demo issues like Orders API or PostgreSQL pool exhaustion unless actually present in the repository snippets above. Cite actual file paths and commit messages.`,
        ].join('\n\n'),
        system_instruction:
          'You are a principal software reliability and security engineer reviewing a real GitHub repository. Only reference files, code, and commits actually provided in the prompt.',
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              summary: { type: 'string' },
              severity: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] },
              suspectedRootCause: { type: 'string' },
              confidenceScore: { type: 'number' },
              uncertaintyNote: { type: 'string' },
              verifiedEvidence: { type: 'array', items: { type: 'string' } },
              hypotheses: { type: 'array', items: { type: 'string' } },
              recommendedNextSteps: { type: 'array', items: { type: 'string' } },
            },
            required: [
              'title',
              'summary',
              'severity',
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
        title: string;
        summary: string;
        severity: Incident['severity'];
        suspectedRootCause: string;
        confidenceScore: number;
        uncertaintyNote: string;
        verifiedEvidence: string[];
        hypotheses: string[];
        recommendedNextSteps: string[];
      };

      title = parsed.title;
      summary = parsed.summary;
      severity = parsed.severity;
      suspectedRootCause = parsed.suspectedRootCause;
      confidenceScore = Math.max(20, Math.min(95, Math.round(parsed.confidenceScore)));
      uncertaintyNote = parsed.uncertaintyNote;
      verifiedEvidence = parsed.verifiedEvidence;
      hypotheses = parsed.hypotheses;
      recommendedNextSteps = parsed.recommendedNextSteps;
      analysisSource = 'gemini-api';
      modelUsed = 'gemini-helium';
      fallbackReason = undefined;
    } catch (err) {
      fallbackReason = `Gemini API request failed (${err instanceof Error ? err.message : 'unknown error'}). Returned rule-based repository scan.`;
    }
  }

  const incidentId = `inc_${crypto.randomBytes(4).toString('hex')}`;
  const incident: Incident = {
    id: incidentId,
    projectId,
    title,
    summary,
    serviceId,
    serviceName,
    severity,
    status: 'investigating',
    assignee: 'GitHub Repo Scan',
    createdAt: now,
    updatedAt: now,
    errorCount: 1,
    source: 'instrumented',
    tags: ['github-scan', repoContext.primaryLanguage.toLowerCase(), repoContext.branch],
    timeline: [
      {
        id: `tl_${crypto.randomBytes(3).toString('hex')}`,
        timestamp: now,
        actor: 'Project Echo Scanner',
        action: 'repo.scanned',
        detail: `Scanned ${repoContext.repoFullName} (${repoContext.branch}) — read ${repoContext.files.length} files and ${repoContext.recentCommits.length} commits.`,
      },
    ],
  };

  const rca: RootCauseAnalysis = {
    id: `rca_${crypto.randomBytes(4).toString('hex')}`,
    incidentId,
    projectId,
    createdAt: now,
    analysisSource,
    modelUsed,
    fallbackReason,
    sourceRepo: repoContext.repoFullName,
    sourceBranch: repoContext.branch,
    suspectedRootCause,
    confidenceScore,
    uncertaintyNote,
    verifiedEvidence,
    hypotheses,
    affectedServices: [serviceName],
    recommendedNextSteps,
  };

  return { incident, rca };
}
