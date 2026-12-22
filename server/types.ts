export type UserRole = 'admin' | 'engineer' | 'viewer';

export interface User {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  team: string;
  createdAt: string;
  lastLoginAt?: string;
  preferences: {
    theme: 'light' | 'dark';
    mood: 'sakura' | 'mint' | 'peach' | 'lavender';
    emailAlerts: boolean;
    criticalPush: boolean;
    weeklyDigest: boolean;
  };
}

export type PublicUser = Omit<User, 'passwordHash'>;

export type ServiceStatus = 'healthy' | 'degraded' | 'critical' | 'offline';

export interface ServiceNode {
  id: string;
  projectId: string;
  name: string;
  kind: 'frontend' | 'api' | 'database' | 'cache' | 'worker' | 'gateway' | 'external';
  status: ServiceStatus;
  version: string;
  uptimePct: number;
  avgLatencyMs: number;
  errorRatePct: number;
  cpuPct: number;
  memoryPct: number;
  rps: number;
  dependencies: string[];
  circuitBreakerThresholdMs: number;
  x: number;
  y: number;
}

export interface Project {
  id: string;
  name: string;
  slug: string;
  description: string;
  environment: 'production' | 'staging' | 'sandbox';
  healthStatus: 'healthy' | 'warning' | 'critical';
  healthScore: number;
  availabilityPct: number;
  monitoringEnabled: boolean;
  telemetrySource: 'simulated' | 'instrumented';
  repoFullName?: string;
  repoBranch?: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
}

export interface RepoConnection {
  id: string;
  projectId: string;
  provider: 'github';
  mode: 'live' | 'demo';
  repoFullName: string;
  defaultBranch: string;
  selectedBranch: string;
  branches: string[];
  webhookEnabled: boolean;
  webhookUrl: string;
  lastSyncAt: string;
  status: 'connected' | 'disconnected';
  permissions: string[];
  commits: Array<{
    sha: string;
    message: string;
    author: string;
    date: string;
    branch: string;
  }>;
}

export interface MetricPoint {
  id: string;
  projectId: string;
  timestamp: string;
  cpuPct: number;
  memoryPct: number;
  apiLatencyMs: number;
  dbLatencyMs: number;
  requestRateRps: number;
  errorRatePct: number;
  uptimePct: number;
  source: 'simulated' | 'instrumented';
  scenario?: string;
  anomalyScore?: number;
  isAnomaly?: boolean;
}

export type LogLevel = 'INFO' | 'WARN' | 'ERROR' | 'FATAL';

export interface LogEntry {
  id: string;
  projectId: string;
  serviceId: string;
  serviceName: string;
  timestamp: string;
  level: LogLevel;
  message: string;
  traceId: string;
  incidentId?: string;
  fingerprint: string;
  stackTrace?: string;
  metadata?: Record<string, string | number | boolean>;
  source: 'simulated' | 'instrumented' | 'github-scan';
}

export type IncidentSeverity = 'low' | 'medium' | 'high' | 'critical';
export type IncidentStatus = 'active' | 'investigating' | 'resolved' | 'rejected';

export interface IncidentTimelineItem {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  detail: string;
}

export interface Incident {
  id: string;
  projectId: string;
  title: string;
  summary: string;
  serviceId: string;
  serviceName: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  assignee: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
  mttrMinutes?: number;
  errorCount: number;
  source: 'simulated' | 'instrumented';
  tags: string[];
  timeline: IncidentTimelineItem[];
}

export interface RootCauseAnalysis {
  id: string;
  incidentId: string;
  projectId: string;
  createdAt: string;
  analysisSource: 'gemini-api' | 'rule-based-fallback';
  modelUsed?: string;
  fallbackReason?: string;
  sourceRepo?: string;
  sourceBranch?: string;
  suspectedRootCause: string;
  confidenceScore: number;
  uncertaintyNote: string;
  verifiedEvidence: string[];
  hypotheses: string[];
  affectedServices: string[];
  recommendedNextSteps: string[];
}

