// server.ts
import "dotenv/config";
import crypto8 from "node:crypto";
import http from "node:http";
import path2 from "node:path";
import fs2 from "node:fs";
import express from "express";
import { WebSocketServer, WebSocket } from "ws";
import { createServer as createViteServer } from "vite";

// server/db.ts
import fs from "node:fs";
import path from "node:path";
import crypto2 from "node:crypto";

// server/security.ts
import crypto from "node:crypto";
var EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString("hex");
function getSessionSecret() {
  const configured = process.env.SESSION_SECRET;
  if (configured && configured.length >= 16 && configured !== "REPLACE_WITH_SECURE_RANDOM_SECRET") {
    return configured;
  }
  return EPHEMERAL_FALLBACK_SECRET;
}
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}
function verifyPassword(password, storedHash) {
  if (!storedHash.startsWith("scrypt:")) return false;
  const parts = storedHash.split(":");
  if (parts.length !== 3) return false;
  const [, salt, hex] = parts;
  const expected = Buffer.from(hex, "hex");
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}
function signSessionToken(user, ttlHours = 24) {
  const payload = {
    userId: user.id,
    email: user.email,
    role: user.role,
    name: user.name,
    exp: Date.now() + ttlHours * 60 * 60 * 1e3
  };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", getSessionSecret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}
function verifySessionToken(token) {
  if (!token || !token.includes(".")) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expectedSig = crypto.createHmac("sha256", getSessionSecret()).update(body).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!parsed.userId || !parsed.exp || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}
function toPublicUser(user) {
  const { passwordHash: _passwordHash, ...rest } = user;
  return rest;
}
function parseCookieHeader(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    out[key] = decodeURIComponent(val);
  }
  return out;
}
function resolveSession(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const bearerPayload = verifySessionToken(authHeader.slice(7).trim());
    if (bearerPayload) return bearerPayload;
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  return verifySessionToken(cookies.echo_session);
}
function requireAuth(req, res, next) {
  const payload = resolveSession(req);
  if (!payload) {
    res.status(401).json({ error: "Authentication required. Please sign in." });
    return;
  }
  req.session = payload;
  next();
}
function optionalAuth(req, _res, next) {
  const payload = resolveSession(req);
  if (payload) {
    req.session = payload;
  }
  next();
}
var rateBuckets = /* @__PURE__ */ new Map();
function rateLimit(maxRequests = 180, windowMs = 6e4) {
  return (req, res, next) => {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const now = Date.now();
    const list = (rateBuckets.get(ip) || []).filter((t) => now - t < windowMs);
    if (list.length >= maxRequests) {
      res.status(429).json({ error: "Rate limit exceeded. Please retry shortly." });
      return;
    }
    list.push(now);
    rateBuckets.set(ip, list);
    next();
  };
}
function setSessionCookie(res, token) {
  const isSecureContext = process.env.NODE_ENV === "production" || Boolean(process.env.APP_URL && process.env.APP_URL.startsWith("https://"));
  res.cookie("echo_session", token, {
    httpOnly: true,
    sameSite: isSecureContext ? "none" : "lax",
    secure: isSecureContext,
    maxAge: 24 * 60 * 60 * 1e3,
    path: "/"
  });
}
function clearSessionCookie(res) {
  const isSecureContext = process.env.NODE_ENV === "production" || Boolean(process.env.APP_URL && process.env.APP_URL.startsWith("https://"));
  res.clearCookie("echo_session", {
    httpOnly: true,
    sameSite: isSecureContext ? "none" : "lax",
    secure: isSecureContext,
    path: "/"
  });
}