export interface CodeFixSuggestion {
  id: string;
  incidentId: string;
  projectId: string;
  createdAt: string;
  analysisSource: 'gemini-api' | 'rule-based-fallback';
  modelUsed?: string;
  fallbackReason?: string;
  sourceRepo?: string;
  sourceBranch?: string;
  filePath: string;
  language: string;
  title: string;
  explanation: string;
  riskLevel: 'low' | 'medium' | 'high';
  riskNotes: string[];
  originalCode: string;
  suggestedCode: string;
  unifiedDiff: string;
  status: 'draft' | 'tested' | 'approved' | 'rejected' | 'deployed';
  prUrl?: string;
  prNumber?: number;
  reviewedBy?: string;
  reviewedAt?: string;
}

export type SimulationScenario =
  | 'api_latency'
  | 'db_outage'
  | 'server_overload'
  | 'service_unavailable'
  | 'cache_stampede';

export interface SimulationRun {
  id: string;
  projectId: string;
  createdAt: string;
  scenario: SimulationScenario;
  targetServiceId: string;
  targetServiceName: string;
  intensityPct: number;
  durationSec: number;
  blastRadiusPct: number;
  predictedDowntimeMin: number;
  affectedServices: Array<{
    serviceId: string;
    serviceName: string;
    impactLevel: 'direct' | 'cascading' | 'degraded' | 'unaffected';
    baselineLatencyMs: number;
    projectedLatencyMs: number;
    projectedErrorPct: number;
    notes: string;
  }>;
  summary: string;
  recommendations: string[];
  mode: 'virtual-model';
}

export interface PredictionSnapshot {
  id: string;
  projectId: string;
  createdAt: string;
  modelName: string;
  sampleSize: number;
  riskScore: number;
  riskLevel: 'low' | 'moderate' | 'elevated' | 'high';
  confidencePct: number;
  uncertaintyRange: [number, number];
  anomalyCount: number;
  horizonMinutes: number;
  caveat: string;
  signals: Array<{
    metric: string;
    currentValue: number;
    baselineValue: number;
    trendPerStep: number;
    zScore: number;
    contributionPct: number;
    unit: string;
  }>;
  preventiveActions: string[];
  forecastSeries: Array<{
    step: string;
    actualLatency?: number;
    predictedLatency: number;
    anomalyScore: number;
    riskBandHigh: number;
    riskBandLow: number;
  }>;
}

export interface GeneratedTest {
  id: string;
  projectId: string;
  incidentId: string;
  incidentTitle: string;
  createdAt: string;
  analysisSource: 'gemini-api' | 'rule-based-fallback';
  modelUsed?: string;
  fallbackReason?: string;
  sourceRepo?: string;
  sourceBranch?: string;
  name: string;
  description: string;
  bugConditions: string[];
  testType: 'unit' | 'integration' | 'regression';
  code: string;
  approvalStatus: 'pending' | 'approved' | 'rejected';
  lastRunStatus?: 'passed' | 'failed' | 'error';
  lastRunDurationMs?: number;
  coverageEstimatePct?: number;
}

export interface TestExecution {
  id: string;
  projectId: string;
  testId?: string;
  suiteName: string;
  testType: 'unit' | 'integration' | 'regression';
  executedAt: string;
  status: 'passed' | 'failed' | 'timeout' | 'error';
  durationMs: number;
  passedCount: number;
  failedCount: number;
  sandboxLimits: {
    engine: string;
    timeoutMs: number;
    networkAccess: 'disabled';
    filesystemAccess: 'disabled';
    productionSecrets: 'blocked';
  };
  logs: string[];
}

export interface DeploymentRecord {
  id: string;
  projectId: string;
  fixId: string;
  incidentId: string;
  title: string;
  environment: 'staging' | 'production';
  status: 'pending_approval' | 'approved' | 'deployed' | 'rolled_back' | 'rejected';
  requestedBy: string;
  approvedBy?: string;
  createdAt: string;
  deployedAt?: string;
  rollbackAt?: string;
  commitSha: string;
  prNumber?: number;
  testStatus: 'passed' | 'failed' | 'untested';
  notes: string;
}

export interface NotificationItem {
  id: string;
  projectId?: string;
  timestamp: string;
  title: string;
  message: string;
  severity: 'info' | 'warning' | 'critical' | 'success';
  read: boolean;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actor: string;
  role: string;
  action: string;
  resource: string;
  detail: string;
  ip?: string;
}