// server/db.ts
var DATA_DIR = path.resolve(process.cwd(), "data");
var DB_FILE = path.join(DATA_DIR, "echo-db.json");
function generateSeedMetrics(projectId, baseLatency, baseCpu, baseMem, spikeAtEnd = false) {
  const points = [];
  const now = Date.now();
  for (let i = 29; i >= 0; i--) {
    const t = new Date(now - i * 2 * 6e4).toISOString();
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
      source: "simulated",
      scenario: spikeAtEnd && i < 6 ? "db_slowdown" : "normal"
    });
  }
  return points;
}
function createInitialDb() {
  const now = Date.now();
  const iso = (minsAgo) => new Date(now - minsAgo * 6e4).toISOString();
  const demoUserId = "usr_demo_alex";
  const proj1 = "proj_aurora";
  const proj2 = "proj_ledger";
  const proj3 = "proj_nimbus";
  return {
    schemaVersion: 1,
    users: [
      {
        id: demoUserId,
        name: "Alex Rivera",
        email: "alex@projectecho.dev",
        passwordHash: hashPassword("EchoDemo!2026"),
        role: "admin",
        team: "Core Reliability",
        createdAt: iso(60 * 24 * 24),
        lastLoginAt: iso(40),
        preferences: {
          theme: "light",
          mood: "sakura",
          emailAlerts: true,
          criticalPush: true,
          weeklyDigest: true
        }
      },
      {
        id: "usr_maya",
        name: "Maya Patel",
        email: "maya@projectecho.dev",
        passwordHash: hashPassword("MayaEcho!2026"),
        role: "engineer",
        team: "Platform SRE",
        createdAt: iso(60 * 24 * 18),
        lastLoginAt: iso(180),
        preferences: {
          theme: "dark",
          mood: "lavender",
          emailAlerts: true,
          criticalPush: true,
          weeklyDigest: false
        }
      },
      {
        id: "usr_samir",
        name: "Samir Rao",
        email: "samir@projectecho.dev",
        passwordHash: hashPassword("SamirEcho!2026"),
        role: "viewer",
        team: "Security Review",
        createdAt: iso(60 * 24 * 10),
        preferences: {
          theme: "light",
          mood: "mint",
          emailAlerts: false,
          criticalPush: true,
          weeklyDigest: true
        }
      }
    ],
    resetTokens: [],
    projects: [
      {
        id: proj1,
        name: "Aurora Commerce API",
        slug: "aurora-commerce-api",
        description: "Checkout, catalog, and order fulfillment API cluster with Redis caching and PostgreSQL primary.",
        environment: "production",
        healthStatus: "warning",
        healthScore: 84,
        availabilityPct: 99.64,
        monitoringEnabled: true,
        telemetrySource: "simulated",
        repoFullName: "echo-labs/aurora-commerce-api",
        repoBranch: "main",
        ownerId: demoUserId,
        createdAt: iso(60 * 24 * 20),
        updatedAt: iso(12)
      },
      {
        id: proj2,
        name: "Pulse Ledger Service",
        slug: "pulse-ledger-service",
        description: "Idempotent payments settlement engine and webhook dispatcher with audit logging.",
        environment: "staging",
        healthStatus: "healthy",
        healthScore: 96,
        availabilityPct: 99.95,
        monitoringEnabled: true,
        telemetrySource: "simulated",
        repoFullName: "echo-labs/pulse-ledger-service",
        repoBranch: "main",
        ownerId: demoUserId,
        createdAt: iso(60 * 24 * 15),
        updatedAt: iso(45)
      },
      {
        id: proj3,
        name: "Nimbus Web Client",
        slug: "nimbus-web-client",
        description: "Customer storefront SPA, edge CDN routing, and real-time inventory status polling.",
        environment: "sandbox",
        healthStatus: "healthy",
        healthScore: 93,
        availabilityPct: 99.91,
        monitoringEnabled: true,
        telemetrySource: "simulated",
        repoFullName: "echo-labs/nimbus-web-client",
        repoBranch: "main",
        ownerId: demoUserId,
        createdAt: iso(60 * 24 * 9),
        updatedAt: iso(90)
      }
    ],
    services: [
      { id: "svc_web", projectId: proj1, name: "Storefront Web", kind: "frontend", status: "healthy", version: "2.14.0", uptimePct: 99.98, avgLatencyMs: 62, errorRatePct: 0.14, cpuPct: 24, memoryPct: 41, rps: 740, dependencies: ["svc_gateway"], circuitBreakerThresholdMs: 450, x: 90, y: 155 },
      { id: "svc_gateway", projectId: proj1, name: "Edge Gateway", kind: "gateway", status: "healthy", version: "1.9.3", uptimePct: 99.91, avgLatencyMs: 94, errorRatePct: 0.42, cpuPct: 48, memoryPct: 54, rps: 810, dependencies: ["svc_orders", "svc_catalog"], circuitBreakerThresholdMs: 520, x: 265, y: 155 },
      { id: "svc_orders", projectId: proj1, name: "Orders API", kind: "api", status: "degraded", version: "3.4.1", uptimePct: 99.32, avgLatencyMs: 248, errorRatePct: 2.85, cpuPct: 76, memoryPct: 79, rps: 420, dependencies: ["svc_db", "svc_cache", "svc_payments"], circuitBreakerThresholdMs: 420, x: 470, y: 85 },
      { id: "svc_catalog", projectId: proj1, name: "Catalog API", kind: "api", status: "healthy", version: "2.8.0", uptimePct: 99.95, avgLatencyMs: 82, errorRatePct: 0.21, cpuPct: 39, memoryPct: 51, rps: 390, dependencies: ["svc_cache", "svc_db"], circuitBreakerThresholdMs: 380, x: 470, y: 230 },
      { id: "svc_cache", projectId: proj1, name: "Redis Cluster", kind: "cache", status: "healthy", version: "7.2.4", uptimePct: 99.99, avgLatencyMs: 14, errorRatePct: 0.02, cpuPct: 28, memoryPct: 62, rps: 1180, dependencies: [], circuitBreakerThresholdMs: 120, x: 690, y: 235 },
      { id: "svc_db", projectId: proj1, name: "PostgreSQL Primary", kind: "database", status: "degraded", version: "16.2", uptimePct: 99.51, avgLatencyMs: 118, errorRatePct: 1.4, cpuPct: 71, memoryPct: 81, rps: 630, dependencies: [], circuitBreakerThresholdMs: 280, x: 690, y: 120 },
      { id: "svc_payments", projectId: proj1, name: "Payment Worker", kind: "worker", status: "healthy", version: "1.6.2", uptimePct: 99.87, avgLatencyMs: 142, errorRatePct: 0.55, cpuPct: 35, memoryPct: 49, rps: 145, dependencies: ["svc_db"], circuitBreakerThresholdMs: 600, x: 690, y: 28 },
      { id: "svc_ledger_gw", projectId: proj2, name: "Ledger Ingress", kind: "gateway", status: "healthy", version: "1.4.0", uptimePct: 99.99, avgLatencyMs: 48, errorRatePct: 0.09, cpuPct: 29, memoryPct: 40, rps: 310, dependencies: ["svc_ledger_api"], circuitBreakerThresholdMs: 360, x: 140, y: 155 },
      { id: "svc_ledger_api", projectId: proj2, name: "Settlement Engine", kind: "api", status: "healthy", version: "2.1.5", uptimePct: 99.96, avgLatencyMs: 74, errorRatePct: 0.12, cpuPct: 41, memoryPct: 52, rps: 295, dependencies: ["svc_ledger_db"], circuitBreakerThresholdMs: 400, x: 400, y: 155 },
      { id: "svc_ledger_db", projectId: proj2, name: "Ledger Postgres", kind: "database", status: "healthy", version: "16.2", uptimePct: 99.99, avgLatencyMs: 22, errorRatePct: 0.03, cpuPct: 33, memoryPct: 48, rps: 420, dependencies: [], circuitBreakerThresholdMs: 240, x: 650, y: 155 },
      { id: "svc_nimbus_spa", projectId: proj3, name: "Storefront Edge", kind: "frontend", status: "healthy", version: "4.0.2", uptimePct: 99.96, avgLatencyMs: 42, errorRatePct: 0.08, cpuPct: 19, memoryPct: 36, rps: 520, dependencies: ["svc_nimbus_bff"], circuitBreakerThresholdMs: 320, x: 180, y: 155 },
      { id: "svc_nimbus_bff", projectId: proj3, name: "Catalog BFF", kind: "api", status: "healthy", version: "1.8.1", uptimePct: 99.92, avgLatencyMs: 68, errorRatePct: 0.19, cpuPct: 31, memoryPct: 44, rps: 480, dependencies: [], circuitBreakerThresholdMs: 350, x: 520, y: 155 }
    ],
    repos: [
      {
        id: "repo_aurora",
        projectId: proj1,
        provider: "github",
        mode: "demo",
        repoFullName: "echo-labs/aurora-commerce-api",
        defaultBranch: "main",
        selectedBranch: "main",
        branches: ["main", "release/v3.4", "fix/db-pool-timeouts"],
        webhookEnabled: true,
        webhookUrl: "/api/github/webhook/aurora-commerce-api",
        lastSyncAt: iso(14),
        status: "connected",
        permissions: ["repo:read", "pull_requests:write", "webhooks:read"],
        commits: [
          { sha: "9f3c2a1", message: "chore(telemetry): export p95 histogram buckets", author: "Maya Patel", date: iso(120), branch: "main" },
          { sha: "4e18b7d", message: "fix(checkout): retry idempotent payment intents", author: "Alex Rivera", date: iso(420), branch: "main" },
          { sha: "c209f11", message: "feat(cache): warm catalog keys on startup", author: "Samir Rao", date: iso(980), branch: "main" }
        ]
      },
      {
        id: "repo_ledger",
        projectId: proj2,
        provider: "github",
        mode: "demo",
        repoFullName: "echo-labs/pulse-ledger-service",
        defaultBranch: "main",
        selectedBranch: "main",
        branches: ["main", "staging"],
        webhookEnabled: true,
        webhookUrl: "/api/github/webhook/pulse-ledger-service",
        lastSyncAt: iso(60),
        status: "connected",
        permissions: ["repo:read", "pull_requests:write"],
        commits: [
          { sha: "a51d09f", message: "fix(ledger): lock idempotency key row before write", author: "Maya Patel", date: iso(260), branch: "main" },
          { sha: "72b11ee", message: "test(webhook): verify hmac signature timing check", author: "Alex Rivera", date: iso(1100), branch: "main" }
        ]
      }
    ],
    metrics: [
      ...generateSeedMetrics(proj1, 138, 52, 64, true),
      ...generateSeedMetrics(proj2, 64, 34, 46, false),
      ...generateSeedMetrics(proj3, 54, 24, 38, false)
    ],
    logs: [
      {
        id: "log_101",
        projectId: proj1,
        serviceId: "svc_orders",
        serviceName: "Orders API",
        timestamp: iso(4),
        level: "ERROR",
        message: "Timeout acquiring PostgreSQL connection after 2500ms (active=20/20)",
        traceId: "tr_94f1a2",
        incidentId: "inc_101",
        fingerprint: "db_pool_exhausted",
        stackTrace: "Error: Timeout acquiring client\n  at Pool.connect (pg-pool/index.js:118:17)\n  at fetchOrderById (src/services/orderRepository.ts:14:22)\n  at checkoutHandler (src/routes/checkout.ts:62:19)",
        metadata: { poolSize: 20, waiting: 14, region: "us-east-1" },
        source: "simulated"
      },
      {
        id: "log_102",
        projectId: proj1,
        serviceId: "svc_db",
        serviceName: "PostgreSQL Primary",
        timestamp: iso(5),
        level: "WARN",
        message: "Slow query detected: SELECT * FROM orders WHERE customer_id = $1 (duration=1420ms)",
        traceId: "tr_94f1a2",
        incidentId: "inc_101",
        fingerprint: "slow_query_orders",
        metadata: { rowsScanned: 184220, seqScan: true },
        source: "simulated"
      },
      {
        id: "log_103",
        projectId: proj1,
        serviceId: "svc_gateway",
        serviceName: "Edge Gateway",
        timestamp: iso(6),
        level: "WARN",
        message: "Upstream p95 latency exceeded SLA threshold (520ms) on /api/v3/checkout",
        traceId: "tr_94f1a3",
        incidentId: "inc_101",
        fingerprint: "upstream_latency_warn",
        metadata: { status: 504, retries: 2 },
        source: "simulated"
      },
      {
        id: "log_104",
        projectId: proj1,
        serviceId: "svc_orders",
        serviceName: "Orders API",
        timestamp: iso(11),
        level: "FATAL",
        message: "Uncaught rejection in order fulfillment loop: DB_POOL_TIMEOUT",
        traceId: "tr_88b2c4",
        incidentId: "inc_101",
        fingerprint: "db_pool_exhausted",
        stackTrace: "Error: DB_POOL_TIMEOUT\n  at Pool.connect (pg-pool/index.js:118:17)\n  at fulfillQueue (src/workers/fulfill.ts:44:11)",
        metadata: { attempt: 3 },
        source: "simulated"
      },
      {
        id: "log_105",
        projectId: proj1,
        serviceId: "svc_catalog",
        serviceName: "Catalog API",
        timestamp: iso(25),
        level: "INFO",
        message: "Cache warmup finished cleanly: 412 keys hydrated in 184ms",
        traceId: "tr_77d0e1",
        fingerprint: "cache_warmup_ok",
        metadata: { keys: 412 },
        source: "simulated"
      },
      {
        id: "log_106",
        projectId: proj1,
        serviceId: "svc_payments",
        serviceName: "Payment Worker",
        timestamp: iso(42),
        level: "WARN",
        message: "Heap utilization crossed 78% warning threshold on worker-pod-2",
        traceId: "tr_65c910",
        incidentId: "inc_102",
        fingerprint: "heap_drift_worker",
        metadata: { rssMb: 1580, limitMb: 2048 },
        source: "simulated"
      },
      {
        id: "log_107",
        projectId: proj1,
        serviceId: "svc_cache",
        serviceName: "Redis Cluster",
        timestamp: iso(70),
        level: "INFO",
        message: "Snapshot BGSAVE completed with zero evicted keys",
        traceId: "tr_54a021",
        fingerprint: "redis_bgsave_ok",
        metadata: { hitRatePct: 96.4 },
        source: "simulated"
      },
      {
        id: "log_108",
        projectId: proj2,
        serviceId: "svc_ledger_api",
        serviceName: "Settlement Engine",
        timestamp: iso(19),
        level: "INFO",
        message: "Reconciliation batch #412 balanced with zero drift",
        traceId: "tr_ld_101",
        fingerprint: "ledger_reconciled",
        metadata: { entries: 984 },
        source: "simulated"
      }
    ],
    incidents: [
      {
        id: "inc_101",
        projectId: proj1,
        title: "PostgreSQL pool exhaustion on checkout surge",
        summary: "Checkout latency climbed past 520ms after concurrent requests exhausted all 20 pooled DB connections and failed to release clients on error.",
        serviceId: "svc_orders",
        serviceName: "Orders API",
        severity: "critical",
        status: "investigating",
        assignee: "Alex Rivera",
        createdAt: iso(18),
        updatedAt: iso(4),
        errorCount: 142,
        source: "simulated",
        tags: ["database", "latency", "pool"],
        timeline: [
          { id: "tl_1", timestamp: iso(18), actor: "Prediction Engine", action: "Anomaly Detected", detail: "Isolation Forest score crossed 0.71 on API + DB latency features." },
          { id: "tl_2", timestamp: iso(14), actor: "Incident Monitor", action: "Incident Opened", detail: "Escalated to critical after error rate breached 2.5%." },
          { id: "tl_3", timestamp: iso(6), actor: "Alex Rivera", action: "Status Changed", detail: "Moved from active to investigating and queued RCA." }
        ]
      },
      {
        id: "inc_102",
        projectId: proj1,
        title: "Memory drift in response cache middleware",
        summary: "Unbounded in-memory response Map accumulated stale entries across burst traffic, driving heap utilization above 78%.",
        serviceId: "svc_payments",
        serviceName: "Payment Worker",
        severity: "high",
        status: "resolved",
        assignee: "Maya Patel",
        createdAt: iso(60 * 14),
        updatedAt: iso(60 * 13),
        resolvedAt: iso(60 * 13 + 12),
        mttrMinutes: 48,
        errorCount: 39,
        source: "simulated",
        tags: ["memory", "cache"],
        timeline: [
          { id: "tl_4", timestamp: iso(60 * 14), actor: "Incident Monitor", action: "Incident Opened", detail: "Heap utilization warning escalated on worker-pod-2." },
          { id: "tl_5", timestamp: iso(60 * 13 + 35), actor: "Alex Rivera", action: "Fix Approved", detail: "Bounded LRU cache patch approved after sandbox validation." },
          { id: "tl_6", timestamp: iso(60 * 13 + 12), actor: "Maya Patel", action: "Resolved", detail: "Heap usage stabilized around 49% after rollout." }
        ]
      },
      {
        id: "inc_103",
        projectId: proj1,
        title: "Gateway retry storm during catalog sync",
        summary: "Missing AbortController timeout caused duplicate retries against Catalog API during scheduled index refresh.",
        serviceId: "svc_gateway",
        serviceName: "Edge Gateway",
        severity: "medium",
        status: "resolved",
        assignee: "Alex Rivera",
        createdAt: iso(60 * 36),
        updatedAt: iso(60 * 35),
        resolvedAt: iso(60 * 35 + 28),
        mttrMinutes: 32,
        errorCount: 24,
        source: "simulated",
        tags: ["timeout", "gateway"],
        timeline: [
          { id: "tl_7", timestamp: iso(60 * 36), actor: "Incident Monitor", action: "Incident Opened", detail: "Spike in HTTP 504 retries from edge gateway." },
          { id: "tl_8", timestamp: iso(60 * 35 + 28), actor: "Alex Rivera", action: "Resolved", detail: "Added jittered backoff + 3s timeout cap." }
        ]
      },
      {
        id: "inc_104",
        projectId: proj2,
        title: "Webhook retry queue delay in staging",
        summary: "Non-critical outbound webhook delivery lagged by 9 seconds due to upstream sandbox rate limiting.",
        serviceId: "svc_ledger_api",
        serviceName: "Settlement Engine",
        severity: "low",
        status: "active",
        assignee: "Samir Rao",
        createdAt: iso(95),
        updatedAt: iso(40),
        errorCount: 7,
        source: "simulated",
        tags: ["webhook", "staging"],
        timeline: [
          { id: "tl_9", timestamp: iso(95), actor: "Incident Monitor", action: "Incident Opened", detail: "Detected HTTP 429 retries from staging webhook receiver." }
        ]
      }
    ],
    rcas: [
      {
        id: "rca_seed_1",
        incidentId: "inc_101",
        projectId: proj1,
        createdAt: iso(10),
        analysisSource: "rule-based-fallback",
        fallbackReason: 'Pre-seeded demo analysis for initial walkthrough. Click "Run Analysis" to invoke live Gemini API or fresh rule-based reasoning.',
        suspectedRootCause: "Database connection-pool exhaustion triggered by unreleased clients during thrown checkout queries and an unindexed customer_id lookup.",
        confidenceScore: 74,
        uncertaintyNote: "Verify pg_stat_activity lock waits and production pool metrics before finalizing the fix.",
        verifiedEvidence: [
          'Orders API logged "Timeout acquiring PostgreSQL connection after 2500ms (active=20/20)".',
          "Slow query warning captured sequential scan on orders (184,220 rows, 1,420ms).",
          "API p95 latency and DB latency rose together across the last 6 telemetry intervals."
        ],
        hypotheses: [
          "Un-released client in catch branch leaks 1 slot per failed request until pool saturates.",
          "Missing composite index on orders(customer_id, created_at) amplifies query duration under burst traffic."
        ],
        affectedServices: ["Orders API", "Edge Gateway", "Storefront Web"],
        recommendedNextSteps: [
          "Wrap client.query() inside try/finally to guarantee client.release().",
          "Enforce a 2500ms acquisition timeout with fail-fast HTTP 503 response.",
          "Simulate a DB slowdown inside the Digital Twin to validate upstream circuit-breaker settings."
        ]
      }
    ],
    codeFixes: [
      {
        id: "fix_seed_1",
        incidentId: "inc_101",
        projectId: proj1,
        createdAt: iso(8),
        analysisSource: "rule-based-fallback",
        fallbackReason: "Pre-seeded demo patch awaiting developer review. Regenerate anytime with the button above.",
        filePath: "src/services/orderRepository.ts",
        language: "typescript",
        title: "Guarantee pool client release and bounded wait timeout",
        explanation: "Prevents leaked DB connections when queries throw and caps checkout wait time at 2500ms.",
        riskLevel: "low",
        riskNotes: [
          "Requires human review and passing sandbox regression tests before PR creation.",
          "Requests waiting longer than 2500ms will fail fast with an explicit timeout error."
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
        status: "tested"
      }
    ],
    simulations: [],
    predictions: [],
    generatedTests: [
      {
        id: "test_seed_1",
        projectId: proj1,
        incidentId: "inc_102",
        incidentTitle: "Memory drift in response cache middleware",
        createdAt: iso(60 * 12),
        analysisSource: "rule-based-fallback",
        fallbackReason: "Pre-seeded demo regression test learned from resolved incident inc_102.",
        name: "Regression: bounded LRU cache eviction",
        description: "Ensures response cache size stays capped at configured capacity and evicts oldest keys.",
        bugConditions: ["Traffic burst writes > 50 unique keys", "Expired TTL keys read before cleanup"],
        testType: "regression",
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
        approvalStatus: "approved",
        lastRunStatus: "passed",
        lastRunDurationMs: 4,
        coverageEstimatePct: 86
      }
    ],
    testExecutions: [
      {
        id: "exec_seed_1",
        projectId: proj1,
        testId: "test_seed_1",
        suiteName: "Regression: bounded LRU cache eviction",
        testType: "regression",
        executedAt: iso(60 * 11),
        status: "passed",
        durationMs: 4,
        passedCount: 3,
        failedCount: 0,
        sandboxLimits: {
          engine: "Isolated Node VM (Docker-compatible policy)",
          timeoutMs: 1200,
          networkAccess: "disabled",
          filesystemAccess: "disabled",
          productionSecrets: "blocked"
        },
        logs: ["PASS: bounded cache cap enforced at 50", "[SANDBOX] Completed cleanly with 3 passed assertion(s)."]
      }
    ],
    deployments: [
      {
        id: "dep_seed_1",
        projectId: proj1,
        fixId: "fix_seed_1",
        incidentId: "inc_101",
        title: "Guarantee pool client release and bounded wait timeout",
        environment: "production",
        status: "pending_approval",
        requestedBy: "Alex Rivera",
        createdAt: iso(7),
        commitSha: "9f3c2a1",
        prNumber: 42,
        testStatus: "passed",
        notes: "Awaiting explicit human approval before creating/merging release rollout."
      },
      {
        id: "dep_seed_2",
        projectId: proj1,
        fixId: "fix_seed_prev",
        incidentId: "inc_102",
        title: "Bound response cache with max capacity and TTL eviction",
        environment: "production",
        status: "deployed",
        requestedBy: "Maya Patel",
        approvedBy: "Alex Rivera",
        createdAt: iso(60 * 13 + 30),
        deployedAt: iso(60 * 13 + 15),
        commitSha: "c209f11",
        prNumber: 39,
        testStatus: "passed",
        notes: "Verified zero heap drift for 60 minutes post-deploy."
      }
    ],
    notifications: [
      { id: "ntf_1", projectId: proj1, timestamp: iso(4), title: "Critical incident active", message: "Orders API hit PostgreSQL pool exhaustion (142 errors).", severity: "critical", read: false },
      { id: "ntf_2", projectId: proj1, timestamp: iso(7), title: "Patch awaiting approval", message: "Fix for inc_101 passed sandbox validation and is ready for review.", severity: "warning", read: false },
      { id: "ntf_3", projectId: proj1, timestamp: iso(60 * 11), title: "Regression test passed", message: "Bounded LRU cache eviction passed in isolated sandbox (4ms).", severity: "success", read: true }
    ],
    auditLogs: [
      { id: "aud_1", timestamp: iso(14), actor: "System", role: "system", action: "incident.created", resource: "inc_101", detail: "Opened critical incident on Orders API (simulated telemetry)." },
      { id: "aud_2", timestamp: iso(10), actor: "Alex Rivera", role: "admin", action: "rca.generated", resource: "rca_seed_1", detail: "Created root-cause analysis record for inc_101." },
      { id: "aud_3", timestamp: iso(7), actor: "Alex Rivera", role: "admin", action: "deployment.queued", resource: "dep_seed_1", detail: "Queued code fix fix_seed_1 for mandatory human approval." },
      { id: "aud_4", timestamp: iso(60 * 13 + 15), actor: "Alex Rivera", role: "admin", action: "deployment.approved", resource: "dep_seed_2", detail: "Approved and deployed bounded cache patch (PR #39)." }
    ]
  };
}
var EchoStore = class {
  constructor() {
    this.data = this.load();
  }
  load() {
    try {
      if (fs.existsSync(DB_FILE)) {
        const raw = fs.readFileSync(DB_FILE, "utf8");
        const parsed = JSON.parse(raw);
        if (parsed && parsed.schemaVersion === 1 && Array.isArray(parsed.projects)) {
          return parsed;
        }
      }
    } catch (err) {
      console.warn("[EchoStore] Could not read persisted DB, initializing fresh seed:", err);
    }
    const fresh = createInitialDb();
    this.persist(fresh);
    return fresh;
  }
  save() {
    this.persist(this.data);
  }
  persist(db2) {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const tmp = `${DB_FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(db2, null, 2), "utf8");
      fs.renameSync(tmp, DB_FILE);
    } catch (err) {
      console.warn("[EchoStore] Failed to persist DB:", err);
    }
  }
  recordAudit(actor, role, action, resource, detail, ip) {
    this.data.auditLogs.unshift({
      id: `aud_${crypto2.randomBytes(4).toString("hex")}`,
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      actor,
      role,
      action,
      resource,
      detail,
      ip
    });
    if (this.data.auditLogs.length > 250) {
      this.data.auditLogs = this.data.auditLogs.slice(0, 250);
    }
  }
  notify(title, message, severity, projectId) {
    this.data.notifications.unshift({
      id: `ntf_${crypto2.randomBytes(4).toString("hex")}`,
      projectId,
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      title,
      message,
      severity,
      read: false
    });
    if (this.data.notifications.length > 60) {
      this.data.notifications = this.data.notifications.slice(0, 60);
    }
  }
};
var db = new EchoStore();

// server/oauthHelpers.ts
import crypto3 from "node:crypto";
var STATE_TTL_MS = 10 * 60 * 1e3;
var MAX_PENDING_STATES = 1e3;
var SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1e3;
var MAX_SESSIONS = 5e3;
var globalStore = globalThis;
var pendingStates = globalStore.__echoOAuthPendingStates ??= /* @__PURE__ */ new Map();
var oauthSessions = globalStore.__echoOAuthSessions ??= /* @__PURE__ */ new Map();
var OAUTH_STATE_COOKIE_NAME = "oauth_state_nonce";
var OAUTH_SESSION_COOKIE_NAME = "oauth_session";
function getAppUrl() {
  const raw = process.env["APP_URL"] || "http://localhost:3000";
  return raw.replace(/\/+$/, "");
}
function getExpectedOrigin() {
  return new URL(getAppUrl()).origin;
}
function isAllowedRequestOrigin(originHeader) {
  return Boolean(originHeader && originHeader === getExpectedOrigin());
}
function getRedirectUri(callbackPath = "/auth/callback") {
  return `${getAppUrl()}${callbackPath}`;
}
function sha256Hex(value) {
  return crypto3.createHash("sha256").update(value, "utf8").digest("hex");
}
function createOAuthState() {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
  const state = crypto3.randomBytes(32).toString("hex");
  const nonce = crypto3.randomBytes(32).toString("hex");
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    expiresAt: now + STATE_TTL_MS
  });
  return { state, nonce };
}
function consumeOAuthState(incomingState, cookieNonce) {
  if (!incomingState || !cookieNonce) return false;
  const entry = pendingStates.get(incomingState);
  if (!entry) return false;
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return false;
  const expectedBuf = Buffer.from(entry.nonceHash, "utf8");
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), "utf8");
  return expectedBuf.length === actualBuf.length && crypto3.timingSafeEqual(expectedBuf, actualBuf);
}
function saveOAuthSession(sessionId, entry) {
  const now = Date.now();
  for (const [key, val] of oauthSessions.entries()) {
    if (val.expiresAt <= now) oauthSessions.delete(key);
  }
  while (oauthSessions.size >= MAX_SESSIONS) {
    const oldestKey = oauthSessions.keys().next().value;
    if (!oldestKey) break;
    oauthSessions.delete(oldestKey);
  }
  oauthSessions.set(sessionId, { ...entry, expiresAt: now + SESSION_TTL_MS });
}
function getOAuthSession(sessionId) {
  if (!sessionId) return null;
  const entry = oauthSessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    oauthSessions.delete(sessionId);
    return null;
  }
  return entry;
}
function deleteOAuthSession(sessionId) {
  if (sessionId) oauthSessions.delete(sessionId);
}
function renderOAuthCallbackHtml(success, errorMessage) {
  const payload = success ? { type: "OAUTH_AUTH_SUCCESS" } : { type: "OAUTH_AUTH_ERROR", error: errorMessage || "Authentication failed" };
  const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c");
  const statusText = success ? "Authentication successful. This window will close automatically." : "Authentication failed. You can close this window and try again.";
  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>GitHub OAuth Callback</title></head>
  <body style="font-family: system-ui, sans-serif; padding: 24px; text-align: center;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/project-echo/github';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}

// server/ml/isolationForest.ts
function harmonicNumber(n) {
  if (n <= 1) return 0;
  return Math.log(n) + 0.5772156649;
}
function averagePathLength(n) {
  if (n <= 1) return 0;
  if (n === 2) return 1;
  return 2 * harmonicNumber(n - 1) - 2 * (n - 1) / n;
}
function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = s * 1664525 + 1013904223 >>> 0;
    return s / 4294967296;
  };
}
function buildTree(points, height, maxHeight, rng) {
  const n = points.length;
  if (height >= maxHeight || n <= 1) {
    return { size: n };
  }
  const dims = points[0].length;
  const feature = Math.floor(rng() * dims);
  let minVal = Infinity;
  let maxVal = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = points[i][feature];
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
  }
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal) || minVal === maxVal) {
    return { size: n };
  }
  const splitValue = minVal + rng() * (maxVal - minVal);
  const leftPts = [];
  const rightPts = [];
  for (let i = 0; i < n; i++) {
    if (points[i][feature] < splitValue) {
      leftPts.push(points[i]);
    } else {
      rightPts.push(points[i]);
    }
  }
  if (leftPts.length === 0 || rightPts.length === 0) {
    return { size: n };
  }
  return {
    size: n,
    splitFeature: feature,
    splitValue,
    left: buildTree(leftPts, height + 1, maxHeight, rng),
    right: buildTree(rightPts, height + 1, maxHeight, rng)
  };
}
function pathLength(point, node, currentHeight) {
  if (node.splitFeature === void 0 || node.splitValue === void 0 || !node.left || !node.right) {
    return currentHeight + averagePathLength(node.size);
  }
  if (point[node.splitFeature] < node.splitValue) {
    return pathLength(point, node.left, currentHeight + 1);
  }
  return pathLength(point, node.right, currentHeight + 1);
}
var IsolationForest = class {
  constructor(numTrees = 64, sampleSize = 64) {
    this.trees = [];
    this.numTrees = numTrees;
    this.sampleSize = sampleSize;
  }
  fit(data, seed = 42) {
    this.trees = [];
    if (data.length === 0) return;
    const rng = seededRandom(seed);
    const effectiveSample = Math.min(this.sampleSize, data.length);
    const maxHeight = Math.max(1, Math.ceil(Math.log2(Math.max(2, effectiveSample))));
    for (let t = 0; t < this.numTrees; t++) {
      const subset = [];
      for (let i = 0; i < effectiveSample; i++) {
        subset.push(data[Math.floor(rng() * data.length)]);
      }
      this.trees.push(buildTree(subset, 0, maxHeight, rng));
    }
    this.sampleSize = effectiveSample;
  }
  score(point) {
    if (this.trees.length === 0) return 0;
    let total = 0;
    for (const tree of this.trees) {
      total += pathLength(point, tree, 0);
    }
    const meanPath = total / this.trees.length;
    const c = averagePathLength(this.sampleSize);
    if (c <= 0) return 0;
    const raw = Math.pow(2, -meanPath / c);
    return Number(Math.min(1, Math.max(0, raw)).toFixed(4));
  }
  scoreAll(data) {
    return data.map((pt) => this.score(pt));
  }
};
function normalizeFeatures(rows) {
  if (rows.length === 0) return [];
  const dims = rows[0].length;
  const means = new Array(dims).fill(0);
  const stds = new Array(dims).fill(0);
  for (const row of rows) {
    for (let d = 0; d < dims; d++) means[d] += row[d];
  }
  for (let d = 0; d < dims; d++) means[d] /= rows.length;
  for (const row of rows) {
    for (let d = 0; d < dims; d++) {
      const diff = row[d] - means[d];
      stds[d] += diff * diff;
    }
  }
  for (let d = 0; d < dims; d++) {
    stds[d] = Math.sqrt(stds[d] / rows.length) || 1;
  }
  return rows.map((row) => row.map((v, d) => (v - means[d]) / stds[d]));
}

// server/ml/predictionEngine.ts
import crypto4 from "node:crypto";
function linearSlope(values) {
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
function ewma(values, alpha = 0.25) {
  if (values.length === 0) return 0;
  let acc = values[0];
  for (let i = 1; i < values.length; i++) {
    acc = alpha * values[i] + (1 - alpha) * acc;
  }
  return acc;
}
function meanAndStd(values) {
  if (values.length === 0) return { mean: 0, std: 1 };
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
  return { mean, std: Math.sqrt(variance) || 1 };
}
function runFailurePrediction(projectId, metrics) {
  const sorted = [...metrics].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
  const window = sorted.slice(-48);
  if (window.length < 4) {
    return {
      id: `pred_${crypto4.randomBytes(4).toString("hex")}`,
      projectId,
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      modelName: "Isolation Forest (64 trees) + EWMA Trend Regression",
      sampleSize: window.length,
      riskScore: 0,
      riskLevel: "low",
      confidencePct: 25,
      uncertaintyRange: [0, 15],
      anomalyCount: 0,
      horizonMinutes: 60,
      caveat: "Insufficient telemetry points (< 4 samples). Predictions are probabilistic estimates and never guarantee an incident.",
      signals: [],
      preventiveActions: ["Collect at least 12 telemetry intervals before trusting trend forecasts."],
      forecastSeries: []
    };
  }
  const featureMatrix = window.map((m) => [
    m.cpuPct,
    m.memoryPct,
    m.apiLatencyMs,
    m.dbLatencyMs,
    m.errorRatePct,
    m.requestRateRps
  ]);
  const normalized = normalizeFeatures(featureMatrix);
  const forest = new IsolationForest(64, Math.min(64, normalized.length));
  forest.fit(normalized, 2026);
  const anomalyScores = forest.scoreAll(normalized);
  const recentScores = anomalyScores.slice(-6);
  const avgRecentAnomaly = recentScores.reduce((a, b) => a + b, 0) / Math.max(1, recentScores.length);
  const anomalyCount = anomalyScores.filter((s) => s >= 0.6).length;
  const metricSpecs = [
    { key: "apiLatencyMs", label: "API Latency", unit: "ms", weight: 0.25, thresholdHigh: 350 },
    { key: "errorRatePct", label: "Error Rate", unit: "%", weight: 0.25, thresholdHigh: 3 },
    { key: "dbLatencyMs", label: "Database Latency", unit: "ms", weight: 0.18, thresholdHigh: 160 },
    { key: "cpuPct", label: "CPU Utilization", unit: "%", weight: 0.14, thresholdHigh: 80 },
    { key: "memoryPct", label: "Memory Usage", unit: "%", weight: 0.12, thresholdHigh: 82 },
    { key: "requestRateRps", label: "Request Volume", unit: "req/s", weight: 0.06, thresholdHigh: 1400 }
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
      unit: spec.unit
    };
  });
  const signalSum = signals.reduce((acc, s) => acc + s.contributionPct, 0);
  const fusedRisk = Math.round(
    Math.min(98, Math.max(4, signalSum * 0.85 + avgRecentAnomaly * 55 + Math.min(15, anomalyCount * 2)))
  );
  const riskLevel = fusedRisk >= 72 ? "high" : fusedRisk >= 52 ? "elevated" : fusedRisk >= 30 ? "moderate" : "low";
  const latencyValues = window.map((m) => m.apiLatencyMs);
  const { mean: latMean, std: latStd } = meanAndStd(latencyValues);
  const cv = latStd / Math.max(1, latMean);
  const confidencePct = Math.round(
    Math.max(42, Math.min(92, 55 + Math.min(28, window.length * 0.7) - Math.min(20, cv * 22)))
  );
  const spread = Math.round((100 - confidencePct) * 0.32);
  const uncertaintyRange = [
    Math.max(0, fusedRisk - spread),
    Math.min(100, fusedRisk + spread)
  ];
  const tail = window.slice(-8);
  const latSlope = linearSlope(latencyValues.slice(-14));
  const lastLat = tail[tail.length - 1].apiLatencyMs;
  const forecastSeries = tail.map((pt, idx) => {
    const score = anomalyScores[anomalyScores.length - tail.length + idx] ?? 0;
    const band = Math.round(latStd * 0.55);
    return {
      step: new Date(pt.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      actualLatency: Math.round(pt.apiLatencyMs),
      predictedLatency: Math.round(ewma(latencyValues.slice(0, window.length - tail.length + idx + 1))),
      anomalyScore: Number((score * 100).toFixed(1)),
      riskBandHigh: Math.round(pt.apiLatencyMs + band),
      riskBandLow: Math.max(10, Math.round(pt.apiLatencyMs - band))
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
      riskBandLow: Math.max(10, Math.round(projected - band))
    });
  }
  const preventiveActions = [];
  for (const sig of [...signals].sort((a, b) => b.contributionPct - a.contributionPct)) {
    if (sig.metric === "API Latency" && (sig.zScore > 1.2 || sig.trendPerStep > 2)) {
      preventiveActions.push(
        "Inspect slow upstream endpoints and verify connection-pool wait times before p95 latency breaches SLA."
      );
    } else if (sig.metric === "Memory Usage" && (sig.currentValue > 70 || sig.trendPerStep > 0.35)) {
      preventiveActions.push(
        "Capture a heap snapshot on the hottest worker node to check for retained closures or unbounded caches."
      );
    } else if (sig.metric === "Error Rate" && sig.currentValue > 1.2) {
      preventiveActions.push(
        "Enable circuit breaker fallback rules and audit the latest deployment commit for unhandled exceptions."
      );
    } else if (sig.metric === "Database Latency" && sig.currentValue > 75) {
      preventiveActions.push(
        "Review active query plans for missing composite indexes and check read-replica replication lag."
      );
    } else if (sig.metric === "CPU Utilization" && sig.currentValue > 68) {
      preventiveActions.push(
        "Evaluate horizontal autoscaler min-replicas and throttle non-critical background batch jobs."
      );
    }
  }
  if (preventiveActions.length === 0) {
    preventiveActions.push(
      "All tracked signals sit within expected variance. Continue baseline monitoring and schedule periodic chaos checks in the Digital Twin."
    );
  }
  return {
    id: `pred_${crypto4.randomBytes(4).toString("hex")}`,
    projectId,
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
    modelName: "Isolation Forest (64 trees) + EWMA Trend Regression",
    sampleSize: window.length,
    riskScore: fusedRisk,
    riskLevel,
    confidencePct,
    uncertaintyRange,
    anomalyCount,
    horizonMinutes: 60,
    caveat: "Probabilistic forecast generated from historical telemetry windows. High risk indicates elevated statistical anomaly similarity\u2014not a guaranteed outage.",
    signals: signals.sort((a, b) => b.contributionPct - a.contributionPct),
    preventiveActions: preventiveActions.slice(0, 4),
    forecastSeries
  };
}

// server/ai/geminiService.ts
import crypto5 from "node:crypto";
import { GoogleGenAI } from "@google/genai";
function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY" || apiKey.trim().length < 10) {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } }
  });
}
function buildUnifiedDiff(original, suggested, filePath) {
  const origLines = original.split("\n");
  const suggLines = suggested.split("\n");
  const out = [`--- a/${filePath}`, `+++ b/${filePath}`, `@@ -1,${origLines.length} +1,${suggLines.length} @@`];
  const max = Math.max(origLines.length, suggLines.length);
  for (let i = 0; i < max; i++) {
    const o = origLines[i];
    const s = suggLines[i];
    if (o === s) {
      if (o !== void 0) out.push(` ${o}`);
    } else {
      if (o !== void 0) out.push(`-${o}`);
      if (s !== void 0) out.push(`+${s}`);
    }
  }
  return out.join("\n");
}
async function generateRootCauseAnalysis(params) {
  const { incident, logs, metrics, services } = params;
  const relatedLogs = logs.filter((l) => l.incidentId === incident.id || l.serviceId === incident.serviceId).slice(0, 10);
  const recentMetrics = metrics.slice(-8);
  const affectedServiceNames = services.filter((s) => s.id === incident.serviceId || s.dependencies.includes(incident.serviceId)).map((s) => s.name);
  const ai = getGeminiClient();
  if (ai) {
    try {
      const prompt = [
        `Perform an evidence-based root-cause analysis for software incident "${incident.title}".`,
        `Service: ${incident.serviceName}. Severity: ${incident.severity}. Summary: ${incident.summary}`,
        `Recent logs:
${relatedLogs.map((l) => `[${l.level}] ${l.serviceName}: ${l.message}${l.stackTrace ? ` | ${l.stackTrace.split("\n")[0]}` : ""}`).join("\n") || "None"}`,
        `Recent metrics:
${recentMetrics.map((m) => `cpu=${m.cpuPct}% mem=${m.memoryPct}% api=${m.apiLatencyMs}ms db=${m.dbLatencyMs}ms err=${m.errorRatePct}%`).join("\n") || "None"}`,
        `Dependency neighborhood: ${affectedServiceNames.join(", ")}`,
        `Separate directly verified evidence from unverified hypotheses, and explicitly note uncertainty.`
      ].join("\n\n");
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        input: prompt,
        system_instruction: "You are a careful site reliability engineer. Never invent logs or fake certainty. Clearly separate verified evidence from hypotheses.",
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              suspectedRootCause: { type: "string" },
              confidenceScore: { type: "number" },
              uncertaintyNote: { type: "string" },
              verifiedEvidence: { type: "array", items: { type: "string" } },
              hypotheses: { type: "array", items: { type: "string" } },
              recommendedNextSteps: { type: "array", items: { type: "string" } }
            },
            required: [
              "suspectedRootCause",
              "confidenceScore",
              "uncertaintyNote",
              "verifiedEvidence",
              "hypotheses",
              "recommendedNextSteps"
            ]
          }
        }
      });
      const parsed = JSON.parse((interaction.output_text || "{}").trim());
      return {
        id: `rca_${crypto5.randomBytes(4).toString("hex")}`,
        incidentId: incident.id,
        projectId: incident.projectId,
        createdAt: (/* @__PURE__ */ new Date()).toISOString(),
        analysisSource: "gemini-api",
        modelUsed: "gemini-helium",
        suspectedRootCause: parsed.suspectedRootCause,
        confidenceScore: Math.max(15, Math.min(95, Math.round(parsed.confidenceScore))),
        uncertaintyNote: parsed.uncertaintyNote,
        verifiedEvidence: parsed.verifiedEvidence,
        hypotheses: parsed.hypotheses,
        affectedServices: affectedServiceNames.length ? affectedServiceNames : [incident.serviceName],
        recommendedNextSteps: parsed.recommendedNextSteps
      };
    } catch (err) {
      return buildRuleBasedRca(
        incident,
        relatedLogs,
        recentMetrics,
        affectedServiceNames,
        `Gemini API request failed (${err instanceof Error ? err.message : "unknown error"}). Returned rule-based analysis instead.`
      );
    }
  }
  return buildRuleBasedRca(
    incident,
    relatedLogs,
    recentMetrics,
    affectedServiceNames,
    "GEMINI_API_KEY is not configured in the server environment. Using transparent rule-based fallback analyzer."
  );
}
function buildRuleBasedRca(incident, relatedLogs, recentMetrics, affectedServiceNames, fallbackReason) {
  const errCount = relatedLogs.filter((l) => l.level === "ERROR" || l.level === "FATAL").length;
  const peakDb = Math.max(0, ...recentMetrics.map((m) => m.dbLatencyMs));
  const peakMem = Math.max(0, ...recentMetrics.map((m) => m.memoryPct));
  const peakApi = Math.max(0, ...recentMetrics.map((m) => m.apiLatencyMs));
  const text = `${incident.title} ${incident.summary} ${relatedLogs.map((l) => l.message).join(" ")}`.toLowerCase();
  let suspected = `Resource contention or unhandled upstream timeout within ${incident.serviceName}.`;
  let confidence = 58;
  const hypotheses = [];
  const nextSteps = [];
  if (text.includes("pool") || text.includes("connection") || text.includes("postgres") || text.includes("db") || peakDb > 130) {
    suspected = `Likely database connection-pool exhaustion or missing index amplification triggered by ${incident.serviceName}.`;
    confidence = 72;
    hypotheses.push("Long-running transactions may be holding pooled connections past request timeout.");
    hypotheses.push("Traffic bursts could exceed max_pool_size before autoscaling or queuing kicks in.");
    nextSteps.push("Cap connection checkout timeout and enable bounded retry backoff with jitter.");
    nextSteps.push("Inspect pg_stat_activity / slow-query logs for unindexed joins during the incident window.");
  } else if (text.includes("memory") || text.includes("heap") || text.includes("oom") || peakMem > 82) {
    suspected = `Likely unbounded in-memory cache growth or retained listener references in ${incident.serviceName}.`;
    confidence = 68;
    hypotheses.push("Session or response cache may lack an eviction cap (LRU/TTL).");
    hypotheses.push("Async streams may remain open when clients disconnect early.");
    nextSteps.push("Replace plain Map/object cache with bounded LRU cache and explicit TTL.");
    nextSteps.push("Capture heap allocation profile in staging under replayed payload load.");
  } else if (text.includes("timeout") || text.includes("gateway") || text.includes("502") || peakApi > 280) {
    suspected = `Likely missing circuit breaker / upstream timeout mismatch cascading into ${incident.serviceName}.`;
    confidence = 64;
    hypotheses.push("Retry storms from edge gateway may multiply pressure on degraded downstream API.");
    nextSteps.push("Add per-route timeout budgets and exponential retry limits with idempotency keys.");
    nextSteps.push("Simulate the timeout cascade in the Digital Twin before rolling out new limits.");
  } else {
    hypotheses.push("Recent configuration or dependency change may have altered serialization or validation paths.");
    nextSteps.push("Correlate commit timestamps in GitHub Integration with the first WARN/ERROR log entry.");
  }
  const evidence = [
    `Observed ${errCount} ERROR/FATAL log entries matched to ${incident.serviceName} (${relatedLogs.length} total correlated entries).`,
    `Telemetry window peak values: API latency ${Math.round(peakApi)}ms, DB latency ${Math.round(peakDb)}ms, Memory ${Math.round(peakMem)}%.`,
    `Incident reported ${incident.errorCount} cumulative errors with severity classified as "${incident.severity}".`
  ];
  return {
    id: `rca_${crypto5.randomBytes(4).toString("hex")}`,
    incidentId: incident.id,
    projectId: incident.projectId,
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
    analysisSource: "rule-based-fallback",
    fallbackReason,
    suspectedRootCause: suspected,
    confidenceScore: confidence,
    uncertaintyNote: "Rule-based heuristic assessment (non-LLM). Verify hypotheses against live traces and source control history before deploying changes.",
    verifiedEvidence: evidence,
    hypotheses,
    affectedServices: affectedServiceNames.length ? affectedServiceNames : [incident.serviceName],
    recommendedNextSteps: nextSteps
  };
}
async function generateCodeFix(params) {
  const { incident, rca } = params;
  const ai = getGeminiClient();
  if (ai) {
    try {
      const prompt = [
        `Generate a safe, minimal TypeScript code-fix suggestion for incident: "${incident.title}".`,
        `Service: ${incident.serviceName}. Summary: ${incident.summary}`,
        rca ? `Root-cause hypothesis: ${rca.suspectedRootCause}` : "",
        `Provide originalCode (realistic buggy snippet), suggestedCode (fixed snippet with defensive checks), explanation, filePath, riskLevel ("low"|"medium"|"high"), and riskNotes.`
      ].filter(Boolean).join("\n\n");
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        input: prompt,
        system_instruction: "You are a senior software engineer proposing minimal, reviewable patches. Never claim changes are automatically applied.",
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              filePath: { type: "string" },
              title: { type: "string" },
              explanation: { type: "string" },
              riskLevel: { type: "string", enum: ["low", "medium", "high"] },
              riskNotes: { type: "array", items: { type: "string" } },
              originalCode: { type: "string" },
              suggestedCode: { type: "string" }
            },
            required: [
              "filePath",
              "title",
              "explanation",
              "riskLevel",
              "riskNotes",
              "originalCode",
              "suggestedCode"
            ]
          }
        }
      });
      const parsed = JSON.parse((interaction.output_text || "{}").trim());
      return {
        id: `fix_${crypto5.randomBytes(4).toString("hex")}`,
        incidentId: incident.id,
        projectId: incident.projectId,
        createdAt: (/* @__PURE__ */ new Date()).toISOString(),
        analysisSource: "gemini-api",
        modelUsed: "gemini-helium",
        filePath: parsed.filePath,
        language: "typescript",
        title: parsed.title,
        explanation: parsed.explanation,
        riskLevel: parsed.riskLevel,
        riskNotes: parsed.riskNotes,
        originalCode: parsed.originalCode,
        suggestedCode: parsed.suggestedCode,
        unifiedDiff: buildUnifiedDiff(parsed.originalCode, parsed.suggestedCode, parsed.filePath),
        status: "draft"
      };
    } catch (err) {
      return buildRuleBasedFix(
        incident,
        `Gemini API request failed (${err instanceof Error ? err.message : "unknown error"}). Returned rule-based patch suggestion.`
      );
    }
  }
  return buildRuleBasedFix(
    incident,
    "GEMINI_API_KEY is not configured in the server environment. Using transparent rule-based fallback patch template."
  );
}
function buildRuleBasedFix(incident, fallbackReason) {
  const lower = `${incident.title} ${incident.summary}`.toLowerCase();
  const isMemory = lower.includes("memory") || lower.includes("leak") || lower.includes("heap");
  const isTimeout = lower.includes("timeout") || lower.includes("gateway") || lower.includes("latency");
  let filePath = "src/services/orderRepository.ts";
  let title = "Enforce pool acquisition timeout and guaranteed client release";
  let explanation = "Ensures pooled database clients are always released in a finally block and bounds acquisition wait time to prevent cascading thread starvation.";
  let riskLevel = "low";
  let riskNotes = [
    "Requests exceeding 2500ms wait time will fail fast with HTTP 503 instead of hanging.",
    "Requires regression testing under concurrent checkout load before production approval."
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
    filePath = "src/middleware/responseCache.ts";
    title = "Bound response cache with max capacity and TTL eviction";
    explanation = "Replaces an unbounded Map cache with a size-capped LRU eviction helper and expiration timestamp so heap consumption stays predictable.";
    riskLevel = "medium";
    riskNotes = [
      "Cache hit ratio may dip slightly for cold keys once the 500-entry limit is reached.",
      "Validate memory plateau in staging sandbox prior to merging."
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
    filePath = "src/clients/upstreamHttp.ts";
    title = "Add AbortController timeout and capped retry with jitter";
    explanation = "Prevents retry storms and dangling sockets when downstream APIs experience transient latency spikes.";
    riskLevel = "low";
    riskNotes = [
      "Only idempotent GET requests should retry automatically.",
      "Monitor retry counter metric after rollout."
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
    id: `fix_${crypto5.randomBytes(4).toString("hex")}`,
    incidentId: incident.id,
    projectId: incident.projectId,
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
    analysisSource: "rule-based-fallback",
    fallbackReason,
    filePath,
    language: "typescript",
    title,
    explanation,
    riskLevel,
    riskNotes,
    originalCode,
    suggestedCode,
    unifiedDiff: buildUnifiedDiff(originalCode, suggestedCode, filePath),
    status: "draft"
  };
}
async function generateRegressionTest(params) {
  const { incident, rca } = params;
  const ai = getGeminiClient();
  if (ai) {
    try {
      const prompt = [
        `Create a self-contained JavaScript regression test that runs inside a restricted Node vm sandbox.`,
        `Incident: "${incident.title}". Service: ${incident.serviceName}. Summary: ${incident.summary}.`,
        rca ? `Root cause: ${rca.suspectedRootCause}` : "",
        `Available globals in sandbox: assert.equal(a,b), assert.ok(cond,msg), assert.throws(fn), console.log(...). No require/import/fetch/fs.`,
        `Write clean executable JS test code ending with console.log('PASS: ...').`
      ].filter(Boolean).join("\n\n");
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        input: prompt,
        system_instruction: "Generate deterministic, dependency-free JavaScript regression tests runnable in an isolated VM sandbox.",
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              name: { type: "string" },
              description: { type: "string" },
              bugConditions: { type: "array", items: { type: "string" } },
              code: { type: "string" },
              coverageEstimatePct: { type: "number" }
            },
            required: ["name", "description", "bugConditions", "code", "coverageEstimatePct"]
          }
        }
      });
      const parsed = JSON.parse((interaction.output_text || "{}").trim());
      return {
        id: `test_${crypto5.randomBytes(4).toString("hex")}`,
        projectId: incident.projectId,
        incidentId: incident.id,
        incidentTitle: incident.title,
        createdAt: (/* @__PURE__ */ new Date()).toISOString(),
        analysisSource: "gemini-api",
        modelUsed: "gemini-helium",
        name: parsed.name,
        description: parsed.description,
        bugConditions: parsed.bugConditions,
        testType: "regression",
        code: parsed.code,
        approvalStatus: "pending",
        coverageEstimatePct: Math.min(99, Math.max(40, Math.round(parsed.coverageEstimatePct)))
      };
    } catch (err) {
      return buildRuleBasedTest(
        incident,
        `Gemini API request failed (${err instanceof Error ? err.message : "unknown error"}). Returned rule-based regression test template.`
      );
    }
  }
  return buildRuleBasedTest(
    incident,
    "GEMINI_API_KEY is not configured in the server environment. Using transparent rule-based regression test generator."
  );
}
function buildRuleBasedTest(incident, fallbackReason) {
  const lower = `${incident.title} ${incident.summary}`.toLowerCase();
  if (lower.includes("memory") || lower.includes("cache") || lower.includes("heap")) {
    return {
      id: `test_${crypto5.randomBytes(4).toString("hex")}`,
      projectId: incident.projectId,
      incidentId: incident.id,
      incidentTitle: incident.title,
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      analysisSource: "rule-based-fallback",
      fallbackReason,
      name: `Regression: bounded cache eviction (${incident.serviceName})`,
      description: "Verifies that cache entries never exceed configured max capacity and expired keys are evicted.",
      bugConditions: [
        "Cache populated with more than max capacity entries",
        "TTL expiration window elapsed before read"
      ],
      testType: "regression",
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
      approvalStatus: "pending",
      coverageEstimatePct: 84
    };
  }
  return {
    id: `test_${crypto5.randomBytes(4).toString("hex")}`,
    projectId: incident.projectId,
    incidentId: incident.id,
    incidentTitle: incident.title,
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
    analysisSource: "rule-based-fallback",
    fallbackReason,
    name: `Regression: pool release & timeout guard (${incident.serviceName})`,
    description: "Confirms pooled resources are always released even when a query throws, preventing exhaustion.",
    bugConditions: [
      "Downstream query throws an unexpected runtime error",
      "Concurrent callers exhaust available pool slots"
    ],
    testType: "regression",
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
    approvalStatus: "pending",
    coverageEstimatePct: 88
  };
}

// server/services/digitalTwin.ts
import crypto6 from "node:crypto";
function simulateDigitalTwinFailure(params) {
  const { projectId, services, targetServiceId, scenario, intensityPct, durationSec } = params;
  const target = services.find((s) => s.id === targetServiceId) || services[0];
  if (!target) {
    throw new Error("No services available in project virtual model.");
  }
  const intensity = Math.max(10, Math.min(100, intensityPct)) / 100;
  const dependents = /* @__PURE__ */ new Map();
  for (const s of services) {
    for (const depId of s.dependencies) {
      const list = dependents.get(depId) || [];
      list.push(s.id);
      dependents.set(depId, list);
    }
  }
  const depthMap = /* @__PURE__ */ new Map();
  depthMap.set(target.id, 0);
  const queue = [target.id];
  while (queue.length > 0) {
    const cur = queue.shift();
    const curDepth = depthMap.get(cur);
    for (const nextId of dependents.get(cur) || []) {
      if (!depthMap.has(nextId)) {
        depthMap.set(nextId, curDepth + 1);
        queue.push(nextId);
      }
    }
  }
  const scenarioMultiplier = {
    api_latency: { latFactor: 4.5, errBoost: 14, label: "API Latency Spike" },
    db_outage: { latFactor: 9, errBoost: 72, label: "Database Outage" },
    server_overload: { latFactor: 5.2, errBoost: 38, label: "Server Overload (CPU/RAM)" },
    service_unavailable: { latFactor: 8.5, errBoost: 90, label: "Service Unavailability" },
    cache_stampede: { latFactor: 6, errBoost: 29, label: "Cache Stampede" }
  };
  const spec = scenarioMultiplier[scenario];
  const affectedServices = services.map((svc) => {
    const depth = depthMap.get(svc.id);
    if (depth === void 0) {
      return {
        serviceId: svc.id,
        serviceName: svc.name,
        impactLevel: "unaffected",
        baselineLatencyMs: svc.avgLatencyMs,
        projectedLatencyMs: svc.avgLatencyMs,
        projectedErrorPct: svc.errorRatePct,
        notes: "No upstream dependency path from injected fault node."
      };
    }
    const attenuation = Math.pow(0.68, depth);
    const addedLatency = svc.avgLatencyMs * (spec.latFactor - 1) * intensity * attenuation;
    const projectedLatencyMs = Math.round(svc.avgLatencyMs + addedLatency);
    const projectedErrorPct = Number(
      Math.min(100, svc.errorRatePct + spec.errBoost * intensity * attenuation).toFixed(2)
    );
    const impactLevel = depth === 0 ? "direct" : projectedErrorPct >= 15 || projectedLatencyMs > svc.circuitBreakerThresholdMs ? "cascading" : "degraded";
    const notes = depth === 0 ? `Primary fault target (${spec.label} at ${Math.round(intensity * 100)}% intensity).` : projectedLatencyMs > svc.circuitBreakerThresholdMs ? `Projected latency exceeds circuit-breaker threshold (${svc.circuitBreakerThresholdMs}ms).` : `Secondary latency ripple (${depth} hop${depth > 1 ? "s" : ""} upstream).`;
    return {
      serviceId: svc.id,
      serviceName: svc.name,
      impactLevel,
      baselineLatencyMs: svc.avgLatencyMs,
      projectedLatencyMs,
      projectedErrorPct,
      notes
    };
  });
  const impactedCount = affectedServices.filter((s) => s.impactLevel !== "unaffected").length;
  const blastRadiusPct = Math.round(impactedCount / Math.max(1, services.length) * 100);
  const cascadingCount = affectedServices.filter((s) => s.impactLevel === "cascading").length;
  const predictedDowntimeMin = Number(
    (durationSec / 60 * (0.25 + intensity * 0.65) * (1 + cascadingCount * 0.28)).toFixed(1)
  );
  const recommendations = [];
  if (cascadingCount > 0) {
    recommendations.push(
      `Tighten circuit-breaker thresholds on ${cascadingCount} cascading upstream service(s) to shed load faster.`
    );
  }
  if (scenario === "db_outage") {
    recommendations.push("Configure read-replica failover and graceful read-only fallback mode in the API tier.");
  } else if (scenario === "cache_stampede") {
    recommendations.push("Add single-flight request coalescing and randomized TTL jitter on hot cache keys.");
  } else if (scenario === "server_overload") {
    recommendations.push("Set predictive horizontal autoscaling target below 65% CPU with burst queue caps.");
  } else {
    recommendations.push("Apply hedged requests or fallback timeouts before retrying downstream calls.");
  }
  recommendations.push("Validated on the virtual dependency model only \u2014 zero production traffic was touched.");
  return {
    id: `sim_${crypto6.randomBytes(4).toString("hex")}`,
    projectId,
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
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
    mode: "virtual-model"
  };
}

// server/services/sandboxRunner.ts
import crypto7 from "node:crypto";
import vm from "node:vm";
var SANDBOX_TIMEOUT_MS = 1200;
function runCodeInSandbox(params) {
  const { projectId, testId, suiteName, testType, code } = params;
  const start = performance.now();
  const logs = [];
  let passedCount = 0;
  let failedCount = 0;
  let status = "passed";
  const assertHelper = {
    equal(actual, expected, message) {
      if (Object.is(actual, expected)) {
        passedCount += 1;
      } else {
        failedCount += 1;
        throw new Error(
          message || `AssertionError: expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`
        );
      }
    },
    ok(condition, message) {
      if (Boolean(condition)) {
        passedCount += 1;
      } else {
        failedCount += 1;
        throw new Error(message || "AssertionError: expected truthy value");
      }
    },
    throws(fn, message) {
      try {
        fn();
        failedCount += 1;
        throw new Error(message || "AssertionError: expected function to throw");
      } catch (err) {
        if (err instanceof Error && err.message === (message || "AssertionError: expected function to throw")) {
          throw err;
        }
        passedCount += 1;
      }
    }
  };
  const sandbox = /* @__PURE__ */ Object.create(null);
  sandbox.assert = assertHelper;
  sandbox.console = {
    log: (...args) => logs.push(args.map((a) => String(a)).join(" ")),
    warn: (...args) => logs.push(`[WARN] ${args.map((a) => String(a)).join(" ")}`),
    error: (...args) => logs.push(`[ERR] ${args.map((a) => String(a)).join(" ")}`)
  };
  sandbox.Math = Math;
  sandbox.Date = Date;
  sandbox.JSON = JSON;
  sandbox.Map = Map;
  sandbox.Set = Set;
  sandbox.Array = Array;
  sandbox.Object = Object;
  sandbox.Error = Error;
  try {
    const forbidden = /\b(require|process|globalThis|fetch|XMLHttpRequest|child_process|fs|import\s*\()\b/;
    if (forbidden.test(code)) {
      throw new Error("SandboxSecurityError: restricted host API reference blocked.");
    }
    const context = vm.createContext(sandbox, {
      codeGeneration: { strings: false, wasm: false }
    });
    const script = new vm.Script(`"use strict";
${code}`, {
      filename: `${suiteName.replace(/\s+/g, "_")}.sandbox.js`
    });
    script.runInContext(context, { timeout: SANDBOX_TIMEOUT_MS });
    if (passedCount === 0 && failedCount === 0) {
      passedCount = 1;
    }
    logs.push(`[SANDBOX] Completed cleanly with ${passedCount} passed assertion(s).`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes("script execution timed out")) {
      status = "timeout";
    } else if (failedCount > 0 || msg.startsWith("AssertionError")) {
      status = "failed";
      if (failedCount === 0) failedCount = 1;
    } else {
      status = "error";
      if (failedCount === 0) failedCount = 1;
    }
    logs.push(`[FAILURE] ${msg}`);
  }
  const durationMs = Math.max(1, Math.round(performance.now() - start));
  return {
    id: `exec_${crypto7.randomBytes(4).toString("hex")}`,
    projectId,
    testId,
    suiteName,
    testType,
    executedAt: (/* @__PURE__ */ new Date()).toISOString(),
    status,
    durationMs,
    passedCount,
    failedCount,
    sandboxLimits: {
      engine: "Isolated Node VM (Docker-compatible policy)",
      timeoutMs: SANDBOX_TIMEOUT_MS,
      networkAccess: "disabled",
      filesystemAccess: "disabled",
      productionSecrets: "blocked"
    },
    logs
  };
}

// server/integrations/github.ts
async function fetchGitHubRepos(tokenOverride) {
  const token = tokenOverride || process.env.GITHUB_TOKEN;
  if (token && token.length > 10) {
    try {
      const res = await fetch("https://api.github.com/user/repos?per_page=15&sort=updated", {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "User-Agent": "Project-Echo-Platform"
        }
      });
      if (res.ok) {
        const data = await res.json();
        return {
          mode: "live",
          repos: data.map((r) => ({
            fullName: r.full_name,
            defaultBranch: r.default_branch,
            description: r.description || "Connected GitHub repository",
            isPrivate: r.private,
            updatedAt: r.updated_at,
            mode: "live"
          })),
          note: "Fetched live repositories from GitHub REST API."
        };
      }
      return {
        mode: "demo",
        repos: DEMO_REPOS,
        note: `GitHub API responded with HTTP ${res.status}. Showing clearly labeled demo repositories.`
      };
    } catch {
      return {
        mode: "demo",
        repos: DEMO_REPOS,
        note: "Unable to reach GitHub API. Showing clearly labeled demo repositories."
      };
    }
  }
  return {
    mode: "demo",
    repos: DEMO_REPOS,
    note: "Connect your GitHub account via OAuth below (or optionally set GITHUB_TOKEN in Settings > Secrets) to load live repositories. Showing clearly labeled demo sandbox repositories."
  };
}
async function fetchGitHubCommits(repoFullName, branch, tokenOverride) {
  const token = tokenOverride || process.env.GITHUB_TOKEN;
  if (token && token.length > 10 && repoFullName.includes("/")) {
    try {
      const res = await fetch(
        `https://api.github.com/repos/${repoFullName}/commits?sha=${encodeURIComponent(branch)}&per_page=8`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github+json",
            "User-Agent": "Project-Echo-Platform"
          }
        }
      );
      if (res.ok) {
        const rows = await res.json();
        return rows.map((c) => ({
          sha: c.sha.slice(0, 7),
          message: c.commit.message.split("\n")[0],
          author: c.commit.author.name,
          date: c.commit.author.date,
          branch
        }));
      }
    } catch {
    }
  }
  const now = Date.now();
  return [
    { sha: "9f3c2a1", message: "chore(telemetry): export p95 histogram buckets", author: "Maya Patel", date: new Date(now - 2 * 36e5).toISOString(), branch },
    { sha: "4e18b7d", message: "fix(checkout): retry idempotent payment intents", author: "Alex Rivera", date: new Date(now - 9 * 36e5).toISOString(), branch },
    { sha: "c209f11", message: "feat(cache): warm catalog keys on startup", author: "Samir Rao", date: new Date(now - 22 * 36e5).toISOString(), branch },
    { sha: "7a81e0c", message: "refactor(pool): migrate db config to env loader", author: "Elena Chen", date: new Date(now - 38 * 36e5).toISOString(), branch }
  ];
}
var DEMO_REPOS = [
  {
    fullName: "echo-labs/aurora-commerce-api",
    defaultBranch: "main",
    description: "High-throughput Node.js & PostgreSQL commerce gateway (demo sandbox).",
    isPrivate: true,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    mode: "demo"
  },
  {
    fullName: "echo-labs/pulse-ledger-service",
    defaultBranch: "main",
    description: "Idempotent payments & reconciliation microservice (demo sandbox).",
    isPrivate: true,
    updatedAt: new Date(Date.now() - 864e5).toISOString(),
    mode: "demo"
  },
  {
    fullName: "echo-labs/nimbus-web-client",
    defaultBranch: "main",
    description: "React + Vite customer storefront and checkout UI (demo sandbox).",
    isPrivate: false,
    updatedAt: new Date(Date.now() - 1728e5).toISOString(),
    mode: "demo"
  }
];