export interface ResetTokenRecord {
  email: string;
  token: string;
  expiresAt: number;
}

export interface OtelSpan {
  id: string;
  projectId: string;
  incidentId?: string;
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  serviceId: string;
  serviceName: string;
  operation: string;
  kind: 'SERVER' | 'CLIENT' | 'INTERNAL';
  timestamp: string;
  startOffsetMs: number;
  durationMs: number;
  status: 'OK' | 'WARNING' | 'ERROR';
  attributes: Record<string, string | number | boolean>;
  source: 'ingested' | 'reconstructed';
}

export type TimeMachineEventPhase = 'before' | 'warning' | 'during' | 'after';
export type TimeMachineEventCategory = 'deployment' | 'commit' | 'metric' | 'log' | 'trace' | 'incident';

export interface TimeMachineMetricSnapshot {
  cpuPct: number;
  memoryPct: number;
  apiLatencyMs: number;
  dbLatencyMs: number;
  errorRatePct: number;
  requestRateRps: number;
  dbPoolUsedPct: number;
}

export interface TimeMachineEvent {
  id: string;
  timestamp: string;
  relativeLabel: string;
  phase: TimeMachineEventPhase;
  category: TimeMachineEventCategory;
  severity: 'healthy' | 'info' | 'warning' | 'error' | 'critical';
  serviceName: string;
  title: string;
  detail: string;
  traceId?: string;
  isEarliestWarning?: boolean;
  metricSnapshot: TimeMachineMetricSnapshot;
}

export interface StateComparisonMetric {
  key: string;
  label: string;
  unit: string;
  healthyValue: number;
  failedValue: number;
  deltaPct: number;
  status: 'improved' | 'stable' | 'degraded' | 'critical';
}

export interface TimeMachineServiceStep {
  step: number;
  serviceId: string;
  serviceName: string;
  kind: ServiceNode['kind'];
  status: ServiceStatus;
  baselineLatencyMs: number;
  peakLatencyMs: number;
  errorRatePct: number;
  offsetLabel: string;
  summary: string;
}

export interface TimeMachineSnapshot {
  incident: Incident;
  project: {
    id: string;
    name: string;
    repoFullName?: string;
    repoBranch?: string;
  };
  earliestWarning: TimeMachineEvent | null;
  warningLeadMinutes: number;
  healthyState: {
    timestamp: string;
    commitSha: string;
    label: string;
    metrics: TimeMachineMetricSnapshot;
  };
  failedState: {
    timestamp: string;
    commitSha: string;
    label: string;
    metrics: TimeMachineMetricSnapshot;
  };
  comparison: StateComparisonMetric[];
  events: TimeMachineEvent[];
  traces: OtelSpan[];
  serviceSequence: TimeMachineServiceStep[];
  metricSeries: Array<{
    timestamp: string;
    label: string;
    apiLatencyMs: number;
    dbLatencyMs: number;
    errorRatePct: number;
    cpuPct: number;
    memoryPct: number;
    requestRateRps: number;
    dbPoolUsedPct: number;
    eventIndex: number;
  }>;
  windowMeta: {
    startTime: string;
    endTime: string;
    totalEvents: number;
    logCount: number;
    traceCount: number;
    metricCount: number;
    deployCount: number;
    cacheHit: boolean;
    generatedAt: string;
  };
}

export interface EchoDatabase {
  schemaVersion: number;
  users: User[];
  resetTokens: ResetTokenRecord[];
  projects: Project[];
  services: ServiceNode[];
  repos: RepoConnection[];
  metrics: MetricPoint[];
  logs: LogEntry[];
  incidents: Incident[];
  rcas: RootCauseAnalysis[];
  codeFixes: CodeFixSuggestion[];
  simulations: SimulationRun[];
  predictions: PredictionSnapshot[];
  generatedTests: GeneratedTest[];
  testExecutions: TestExecution[];
  deployments: DeploymentRecord[];
  notifications: NotificationItem[];
  auditLogs: AuditLogEntry[];
  spans?: OtelSpan[];
}