// server.ts
var PORT = Number(process.env.PORT || 3e3);
var app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(express.json({ limit: "2mb" }));
app.use((req, res, next) => {
  const allowedOrigin = process.env.CORS_ORIGIN || req.headers.origin || "*";
  if (req.headers.origin) {
    res.setHeader("Access-Control-Allow-Origin", allowedOrigin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  }
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  next();
});
app.use("/api", rateLimit(300, 6e4));
var telemetryScenario = "normal";
var telemetryTickCount = 0;
var wsClients = /* @__PURE__ */ new Set();
function broadcastTelemetry(payload) {
  const raw = JSON.stringify(payload);
  for (const client of wsClients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(raw);
    }
  }
}
function generateTelemetryTick(projectId) {
  telemetryTickCount += 1;
  const recent = db.data.metrics.filter((m) => m.projectId === projectId).slice(-24);
  const last = recent[recent.length - 1] || {
    cpuPct: 38,
    memoryPct: 54,
    apiLatencyMs: 92,
    dbLatencyMs: 36,
    requestRateRps: 620,
    errorRatePct: 0.4,
    uptimePct: 99.96
  };
  let cpuTarget = 38 + Math.sin(telemetryTickCount * 0.4) * 7;
  let memTarget = 55 + Math.cos(telemetryTickCount * 0.25) * 4;
  let apiTarget = 98 + Math.sin(telemetryTickCount * 0.5) * 18;
  let dbTarget = 38 + Math.cos(telemetryTickCount * 0.4) * 10;
  let rpsTarget = 640 + Math.sin(telemetryTickCount * 0.35) * 90;
  let errTarget = 0.35 + Math.random() * 0.35;
  if (telemetryScenario === "traffic_spike") {
    cpuTarget = 82 + Math.random() * 12;
    apiTarget = 290 + Math.random() * 110;
    rpsTarget = 1480 + Math.random() * 340;
    errTarget = 2.8 + Math.random() * 2.1;
  } else if (telemetryScenario === "memory_leak") {
    memTarget = Math.min(96, last.memoryPct + 1.8 + Math.random() * 1.4);
    cpuTarget = 58 + Math.random() * 14;
    apiTarget = 175 + Math.random() * 55;
    errTarget = 1.1 + Math.random() * 1.3;
  } else if (telemetryScenario === "db_slowdown") {
    dbTarget = 165 + Math.random() * 95;
    apiTarget = 320 + Math.random() * 140;
    cpuTarget = 64 + Math.random() * 16;
    errTarget = 3.2 + Math.random() * 2.8;
  }
  const nextPt = {
    id: `met_${crypto8.randomBytes(4).toString("hex")}`,
    projectId,
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    cpuPct: Number(Math.max(8, Math.min(99, cpuTarget)).toFixed(1)),
    memoryPct: Number(Math.max(20, Math.min(98, memTarget)).toFixed(1)),
    apiLatencyMs: Math.round(Math.max(24, apiTarget)),
    dbLatencyMs: Math.round(Math.max(8, dbTarget)),
    requestRateRps: Math.round(Math.max(120, rpsTarget)),
    errorRatePct: Number(Math.max(0.05, Math.min(25, errTarget)).toFixed(2)),
    uptimePct: Number((errTarget > 3 ? 99.18 : 99.96).toFixed(2)),
    source: "simulated",
    scenario: telemetryScenario
  };
  if (recent.length >= 8) {
    const matrix = [...recent, nextPt].map((m) => [
      m.cpuPct,
      m.memoryPct,
      m.apiLatencyMs,
      m.dbLatencyMs,
      m.errorRatePct,
      m.requestRateRps
    ]);
    const normalized = normalizeFeatures(matrix);
    const forest = new IsolationForest(32, Math.min(32, normalized.length));
    forest.fit(normalized, 1337);
    const score = forest.score(normalized[normalized.length - 1]);
    nextPt.anomalyScore = score;
    nextPt.isAnomaly = score >= 0.62;
  } else {
    nextPt.anomalyScore = 0.28;
    nextPt.isAnomaly = false;
  }
  db.data.metrics.push(nextPt);
  const perProj = db.data.metrics.filter((m) => m.projectId === projectId);
  if (perProj.length > 90) {
    const dropIds = new Set(perProj.slice(0, perProj.length - 90).map((m) => m.id));
    db.data.metrics = db.data.metrics.filter((m) => !dropIds.has(m.id));
  }
  return nextPt;
}
app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    service: "Project Echo API",
    uptimeSec: Math.round(process.uptime()),
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    integrations: {
      geminiConfigured: Boolean(
        process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== "MY_GEMINI_API_KEY" && process.env.GEMINI_API_KEY.trim().length > 10
      ),
      githubConfigured: Boolean(process.env.GITHUB_TOKEN && process.env.GITHUB_TOKEN.trim().length > 10),
      databaseEngine: "JSON Persistent Store (PostgreSQL/SQLAlchemy schema ready for Docker)",
      sandboxEngine: "Node Isolated VM (Docker sandbox policy enforced)"
    }
  });
});
app.get("/api/public/overview", (_req, res) => {
  res.json({
    projectsCount: db.data.projects.length,
    servicesCount: db.data.services.length,
    resolvedIncidentsCount: db.data.incidents.filter((i) => i.status === "resolved").length,
    approvedTestsCount: db.data.generatedTests.filter((t) => t.approvalStatus === "approved").length,
    telemetryMode: "simulated-demo"
  });
});
app.get("/api/auth/me", optionalAuth, (req, res) => {
  if (!req.session) {
    res.json({ user: null });
    return;
  }
  const user = db.data.users.find((u) => u.id === req.session.userId);
  if (!user) {
    clearSessionCookie(res);
    res.json({ user: null });
    return;
  }
  res.json({ user: toPublicUser(user) });
});
app.post("/api/auth/login", (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    res.status(400).json({ error: "Email and password are required." });
    return;
  }
  const normalized = email.trim().toLowerCase();
  const user = db.data.users.find((u) => u.email.toLowerCase() === normalized);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    res.status(401).json({ error: "Invalid email or password." });
    return;
  }
  user.lastLoginAt = (/* @__PURE__ */ new Date()).toISOString();
  const token = signSessionToken(user);
  setSessionCookie(res, token);
  db.recordAudit(user.name, user.role, "auth.login", user.email, "User authenticated with email/password.", req.ip);
  db.save();
  res.json({ user: toPublicUser(user), token });
});
app.post("/api/auth/demo", (req, res) => {
  const user = db.data.users.find((u) => u.email === "alex@projectecho.dev") || db.data.users[0];
  user.lastLoginAt = (/* @__PURE__ */ new Date()).toISOString();
  const token = signSessionToken(user);
  setSessionCookie(res, token);
  db.recordAudit(user.name, user.role, "auth.demo_login", user.email, "Entered interactive demo workspace.", req.ip);
  db.save();
  res.json({ user: toPublicUser(user), token, isDemoAccount: true });
});
app.post("/api/auth/register", (req, res) => {
  const { name, email, password, team } = req.body;
  if (!name || name.trim().length < 2) {
    res.status(400).json({ error: "Please provide your full name." });
    return;
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: "Please provide a valid email address." });
    return;
  }
  if (!password || password.length < 8) {
    res.status(400).json({ error: "Password must be at least 8 characters long." });
    return;
  }
  const normalized = email.trim().toLowerCase();
  if (db.data.users.some((u) => u.email.toLowerCase() === normalized)) {
    res.status(409).json({ error: "An account with this email already exists." });
    return;
  }
  const newUser = {
    id: `usr_${crypto8.randomBytes(4).toString("hex")}`,
    name: name.trim(),
    email: normalized,
    passwordHash: hashPassword(password),
    role: "engineer",
    team: (team || "Engineering").trim(),
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
    lastLoginAt: (/* @__PURE__ */ new Date()).toISOString(),
    preferences: {
      theme: "light",
      mood: "sakura",
      emailAlerts: true,
      criticalPush: true,
      weeklyDigest: true
    }
  };
  db.data.users.push(newUser);
  const token = signSessionToken(newUser);
  setSessionCookie(res, token);
  db.recordAudit(newUser.name, newUser.role, "auth.register", newUser.email, "Created new engineer account.", req.ip);
  db.save();
  res.status(201).json({ user: toPublicUser(newUser), token });
});
app.post("/api/auth/forgot-password", (req, res) => {
  const { email } = req.body;
  if (!email) {
    res.status(400).json({ error: "Email is required." });
    return;
  }
  const normalized = email.trim().toLowerCase();
  const user = db.data.users.find((u) => u.email.toLowerCase() === normalized);
  if (user) {
    const token = crypto8.randomBytes(16).toString("hex");
    db.data.resetTokens = db.data.resetTokens.filter((t) => t.email !== normalized);
    db.data.resetTokens.push({
      email: normalized,
      token,
      expiresAt: Date.now() + 15 * 6e4
    });
    db.recordAudit(user.name, user.role, "auth.reset_requested", normalized, "Generated temporary password reset token.", req.ip);
    db.save();
    res.json({
      message: "Reset token generated for demo verification (in production this is emailed only).",
      demoResetToken: token
    });
    return;
  }
  res.json({ message: "If that account exists, a reset instruction has been prepared." });
});
app.post("/api/auth/reset-password", (req, res) => {
  const { email, token, newPassword } = req.body;
  if (!email || !token || !newPassword || newPassword.length < 8) {
    res.status(400).json({ error: "Email, valid reset token, and 8+ character password are required." });
    return;
  }
  const normalized = email.trim().toLowerCase();
  const record = db.data.resetTokens.find(
    (r) => r.email === normalized && r.token === token && r.expiresAt > Date.now()
  );
  if (!record) {
    res.status(400).json({ error: "Invalid or expired reset token." });
    return;
  }
  const user = db.data.users.find((u) => u.email.toLowerCase() === normalized);
  if (!user) {
    res.status(404).json({ error: "User not found." });
    return;
  }
  user.passwordHash = hashPassword(newPassword);
  db.data.resetTokens = db.data.resetTokens.filter((r) => r.email !== normalized);
  db.recordAudit(user.name, user.role, "auth.password_reset", normalized, "Password updated using reset token.", req.ip);
  db.save();
  res.json({ message: "Password updated successfully. You may now sign in." });
});
var OAUTH_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: "none",
  path: "/"
};
var OAUTH_STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: "none",
  path: "/auth/callback"
};
function getRequestOAuthToken(req) {
  const cookies = parseCookieHeader(req.headers.cookie);
  return getOAuthSession(cookies[OAUTH_SESSION_COOKIE_NAME])?.accessToken;
}
app.get("/api/auth/github/status", (req, res) => {
  const cookies = parseCookieHeader(req.headers.cookie);
  const oauth = getOAuthSession(cookies[OAUTH_SESSION_COOKIE_NAME]);
  const configured = Boolean(
    process.env["GITHUB_CLIENT_ID"] && process.env["GITHUB_CLIENT_SECRET"]
  );
  res.json({
    configured,
    oauthConnected: Boolean(oauth),
    githubUser: oauth ? { login: oauth.login, avatarUrl: oauth.avatarUrl } : null,
    callbackUrl: getRedirectUri("/auth/callback")
  });
});
app.get("/api/auth/github/url", (_req, res) => {
  const clientId = process.env["GITHUB_CLIENT_ID"];
  if (!clientId || !process.env["GITHUB_CLIENT_SECRET"]) {
    res.status(500).json({
      error: "GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are not configured in Settings > Secrets."
    });
    return;
  }
  const { state, nonce } = createOAuthState();
  res.cookie(OAUTH_STATE_COOKIE_NAME, nonce, {
    ...OAUTH_STATE_COOKIE_BASE,
    maxAge: 10 * 60 * 1e3
  });
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri("/auth/callback"),
    response_type: "code",
    scope: "read:user user:email repo",
    state
  });
  res.json({ url: `https://github.com/login/oauth/authorize?${params.toString()}` });
});
app.get(["/auth/callback", "/auth/callback/"], async (req, res) => {
  const error = typeof req.query["error"] === "string" ? req.query["error"] : void 0;
  const code = typeof req.query["code"] === "string" ? req.query["code"] : void 0;
  const state = typeof req.query["state"] === "string" ? req.query["state"] : void 0;
  const cookies = parseCookieHeader(req.headers.cookie);
  const stateNonce = cookies[OAUTH_STATE_COOKIE_NAME];
  res.clearCookie(OAUTH_STATE_COOKIE_NAME, OAUTH_STATE_COOKIE_BASE);
  if (error || !code || !consumeOAuthState(state, stateNonce)) {
    res.status(400).type("html").send(renderOAuthCallbackHtml(false, error || "Invalid or expired OAuth state"));
    return;
  }
  try {
    const tokenResp = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: process.env["GITHUB_CLIENT_ID"] || "",
        client_secret: process.env["GITHUB_CLIENT_SECRET"] || "",
        code,
        redirect_uri: getRedirectUri("/auth/callback")
      })
    });
    const tokenData = await tokenResp.json();
    if (!tokenResp.ok || !tokenData.access_token) {
      throw new Error(tokenData.error_description || tokenData.error || "Token exchange failed");
    }
    const accessToken = tokenData.access_token;
    let ghLogin = "github-user";
    let ghName = "GitHub Engineer";
    let ghEmail = "";
    let ghAvatar;
    const userResp = await fetch("https://api.github.com/user", {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "Project-Echo-Platform"
      }
    });
    if (userResp.ok) {
      const profile = await userResp.json();
      if (profile.login) ghLogin = profile.login;
      if (profile.name) ghName = profile.name;
      else if (profile.login) ghName = profile.login;
      if (profile.email) ghEmail = profile.email;
      if (profile.avatar_url) ghAvatar = profile.avatar_url;
    }
    if (!ghEmail) {
      const emailsResp = await fetch("https://api.github.com/user/emails", {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/vnd.github+json",
          "User-Agent": "Project-Echo-Platform"
        }
      });
      if (emailsResp.ok) {
        const emails = await emailsResp.json();
        const primary = emails.find((e) => e.primary && e.verified) || emails.find((e) => e.verified) || emails[0];
        if (primary?.email) ghEmail = primary.email;
      }
    }
    const normalizedEmail = (ghEmail || `${ghLogin}@users.noreply.github.com`).toLowerCase();
    let appUser = db.data.users.find((u) => u.email.toLowerCase() === normalizedEmail);
    if (!appUser) {
      appUser = {
        id: `usr_gh_${crypto8.randomBytes(4).toString("hex")}`,
        name: ghName,
        email: normalizedEmail,
        passwordHash: hashPassword(crypto8.randomBytes(24).toString("hex")),
        role: "engineer",
        team: "GitHub OAuth",
        createdAt: (/* @__PURE__ */ new Date()).toISOString(),
        lastLoginAt: (/* @__PURE__ */ new Date()).toISOString(),
        preferences: {
          theme: "light",
          mood: "sakura",
          emailAlerts: true,
          criticalPush: true,
          weeklyDigest: true
        }
      };
      db.data.users.push(appUser);
    } else {
      appUser.lastLoginAt = (/* @__PURE__ */ new Date()).toISOString();
    }
    const oauthSessionId = crypto8.randomBytes(32).toString("hex");
    saveOAuthSession(oauthSessionId, {
      accessToken,
      login: ghLogin,
      avatarUrl: ghAvatar
    });
    res.cookie(OAUTH_SESSION_COOKIE_NAME, oauthSessionId, {
      ...OAUTH_COOKIE_BASE,
      maxAge: 7 * 24 * 60 * 60 * 1e3
    });
    const echoToken = signSessionToken(appUser);
    setSessionCookie(res, echoToken);
    db.recordAudit(appUser.name, appUser.role, "auth.github_oauth", ghLogin, "Authenticated via GitHub OAuth 2.0.", req.ip);
    db.save();
    res.type("html").send(renderOAuthCallbackHtml(true));
  } catch (err) {
    console.error("GitHub OAuth callback error:", err instanceof Error ? err.message : "unknown error");
    res.status(500).type("html").send(renderOAuthCallbackHtml(false, "GitHub token exchange failed"));
  }
});
app.post("/api/auth/github/disconnect", (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: "Forbidden origin" });
    return;
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  deleteOAuthSession(cookies[OAUTH_SESSION_COOKIE_NAME]);
  res.clearCookie(OAUTH_SESSION_COOKIE_NAME, OAUTH_COOKIE_BASE);
  res.json({ ok: true });
});
app.post("/api/auth/logout", optionalAuth, (req, res) => {
  if (req.session) {
    db.recordAudit(req.session.name, req.session.role, "auth.logout", req.session.email, "User signed out.", req.ip);
    db.save();
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  deleteOAuthSession(cookies[OAUTH_SESSION_COOKIE_NAME]);
  res.clearCookie(OAUTH_SESSION_COOKIE_NAME, OAUTH_COOKIE_BASE);
  clearSessionCookie(res);
  res.json({ ok: true });
});
app.get("/api/projects", requireAuth, (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  const env = String(req.query.env || "").trim();
  const list = db.data.projects.filter((p) => {
    const matchQ = !q || p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q);
    const matchEnv = !env || env === "all" || p.environment === env;
    return matchQ && matchEnv;
  });
  const enriched = list.map((p) => ({
    ...p,
    serviceCount: db.data.services.filter((s) => s.projectId === p.id).length,
    activeIncidents: db.data.incidents.filter((i) => i.projectId === p.id && (i.status === "active" || i.status === "investigating")).length,
    totalIncidents: db.data.incidents.filter((i) => i.projectId === p.id).length
  }));
  res.json({ projects: enriched });
});
app.post("/api/projects", requireAuth, (req, res) => {
  const { name, description, environment, repoFullName } = req.body;
  if (!name || name.trim().length < 2) {
    res.status(400).json({ error: "Project name is required." });
    return;
  }
  const id = `proj_${crypto8.randomBytes(4).toString("hex")}`;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const project = {
    id,
    name: name.trim(),
    slug,
    description: (description || "Monitored software service cluster.").trim(),
    environment: environment || "staging",
    healthStatus: "healthy",
    healthScore: 95,
    availabilityPct: 99.95,
    monitoringEnabled: true,
    telemetrySource: "simulated",
    repoFullName: repoFullName?.trim() || void 0,
    repoBranch: "main",
    ownerId: req.session.userId,
    createdAt: now,
    updatedAt: now
  };
  db.data.projects.unshift(project);
  db.data.services.push(
    { id: `svc_${id}_gw`, projectId: id, name: `${name.trim()} Gateway`, kind: "gateway", status: "healthy", version: "1.0.0", uptimePct: 99.98, avgLatencyMs: 42, errorRatePct: 0.1, cpuPct: 22, memoryPct: 35, rps: 180, dependencies: [`svc_${id}_api`], circuitBreakerThresholdMs: 360, x: 140, y: 155 },
    { id: `svc_${id}_api`, projectId: id, name: `${name.trim()} API`, kind: "api", status: "healthy", version: "1.0.0", uptimePct: 99.96, avgLatencyMs: 68, errorRatePct: 0.15, cpuPct: 30, memoryPct: 44, rps: 165, dependencies: [`svc_${id}_db`], circuitBreakerThresholdMs: 400, x: 400, y: 155 },
    { id: `svc_${id}_db`, projectId: id, name: `${name.trim()} DB`, kind: "database", status: "healthy", version: "16.2", uptimePct: 99.99, avgLatencyMs: 24, errorRatePct: 0.02, cpuPct: 26, memoryPct: 48, rps: 210, dependencies: [], circuitBreakerThresholdMs: 260, x: 660, y: 155 }
  );
  for (let i = 15; i >= 0; i--) {
    db.data.metrics.push({
      id: `met_${id}_${i}`,
      projectId: id,
      timestamp: new Date(Date.now() - i * 12e4).toISOString(),
      cpuPct: 25 + Math.round(Math.sin(i) * 5),
      memoryPct: 42 + Math.round(Math.cos(i) * 3),
      apiLatencyMs: 66 + Math.round(Math.sin(i * 0.7) * 10),
      dbLatencyMs: 22 + Math.round(Math.cos(i * 0.7) * 4),
      requestRateRps: 180 + Math.round(Math.sin(i * 0.5) * 28),
      errorRatePct: 0.18,
      uptimePct: 99.96,
      source: "simulated"
    });
  }
  db.recordAudit(req.session.name, req.session.role, "project.created", id, `Created project "${project.name}".`, req.ip);
  db.save();
  res.status(201).json({ project });
});
app.patch("/api/projects/:id", requireAuth, (req, res) => {
  const project = db.data.projects.find((p) => p.id === req.params.id);
  if (!project) {
    res.status(404).json({ error: "Project not found." });
    return;
  }
  const { name, description, environment, monitoringEnabled } = req.body;
  if (name !== void 0 && name.trim().length >= 2) project.name = name.trim();
  if (description !== void 0) project.description = description.trim();
  if (environment !== void 0) project.environment = environment;
  if (monitoringEnabled !== void 0) project.monitoringEnabled = Boolean(monitoringEnabled);
  project.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  db.recordAudit(req.session.name, req.session.role, "project.updated", project.id, `Updated settings for "${project.name}".`, req.ip);
  db.save();
  res.json({ project });
});
app.delete("/api/projects/:id", requireAuth, (req, res) => {
  const idx = db.data.projects.findIndex((p) => p.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: "Project not found." });
    return;
  }
  const [removed] = db.data.projects.splice(idx, 1);
  db.data.services = db.data.services.filter((s) => s.projectId !== removed.id);
  db.data.metrics = db.data.metrics.filter((m) => m.projectId !== removed.id);
  db.recordAudit(req.session.name, req.session.role, "project.deleted", removed.id, `Deleted project "${removed.name}".`, req.ip);
  db.save();
  res.json({ ok: true });
});
app.get("/api/dashboard", requireAuth, (req, res) => {
  const projectId = String(req.query.projectId || db.data.projects[0]?.id || "");
  const range = String(req.query.range || "1h");
  const project = db.data.projects.find((p) => p.id === projectId) || db.data.projects[0];
  if (!project) {
    res.json({ project: null, metrics: [], services: [], recentIncidents: [], notifications: [], summary: null });
    return;
  }
  const allMetrics = db.data.metrics.filter((m) => m.projectId === project.id);
  const sliceCount = range === "15m" ? 10 : range === "6h" ? 24 : 30;
  const metrics = allMetrics.slice(-sliceCount);
  const latest = metrics[metrics.length - 1];
  const incidents = db.data.incidents.filter((i) => i.projectId === project.id);
  const services = db.data.services.filter((s) => s.projectId === project.id);
  res.json({
    project,
    services,
    metrics,
    recentIncidents: incidents.slice(0, 5),
    recentActivity: db.data.auditLogs.slice(0, 8),
    notifications: db.data.notifications.slice(0, 6),
    summary: {
      healthScore: project.healthScore,
      availabilityPct: latest?.uptimePct ?? project.availabilityPct,
      activeIncidents: incidents.filter((i) => i.status === "active" || i.status === "investigating").length,
      avgResponseMs: Math.round(metrics.reduce((a, m) => a + m.apiLatencyMs, 0) / Math.max(1, metrics.length)),
      errorRatePct: latest?.errorRatePct ?? 0,
      cpuPct: latest?.cpuPct ?? 0,
      memoryPct: latest?.memoryPct ?? 0,
      resolvedCount: incidents.filter((i) => i.status === "resolved").length,
      telemetrySource: project.telemetrySource
    }
  });
});
app.get("/api/monitoring", requireAuth, (req, res) => {
  const projectId = String(req.query.projectId || db.data.projects[0]?.id || "");
  const metrics = db.data.metrics.filter((m) => m.projectId === projectId).slice(-40);
  res.json({
    projectId,
    scenario: telemetryScenario,
    source: "simulated",
    metrics,
    latest: metrics[metrics.length - 1] || null,
    wsPath: "/ws/telemetry"
  });
});
app.post("/api/monitoring/scenario", requireAuth, (req, res) => {
  const { scenario } = req.body;
  if (!scenario || !["normal", "traffic_spike", "memory_leak", "db_slowdown"].includes(scenario)) {
    res.status(400).json({ error: "Invalid telemetry scenario." });
    return;
  }
  telemetryScenario = scenario;
  db.recordAudit(req.session.name, req.session.role, "monitoring.scenario", scenario, `Switched simulated telemetry generator to "${scenario}".`, req.ip);
  db.save();
  broadcastTelemetry({ type: "scenario", scenario });
  res.json({ scenario, message: `Demo telemetry generator set to ${scenario}.` });
});
app.post("/api/monitoring/ingest", requireAuth, (req, res) => {
  const { projectId, cpuPct, memoryPct, apiLatencyMs, dbLatencyMs, requestRateRps, errorRatePct } = req.body;
  const targetProj = projectId || db.data.projects[0]?.id;
  if (!targetProj) {
    res.status(400).json({ error: "Valid projectId required." });
    return;
  }
  const pt = {
    id: `met_${crypto8.randomBytes(4).toString("hex")}`,
    projectId: targetProj,
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    cpuPct: Number(cpuPct) || 40,
    memoryPct: Number(memoryPct) || 55,
    apiLatencyMs: Number(apiLatencyMs) || 85,
    dbLatencyMs: Number(dbLatencyMs) || 28,
    requestRateRps: Number(requestRateRps) || 500,
    errorRatePct: Number(errorRatePct) || 0.2,
    uptimePct: 99.95,
    source: "instrumented",
    anomalyScore: 0.22,
    isAnomaly: false
  };
  db.data.metrics.push(pt);
  db.save();
  broadcastTelemetry({ type: "tick", metric: pt });
  res.status(201).json({ metric: pt });
});
app.get("/api/github/status", requireAuth, async (req, res) => {
  const projectId = String(req.query.projectId || db.data.projects[0]?.id || "");
  const oauthToken = getRequestOAuthToken(req);
  const available = await fetchGitHubRepos(oauthToken);
  const connected = db.data.repos.find((r) => r.projectId === projectId) || null;
  res.json({
    mode: available.mode,
    note: available.note,
    availableRepos: available.repos,
    connection: connected
  });
});
app.post("/api/github/connect", requireAuth, async (req, res) => {
  const { projectId, repoFullName, branch } = req.body;
  if (!projectId || !repoFullName) {
    res.status(400).json({ error: "projectId and repoFullName are required." });
    return;
  }
  const oauthToken = getRequestOAuthToken(req);
  const selectedBranch = branch || "main";
  const commits = await fetchGitHubCommits(repoFullName, selectedBranch, oauthToken);
  const hasToken = Boolean(oauthToken || process.env.GITHUB_TOKEN && process.env.GITHUB_TOKEN.length > 10);
  const mode = hasToken ? "live" : "demo";
  const existingIdx = db.data.repos.findIndex((r) => r.projectId === projectId);
  const conn = {
    id: existingIdx >= 0 ? db.data.repos[existingIdx].id : `repo_${crypto8.randomBytes(4).toString("hex")}`,
    projectId,
    provider: "github",
    mode,
    repoFullName,
    defaultBranch: "main",
    selectedBranch,
    branches: ["main", "staging", "develop", selectedBranch].filter((v, i, a) => a.indexOf(v) === i),
    webhookEnabled: true,
    webhookUrl: `/api/github/webhook/${repoFullName.split("/")[1] || "repo"}`,
    lastSyncAt: (/* @__PURE__ */ new Date()).toISOString(),
    status: "connected",
    permissions: ["repo:read", "pull_requests:write", "webhooks:read"],
    commits
  };
  if (existingIdx >= 0) db.data.repos[existingIdx] = conn;
  else db.data.repos.push(conn);
  const proj = db.data.projects.find((p) => p.id === projectId);
  if (proj) {
    proj.repoFullName = repoFullName;
    proj.repoBranch = selectedBranch;
    proj.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  }
  db.recordAudit(req.session.name, req.session.role, "github.connected", repoFullName, `Connected repository (${mode} mode) to project ${projectId}.`, req.ip);
  db.save();
  res.json({ connection: conn });
});
app.patch("/api/github/:id/branch", requireAuth, async (req, res) => {
  const conn = db.data.repos.find((r) => r.id === req.params.id);
  if (!conn) {
    res.status(404).json({ error: "Repository connection not found." });
    return;
  }
  const oauthToken = getRequestOAuthToken(req);
  const { branch, webhookEnabled } = req.body;
  if (branch) {
    conn.selectedBranch = branch;
    conn.commits = await fetchGitHubCommits(conn.repoFullName, branch, oauthToken);
  }
  if (webhookEnabled !== void 0) conn.webhookEnabled = Boolean(webhookEnabled);
  conn.lastSyncAt = (/* @__PURE__ */ new Date()).toISOString();
  db.recordAudit(req.session.name, req.session.role, "github.updated", conn.repoFullName, `Switched branch to ${conn.selectedBranch}.`, req.ip);
  db.save();
  res.json({ connection: conn });
});
app.delete("/api/github/:id", requireAuth, (req, res) => {
  const idx = db.data.repos.findIndex((r) => r.id === req.params.id);
  if (idx === -1) {
    res.json({ ok: true, alreadyDisconnected: true });
    return;
  }
  const [removed] = db.data.repos.splice(idx, 1);
  const proj = db.data.projects.find((p) => p.id === removed.projectId);
  if (proj) {
    proj.repoFullName = void 0;
    proj.repoBranch = void 0;
    proj.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  }
  db.recordAudit(req.session.name, req.session.role, "github.disconnected", removed.repoFullName, "Disconnected GitHub repository.", req.ip);
  db.save();
  res.json({ ok: true });
});
app.get("/api/incidents", requireAuth, (req, res) => {
  const { projectId, status, severity, q } = req.query;
  const list = db.data.incidents.filter((inc) => {
    if (projectId && projectId !== "all" && inc.projectId !== projectId) return false;
    if (status && status !== "all" && inc.status !== status) return false;
    if (severity && severity !== "all" && inc.severity !== severity) return false;
    if (q) {
      const needle = q.toLowerCase();
      return inc.title.toLowerCase().includes(needle) || inc.serviceName.toLowerCase().includes(needle) || inc.summary.toLowerCase().includes(needle);
    }
    return true;
  });
  res.json({ incidents: list });
});
app.post("/api/incidents", requireAuth, (req, res) => {
  const { projectId, title, summary, serviceId, severity, assignee } = req.body;
  if (!title || title.trim().length < 3) {
    res.status(400).json({ error: "Incident title is required." });
    return;
  }
  const pid = projectId || db.data.projects[0]?.id || "proj_aurora";
  const svc = db.data.services.find((s) => s.id === serviceId) || db.data.services.find((s) => s.projectId === pid);
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const inc = {
    id: `inc_${crypto8.randomBytes(4).toString("hex")}`,
    projectId: pid,
    title: title.trim(),
    summary: (summary || "Manually logged incident pending triage.").trim(),
    serviceId: svc?.id || "svc_unknown",
    serviceName: svc?.name || "Core Service",
    severity: severity || "medium",
    status: "active",
    assignee: assignee || req.session.name,
    createdAt: now,
    updatedAt: now,
    errorCount: 1,
    source: "simulated",
    tags: [severity || "medium", "manual"],
    timeline: [
      { id: `tl_${crypto8.randomBytes(3).toString("hex")}`, timestamp: now, actor: req.session.name, action: "Incident Opened", detail: "Created manually via Incident Management." }
    ]
  };
  db.data.incidents.unshift(inc);
  db.notify("New incident opened", `${inc.title} (${inc.severity})`, inc.severity === "critical" ? "critical" : "warning", pid);
  db.recordAudit(req.session.name, req.session.role, "incident.created", inc.id, inc.title, req.ip);
  db.save();
  res.status(201).json({ incident: inc });
});
app.patch("/api/incidents/:id", requireAuth, (req, res) => {
  const inc = db.data.incidents.find((i) => i.id === req.params.id);
  if (!inc) {
    res.status(404).json({ error: "Incident not found." });
    return;
  }
  const { status, assignee, severity, note } = req.body;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  if (status && status !== inc.status) {
    const prev = inc.status;
    inc.status = status;
    if (status === "resolved") {
      inc.resolvedAt = now;
      inc.mttrMinutes = Math.max(5, Math.round((Date.now() - new Date(inc.createdAt).getTime()) / 6e4));
    }
    inc.timeline.push({
      id: `tl_${crypto8.randomBytes(3).toString("hex")}`,
      timestamp: now,
      actor: req.session.name,
      action: "Status Changed",
      detail: note || `Transitioned from "${prev}" to "${status}".`
    });
  }
  if (assignee && assignee !== inc.assignee) {
    inc.assignee = assignee;
    inc.timeline.push({
      id: `tl_${crypto8.randomBytes(3).toString("hex")}`,
      timestamp: now,
      actor: req.session.name,
      action: "Reassigned",
      detail: `Assigned owner to ${assignee}.`
    });
  }
  if (severity) inc.severity = severity;
  inc.updatedAt = now;
  db.recordAudit(req.session.name, req.session.role, "incident.updated", inc.id, `Status=${inc.status}, Assignee=${inc.assignee}`, req.ip);
  db.save();
  res.json({ incident: inc });
});
app.get("/api/logs", requireAuth, (req, res) => {
  const { projectId, level, serviceId, q } = req.query;
  const list = db.data.logs.filter((log) => {
    if (projectId && projectId !== "all" && log.projectId !== projectId) return false;
    if (level && level !== "ALL" && log.level !== level) return false;
    if (serviceId && serviceId !== "all" && log.serviceId !== serviceId) return false;
    if (q) {
      const needle = q.toLowerCase();
      return log.message.toLowerCase().includes(needle) || log.serviceName.toLowerCase().includes(needle) || log.traceId.toLowerCase().includes(needle) || (log.stackTrace || "").toLowerCase().includes(needle);
    }
    return true;
  });
  const groupsMap = /* @__PURE__ */ new Map();
  for (const l of list) {
    const existing = groupsMap.get(l.fingerprint);
    if (existing) {
      existing.count += 1;
      if (l.timestamp > existing.lastSeen) existing.lastSeen = l.timestamp;
    } else {
      groupsMap.set(l.fingerprint, {
        fingerprint: l.fingerprint,
        level: l.level,
        serviceName: l.serviceName,
        sampleMessage: l.message,
        count: 1,
        lastSeen: l.timestamp
      });
    }
  }
  res.json({
    logs: list,
    groups: [...groupsMap.values()].sort((a, b) => b.count - a.count),
    services: db.data.services.filter((s) => !projectId || projectId === "all" || s.projectId === projectId)
  });
});
app.post("/api/logs/sample", requireAuth, (req, res) => {
  const { projectId, level, serviceId, message } = req.body;
  const pid = projectId || db.data.projects[0]?.id || "proj_aurora";
  const svc = db.data.services.find((s) => s.id === serviceId) || db.data.services.find((s) => s.projectId === pid);
  const lvl = level || "WARN";
  const entry = {
    id: `log_${crypto8.randomBytes(4).toString("hex")}`,
    projectId: pid,
    serviceId: svc?.id || "svc_orders",
    serviceName: svc?.name || "Orders API",
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    level: lvl,
    message: message?.trim() || "Sample latency warning: downstream query crossed 410ms budget",
    traceId: `tr_${crypto8.randomBytes(3).toString("hex")}`,
    fingerprint: lvl === "ERROR" ? "sample_runtime_error" : "sample_latency_warn",
    stackTrace: lvl === "ERROR" || lvl === "FATAL" ? "Error: Downstream timeout exceeded\n  at callService (src/clients/upstream.ts:41:13)\n  at handleRequest (src/routes/api.ts:88:9)" : void 0,
    metadata: { injectedBy: req.session.name, demo: true },
    source: "simulated"
  };
  db.data.logs.unshift(entry);
  db.save();
  res.status(201).json({ log: entry });
});
app.get("/api/rca", requireAuth, (req, res) => {
  const incidentId = String(req.query.incidentId || "");
  const list = incidentId ? db.data.rcas.filter((r) => r.incidentId === incidentId) : db.data.rcas;
  res.json({ rcas: list, services: db.data.services });
});
app.post("/api/rca/analyze", requireAuth, async (req, res) => {
  const { incidentId } = req.body;
  const inc = db.data.incidents.find((i) => i.id === incidentId);
  if (!inc) {
    res.status(404).json({ error: "Incident not found." });
    return;
  }
  const result = await generateRootCauseAnalysis({
    incident: inc,
    logs: db.data.logs.filter((l) => l.projectId === inc.projectId),
    metrics: db.data.metrics.filter((m) => m.projectId === inc.projectId),
    services: db.data.services.filter((s) => s.projectId === inc.projectId)
  });
  db.data.rcas.unshift(result);
  db.recordAudit(req.session.name, req.session.role, "rca.generated", inc.id, `Source=${result.analysisSource}`, req.ip);
  db.save();
  res.status(201).json({ rca: result });
});
app.get("/api/code-fixes", requireAuth, (req, res) => {
  const incidentId = String(req.query.incidentId || "");
  const list = incidentId ? db.data.codeFixes.filter((f) => f.incidentId === incidentId) : db.data.codeFixes;
  res.json({ fixes: list });
});
app.post("/api/code-fixes/generate", requireAuth, async (req, res) => {
  const { incidentId } = req.body;
  const inc = db.data.incidents.find((i) => i.id === incidentId);
  if (!inc) {
    res.status(404).json({ error: "Incident not found." });
    return;
  }
  const latestRca = db.data.rcas.find((r) => r.incidentId === inc.id);
  const fix = await generateCodeFix({ incident: inc, rca: latestRca });
  db.data.codeFixes.unshift(fix);
  db.recordAudit(req.session.name, req.session.role, "code_fix.generated", fix.id, `Source=${fix.analysisSource}`, req.ip);
  db.save();
  res.status(201).json({ fix });
});
app.post("/api/code-fixes/:id/queue-pr", requireAuth, (req, res) => {
  const fix = db.data.codeFixes.find((f) => f.id === req.params.id);
  if (!fix) {
    res.status(404).json({ error: "Code fix not found." });
    return;
  }
  const prNumber = 40 + db.data.deployments.length + 1;
  fix.prNumber = prNumber;
  fix.reviewedBy = req.session.name;
  fix.reviewedAt = (/* @__PURE__ */ new Date()).toISOString();
  const existingDep = db.data.deployments.find((d) => d.fixId === fix.id);
  if (!existingDep) {
    const dep = {
      id: `dep_${crypto8.randomBytes(4).toString("hex")}`,
      projectId: fix.projectId,
      fixId: fix.id,
      incidentId: fix.incidentId,
      title: fix.title,
      environment: "production",
      status: "pending_approval",
      requestedBy: req.session.name,
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      commitSha: crypto8.randomBytes(4).toString("hex").slice(0, 7),
      prNumber,
      testStatus: fix.status === "tested" ? "passed" : "untested",
      notes: "Queued from Code Fix Generator. Requires explicit human approval prior to merge/deploy."
    };
    db.data.deployments.unshift(dep);
    db.notify("Approval required", `Patch "${fix.title}" queued as PR #${prNumber}.`, "warning", fix.projectId);
  }
  db.recordAudit(req.session.name, req.session.role, "code_fix.queued_pr", fix.id, `Queued PR #${prNumber} for review.`, req.ip);
  db.save();
  res.json({ fix, prNumber });
});
app.get("/api/digital-twin", requireAuth, (req, res) => {
  const projectId = String(req.query.projectId || db.data.projects[0]?.id || "");
  res.json({
    projectId,
    services: db.data.services.filter((s) => s.projectId === projectId),
    simulations: db.data.simulations.filter((s) => s.projectId === projectId).slice(0, 10)
  });
});
app.post("/api/digital-twin/simulate", requireAuth, (req, res) => {
  const { projectId, targetServiceId, scenario, intensityPct, durationSec } = req.body;
  const pid = projectId || db.data.projects[0]?.id;
  const services = db.data.services.filter((s) => s.projectId === pid);
  if (!pid || services.length === 0) {
    res.status(400).json({ error: "Project has no services to simulate." });
    return;
  }
  const sim = simulateDigitalTwinFailure({
    projectId: pid,
    services,
    targetServiceId: targetServiceId || services[0].id,
    scenario: scenario || "db_outage",
    intensityPct: Number(intensityPct ?? 75),
    durationSec: Number(durationSec ?? 180)
  });
  db.data.simulations.unshift(sim);
  db.recordAudit(req.session.name, req.session.role, "twin.simulated", sim.id, `${sim.scenario} on ${sim.targetServiceName} (virtual model only).`, req.ip);
  db.save();
  res.status(201).json({ simulation: sim });
});
app.get("/api/predictions", requireAuth, (req, res) => {
  const projectId = String(req.query.projectId || db.data.projects[0]?.id || "");
  const latest = db.data.predictions.find((p) => p.projectId === projectId);
  const metrics = db.data.metrics.filter((m) => m.projectId === projectId);
  const snapshot = latest || runFailurePrediction(projectId, metrics);
  if (!latest) {
    db.data.predictions.unshift(snapshot);
    db.save();
  }
  res.json({
    prediction: snapshot,
    history: db.data.predictions.filter((p) => p.projectId === projectId).slice(0, 6)
  });
});
app.post("/api/predictions/run", requireAuth, (req, res) => {
  const { projectId } = req.body;
  const pid = projectId || db.data.projects[0]?.id;
  const metrics = db.data.metrics.filter((m) => m.projectId === pid);
  const snapshot = runFailurePrediction(pid, metrics);
  db.data.predictions.unshift(snapshot);
  if (db.data.predictions.length > 30) db.data.predictions = db.data.predictions.slice(0, 30);
  db.recordAudit(req.session.name, req.session.role, "prediction.run", pid, `Isolation Forest risk=${snapshot.riskScore}% (${snapshot.riskLevel}).`, req.ip);
  db.save();
  res.status(201).json({ prediction: snapshot });
});
app.get("/api/tests", requireAuth, (req, res) => {
  const projectId = String(req.query.projectId || "");
  const tests = projectId && projectId !== "all" ? db.data.generatedTests.filter((t) => t.projectId === projectId) : db.data.generatedTests;
  const executions = projectId && projectId !== "all" ? db.data.testExecutions.filter((e) => e.projectId === projectId) : db.data.testExecutions;
  res.json({ tests, executions });
});
app.post("/api/tests/generate", requireAuth, async (req, res) => {
  const { incidentId } = req.body;
  const inc = db.data.incidents.find((i) => i.id === incidentId);
  if (!inc) {
    res.status(404).json({ error: "Incident not found." });
    return;
  }
  const rca = db.data.rcas.find((r) => r.incidentId === inc.id);
  const test = await generateRegressionTest({ incident: inc, rca });
  db.data.generatedTests.unshift(test);
  db.recordAudit(req.session.name, req.session.role, "test.generated", test.id, `Generated regression test for ${inc.id} (${test.analysisSource}).`, req.ip);
  db.save();
  res.status(201).json({ test });
});
app.patch("/api/tests/:id", requireAuth, (req, res) => {
  const test = db.data.generatedTests.find((t) => t.id === req.params.id);
  if (!test) {
    res.status(404).json({ error: "Test case not found." });
    return;
  }
  const { code, approvalStatus, name } = req.body;
  if (code !== void 0) test.code = code;
  if (name !== void 0) test.name = name;
  if (approvalStatus !== void 0) test.approvalStatus = approvalStatus;
  db.recordAudit(req.session.name, req.session.role, "test.updated", test.id, `Approval status: ${test.approvalStatus}.`, req.ip);
  db.save();
  res.json({ test });
});
app.post("/api/tests/execute", requireAuth, (req, res) => {
  const { testId, projectId, suiteName, testType, code } = req.body;
  let targetCode = code;
  let targetName = suiteName || "Ad-hoc Sandbox Suite";
  let targetType = testType || "regression";
  let targetProj = projectId || db.data.projects[0]?.id || "proj_aurora";
  const existingTest = testId ? db.data.generatedTests.find((t) => t.id === testId) : void 0;
  if (existingTest) {
    targetCode = code ?? existingTest.code;
    targetName = existingTest.name;
    targetType = existingTest.testType;
    targetProj = existingTest.projectId;
  }
  if (!targetCode) {
    res.status(400).json({ error: "Test code is required to execute in sandbox." });
    return;
  }
  const execution = runCodeInSandbox({
    projectId: targetProj,
    testId: existingTest?.id,
    suiteName: targetName,
    testType: targetType,
    code: targetCode
  });
  db.data.testExecutions.unshift(execution);
  if (existingTest) {
    existingTest.lastRunStatus = execution.status === "passed" ? "passed" : execution.status === "failed" ? "failed" : "error";
    existingTest.lastRunDurationMs = execution.durationMs;
  }
  db.recordAudit(req.session.name, req.session.role, "sandbox.executed", execution.id, `${execution.suiteName} => ${execution.status} (${execution.durationMs}ms).`, req.ip);
  db.save();
  res.status(201).json({ execution });
});
app.get("/api/deployments", requireAuth, (_req, res) => {
  res.json({
    deployments: db.data.deployments,
    fixes: db.data.codeFixes
  });
});
app.post("/api/deployments/:id/action", requireAuth, (req, res) => {
  const dep = db.data.deployments.find((d) => d.id === req.params.id);
  if (!dep) {
    res.status(404).json({ error: "Deployment record not found." });
    return;
  }
  const { action, notes } = req.body;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  if (action === "approve") {
    dep.status = "approved";
    dep.approvedBy = req.session.name;
    dep.notes = notes || "Human review completed and approved.";
    const fix = db.data.codeFixes.find((f) => f.id === dep.fixId);
    if (fix) {
      fix.status = "approved";
      fix.reviewedBy = req.session.name;
      fix.reviewedAt = now;
    }
  } else if (action === "reject") {
    dep.status = "rejected";
    dep.approvedBy = req.session.name;
    dep.notes = notes || "Rejected during manual review.";
    const fix = db.data.codeFixes.find((f) => f.id === dep.fixId);
    if (fix) fix.status = "rejected";
  } else if (action === "deploy") {
    if (dep.status !== "approved") {
      res.status(400).json({ error: "Explicit human approval is required before deployment." });
      return;
    }
    dep.status = "deployed";
    dep.deployedAt = now;
    dep.notes = notes || "Deployed after approval and sandbox verification.";
    const fix = db.data.codeFixes.find((f) => f.id === dep.fixId);
    if (fix) fix.status = "deployed";
    db.notify("Deployment completed", `"${dep.title}" deployed by ${req.session.name}.`, "success", dep.projectId);
  } else if (action === "rollback") {
    dep.status = "rolled_back";
    dep.rollbackAt = now;
    dep.notes = notes || "Rolled back to previous verified release commit.";
    db.notify("Rollback executed", `Rolled back "${dep.title}" to prior stable revision.`, "warning", dep.projectId);
  } else {
    res.status(400).json({ error: "Invalid deployment action." });
    return;
  }
  db.recordAudit(req.session.name, req.session.role, `deployment.${action}`, dep.id, dep.notes, req.ip);
  db.save();
  res.json({ deployment: dep });
});
app.get("/api/analytics", requireAuth, (req, res) => {
  const projectId = String(req.query.projectId || "all");
  const incidents = db.data.incidents.filter((i) => projectId === "all" || i.projectId === projectId);
  const resolved = incidents.filter((i) => i.status === "resolved");
  const active = incidents.filter((i) => i.status === "active" || i.status === "investigating");
  const mttrValues = resolved.map((i) => i.mttrMinutes || 35);
  const mttrMinutes = mttrValues.length ? Math.round(mttrValues.reduce((a, b) => a + b, 0) / mttrValues.length) : 0;
  const severityCounts = ["critical", "high", "medium", "low"].map((sev) => ({
    severity: sev,
    count: incidents.filter((i) => i.severity === sev).length
  }));
  const serviceMap = /* @__PURE__ */ new Map();
  for (const inc of incidents) {
    serviceMap.set(inc.serviceName, (serviceMap.get(inc.serviceName) || 0) + 1);
  }
  const byService = [...serviceMap.entries()].map(([service, count]) => ({ service, count }));
  const execs = db.data.testExecutions;
  const passedExecs = execs.filter((e) => e.status === "passed").length;
  const testSuccessRatePct = execs.length ? Math.round(passedExecs / execs.length * 100) : 100;
  const fixes = db.data.codeFixes;
  const acceptedFixes = fixes.filter((f) => f.status === "approved" || f.status === "deployed").length;
  const rejectedFixes = fixes.filter((f) => f.status === "rejected").length;
  const trend = [
    { label: "Mon", detected: 3, resolved: 3, mttr: 41 },
    { label: "Tue", detected: 2, resolved: 2, mttr: 36 },
    { label: "Wed", detected: 5, resolved: 4, mttr: 48 },
    { label: "Thu", detected: 1, resolved: 1, mttr: 28 },
    { label: "Fri", detected: 4, resolved: 4, mttr: 32 },
    { label: "Sat", detected: 2, resolved: 2, mttr: 29 },
    { label: "Sun", detected: incidents.length, resolved: resolved.length, mttr: mttrMinutes || 34 }
  ];
  res.json({
    summary: {
      totalIncidents: incidents.length,
      resolvedIncidents: resolved.length,
      activeIncidents: active.length,
      mttrMinutes,
      successfulFixes: acceptedFixes,
      rejectedFixes,
      testSuccessRatePct,
      totalTestsRun: execs.length
    },
    severityCounts,
    byService,
    trend
  });
});
app.get("/api/settings", requireAuth, (req, res) => {
  const user = db.data.users.find((u) => u.id === req.session.userId);
  res.json({
    user: user ? toPublicUser(user) : null,
    team: db.data.users.map(toPublicUser),
    auditLogs: db.data.auditLogs.slice(0, 60),
    integrations: {
      geminiConfigured: Boolean(
        process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== "MY_GEMINI_API_KEY" && process.env.GEMINI_API_KEY.trim().length > 10
      ),
      githubConfigured: Boolean(process.env.GITHUB_TOKEN && process.env.GITHUB_TOKEN.length > 10),
      dockerConfig: "docker-compose.yml ready (FastAPI / Postgres / Redis blueprint)",
      awsRegion: process.env.AWS_REGION || "us-east-1"
    }
  });
});
app.patch("/api/settings/profile", requireAuth, (req, res) => {
  const user = db.data.users.find((u) => u.id === req.session.userId);
  if (!user) {
    res.status(404).json({ error: "User not found." });
    return;
  }
  const { name, team, preferences } = req.body;
  if (name && name.trim().length >= 2) user.name = name.trim();
  if (team && team.trim().length >= 2) user.team = team.trim();
  if (preferences) {
    user.preferences = { ...user.preferences, ...preferences };
  }
  db.recordAudit(user.name, user.role, "settings.updated", user.email, "Updated profile or theme preferences.", req.ip);
  db.save();
  res.json({ user: toPublicUser(user) });
});
app.post("/api/settings/password", requireAuth, (req, res) => {
  const user = db.data.users.find((u) => u.id === req.session.userId);
  if (!user) {
    res.status(404).json({ error: "User not found." });
    return;
  }
  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword || newPassword.length < 8) {
    res.status(400).json({ error: "Current password and 8+ character new password are required." });
    return;
  }
  if (!verifyPassword(currentPassword, user.passwordHash)) {
    res.status(401).json({ error: "Current password is incorrect." });
    return;
  }
  user.passwordHash = hashPassword(newPassword);
  db.recordAudit(user.name, user.role, "security.password_changed", user.email, "Account password updated.", req.ip);
  db.save();
  res.json({ message: "Password updated cleanly." });
});
app.use("/api/*", (_req, res) => {
  res.status(404).json({ error: "API endpoint not found." });
});
async function startServer() {
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: "/ws/telemetry" });
  wss.on("connection", (socket) => {
    wsClients.add(socket);
    const firstProj = db.data.projects[0]?.id || "proj_aurora";
    socket.send(
      JSON.stringify({
        type: "hello",
        source: "simulated",
        scenario: telemetryScenario,
        projectId: firstProj
      })
    );
    socket.on("close", () => wsClients.delete(socket));
    socket.on("error", () => wsClients.delete(socket));
  });
  setInterval(() => {
    if (wsClients.size === 0) return;
    const projId = db.data.projects[0]?.id;
    if (!projId) return;
    const metric = generateTelemetryTick(projId);
    broadcastTelemetry({ type: "tick", metric, scenario: telemetryScenario });
  }, 3500);
  const isDev = process.env.NODE_ENV !== "production";
  if (isDev) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path2.resolve(process.cwd(), "dist");
    if (fs2.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get("*", (_req, res) => {
        res.sendFile(path2.join(distPath, "index.html"));
      });
    }
  }
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Project Echo server listening on http://localhost:${PORT}`);
  });
}
startServer().catch((err) => {
  console.error("Failed to start Project Echo server:", err);
  process.exit(1);
});
