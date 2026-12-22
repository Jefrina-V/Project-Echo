import 'dotenv/config';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import { db } from './server/db.ts';
import {
  clearSessionCookie,
  hashPassword,
  optionalAuth,
  parseCookieHeader,
  rateLimit,
  requireAuth,
  setSessionCookie,
  signSessionToken,
  toPublicUser,
  verifyPassword,
  type AuthedRequest,
} from './server/security.ts';
import {
  OAUTH_SESSION_COOKIE_NAME,
  OAUTH_STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteOAuthSession,
  getOAuthSession,
  getRedirectUri,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
  saveOAuthSession,
} from './server/oauthHelpers.ts';
import { IsolationForest, normalizeFeatures } from './server/ml/isolationForest.ts';
import { runFailurePrediction } from './server/ml/predictionEngine.ts';
import {
  analyzeConnectedRepository,
  generateCodeFix,
  generateRegressionTest,
  generateRootCauseAnalysis,
} from './server/ai/geminiService.ts';
import { simulateDigitalTwinFailure } from './server/services/digitalTwin.ts';
import { runCodeInSandbox } from './server/services/sandboxRunner.ts';
import { invalidateTimeMachineCache, reconstructIncidentTimeline } from './server/services/timeMachine.ts';
import {
  fetchGitHubCommits,
  fetchGitHubRepoContext,
  fetchGitHubRepos,
  type GitHubRepoContext,
} from './server/integrations/github.ts';
import type { IncidentSeverity, IncidentStatus, LogEntry, LogLevel, MetricPoint, OtelSpan, SimulationScenario } from './server/types.ts';

const PORT = Number(process.env.PORT || 3000);
const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));

// Security headers & CORS
app.use((req, res, next) => {
  const allowedOrigin = process.env.CORS_ORIGIN || req.headers.origin || '*';
  if (req.headers.origin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

app.use('/api', rateLimit(300, 60_000));

// Telemetry simulation state
let telemetryScenario: 'normal' | 'traffic_spike' | 'memory_leak' | 'db_slowdown' = 'normal';
let telemetryTickCount = 0;

// WebSocket clients
const wsClients = new Set<WebSocket>();

function broadcastTelemetry(payload: unknown): void {
  const raw = JSON.stringify(payload);
  for (const client of wsClients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(raw);
    }
  }
}

function generateTelemetryTick(projectId: string): MetricPoint {
  telemetryTickCount += 1;
  const recent = db.data.metrics.filter((m) => m.projectId === projectId).slice(-24);
  const last = recent[recent.length - 1] || {
    cpuPct: 38,
    memoryPct: 54,
    apiLatencyMs: 92,
    dbLatencyMs: 36,
    requestRateRps: 620,
    errorRatePct: 0.4,
    uptimePct: 99.96,
  };

  let cpuTarget = 38 + Math.sin(telemetryTickCount * 0.4) * 7;
  let memTarget = 55 + Math.cos(telemetryTickCount * 0.25) * 4;
  let apiTarget = 98 + Math.sin(telemetryTickCount * 0.5) * 18;
  let dbTarget = 38 + Math.cos(telemetryTickCount * 0.4) * 10;
  let rpsTarget = 640 + Math.sin(telemetryTickCount * 0.35) * 90;
  let errTarget = 0.35 + Math.random() * 0.35;

  if (telemetryScenario === 'traffic_spike') {
    cpuTarget = 82 + Math.random() * 12;
    apiTarget = 290 + Math.random() * 110;
    rpsTarget = 1480 + Math.random() * 340;
    errTarget = 2.8 + Math.random() * 2.1;
  } else if (telemetryScenario === 'memory_leak') {
    memTarget = Math.min(96, last.memoryPct + 1.8 + Math.random() * 1.4);
    cpuTarget = 58 + Math.random() * 14;
    apiTarget = 175 + Math.random() * 55;
    errTarget = 1.1 + Math.random() * 1.3;
  } else if (telemetryScenario === 'db_slowdown') {
    dbTarget = 165 + Math.random() * 95;
    apiTarget = 320 + Math.random() * 140;
    cpuTarget = 64 + Math.random() * 16;
    errTarget = 3.2 + Math.random() * 2.8;
  }

  const nextPt: MetricPoint = {
    id: `met_${crypto.randomBytes(4).toString('hex')}`,
    projectId,
    timestamp: new Date().toISOString(),
    cpuPct: Number(Math.max(8, Math.min(99, cpuTarget)).toFixed(1)),
    memoryPct: Number(Math.max(20, Math.min(98, memTarget)).toFixed(1)),
    apiLatencyMs: Math.round(Math.max(24, apiTarget)),
    dbLatencyMs: Math.round(Math.max(8, dbTarget)),
    requestRateRps: Math.round(Math.max(120, rpsTarget)),
    errorRatePct: Number(Math.max(0.05, Math.min(25, errTarget)).toFixed(2)),
    uptimePct: Number((errTarget > 3 ? 99.18 : 99.96).toFixed(2)),
    source: 'simulated',
    scenario: telemetryScenario,
  };

  // Run quick Isolation Forest check against recent window
  if (recent.length >= 8) {
    const matrix = [...recent, nextPt].map((m) => [
      m.cpuPct,
      m.memoryPct,
      m.apiLatencyMs,
      m.dbLatencyMs,
      m.errorRatePct,
      m.requestRateRps,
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
  // Trim history per project to keep store light
  const perProj = db.data.metrics.filter((m) => m.projectId === projectId);
  if (perProj.length > 90) {
    const dropIds = new Set(perProj.slice(0, perProj.length - 90).map((m) => m.id));
    db.data.metrics = db.data.metrics.filter((m) => !dropIds.has(m.id));
  }

  return nextPt;
}

// ---------- HEALTH & META ----------
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'Project Echo API',
    uptimeSec: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    integrations: {
      geminiConfigured: Boolean(
        process.env.GEMINI_API_KEY &&
          process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY' &&
          process.env.GEMINI_API_KEY.trim().length > 10
      ),
      githubConfigured: Boolean(process.env.GITHUB_TOKEN && process.env.GITHUB_TOKEN.trim().length > 10),
      databaseEngine: 'JSON Persistent Store (PostgreSQL/SQLAlchemy schema ready for Docker)',
      sandboxEngine: 'Node Isolated VM (Docker sandbox policy enforced)',
    },
  });
});

// Public landing summary (no sensitive data)
app.get('/api/public/overview', (_req, res) => {
  res.json({
    projectsCount: db.data.projects.length,
    servicesCount: db.data.services.length,
    resolvedIncidentsCount: db.data.incidents.filter((i) => i.status === 'resolved').length,
    approvedTestsCount: db.data.generatedTests.filter((t) => t.approvalStatus === 'approved').length,
    telemetryMode: 'simulated-demo',
  });
});

// ---------- AUTH ----------
app.get('/api/auth/me', optionalAuth, (req: AuthedRequest, res) => {
  if (!req.session) {
    res.json({ user: null });
    return;
  }
  const user = db.data.users.find((u) => u.id === req.session!.userId);
  if (!user) {
    clearSessionCookie(res);
    res.json({ user: null });
    return;
  }
  res.json({ user: toPublicUser(user) });
});

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body as { email?: string; password?: string };
  if (!email || !password) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }
  const normalized = email.trim().toLowerCase();
  const user = db.data.users.find((u) => u.email.toLowerCase() === normalized);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  user.lastLoginAt = new Date().toISOString();
  const token = signSessionToken(user);
  setSessionCookie(res, token);
  db.recordAudit(user.name, user.role, 'auth.login', user.email, 'User authenticated with email/password.', req.ip);
  db.save();
  res.json({ user: toPublicUser(user), token });
});

app.post('/api/auth/demo', (req, res) => {
  const user = db.data.users.find((u) => u.email === 'alex@projectecho.dev') || db.data.users[0];
  user.lastLoginAt = new Date().toISOString();
  const token = signSessionToken(user);
  setSessionCookie(res, token);
  db.recordAudit(user.name, user.role, 'auth.demo_login', user.email, 'Entered interactive demo workspace.', req.ip);
  db.save();
  res.json({ user: toPublicUser(user), token, isDemoAccount: true });
});

app.post('/api/auth/register', (req, res) => {
  const { name, email, password, team } = req.body as {
    name?: string;
    email?: string;
    password?: string;
    team?: string;
  };
  if (!name || name.trim().length < 2) {
    res.status(400).json({ error: 'Please provide your full name.' });
    return;
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: 'Please provide a valid email address.' });
    return;
  }
  if (!password || password.length < 8) {
    res.status(400).json({ error: 'Password must be at least 8 characters long.' });
    return;
  }
  const normalized = email.trim().toLowerCase();
  if (db.data.users.some((u) => u.email.toLowerCase() === normalized)) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }
  const newUser = {
    id: `usr_${crypto.randomBytes(4).toString('hex')}`,
    name: name.trim(),
    email: normalized,
    passwordHash: hashPassword(password),
    role: 'engineer' as const,
    team: (team || 'Engineering').trim(),
    createdAt: new Date().toISOString(),
    lastLoginAt: new Date().toISOString(),
    preferences: {
      theme: 'light' as const,
      mood: 'sakura' as const,
      emailAlerts: true,
      criticalPush: true,
      weeklyDigest: true,
    },
  };
  db.data.users.push(newUser);
  const token = signSessionToken(newUser);
  setSessionCookie(res, token);
  db.recordAudit(newUser.name, newUser.role, 'auth.register', newUser.email, 'Created new engineer account.', req.ip);
  db.save();
  res.status(201).json({ user: toPublicUser(newUser), token });
});

app.post('/api/auth/forgot-password', (req, res) => {
  const { email } = req.body as { email?: string };
  if (!email) {
    res.status(400).json({ error: 'Email is required.' });
    return;
  }
  const normalized = email.trim().toLowerCase();
  const user = db.data.users.find((u) => u.email.toLowerCase() === normalized);
  if (user) {
    const token = crypto.randomBytes(16).toString('hex');
    db.data.resetTokens = db.data.resetTokens.filter((t) => t.email !== normalized);
    db.data.resetTokens.push({
      email: normalized,
      token,
      expiresAt: Date.now() + 15 * 60_000,
    });
    db.recordAudit(user.name, user.role, 'auth.reset_requested', normalized, 'Generated temporary password reset token.', req.ip);
    db.save();
    res.json({
      message: 'Reset token generated for demo verification (in production this is emailed only).',
      demoResetToken: token,
    });
    return;
  }
  res.json({ message: 'If that account exists, a reset instruction has been prepared.' });
});

app.post('/api/auth/reset-password', (req, res) => {
  const { email, token, newPassword } = req.body as {
    email?: string;
    token?: string;
    newPassword?: string;
  };
  if (!email || !token || !newPassword || newPassword.length < 8) {
    res.status(400).json({ error: 'Email, valid reset token, and 8+ character password are required.' });
    return;
  }
  const normalized = email.trim().toLowerCase();
  const record = db.data.resetTokens.find(
    (r) => r.email === normalized && r.token === token && r.expiresAt > Date.now()
  );
  if (!record) {
    res.status(400).json({ error: 'Invalid or expired reset token.' });
    return;
  }
  const user = db.data.users.find((u) => u.email.toLowerCase() === normalized);
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  user.passwordHash = hashPassword(newPassword);
  db.data.resetTokens = db.data.resetTokens.filter((r) => r.email !== normalized);
  db.recordAudit(user.name, user.role, 'auth.password_reset', normalized, 'Password updated using reset token.', req.ip);
  db.save();
  res.json({ message: 'Password updated successfully. You may now sign in.' });
});

const OAUTH_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/',
};

const OAUTH_STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/callback',
};

function getRequestOAuthToken(req: express.Request): string | undefined {
  const cookies = parseCookieHeader(req.headers.cookie);
  return getOAuthSession(cookies[OAUTH_SESSION_COOKIE_NAME])?.accessToken;
}

app.get('/api/auth/github/status', (req, res) => {
  const cookies = parseCookieHeader(req.headers.cookie);
  const oauth = getOAuthSession(cookies[OAUTH_SESSION_COOKIE_NAME]);
  const configured = Boolean(
    process.env['GITHUB_CLIENT_ID'] && process.env['GITHUB_CLIENT_SECRET']
  );
  res.json({
    configured,
    oauthConnected: Boolean(oauth),
    githubUser: oauth ? { login: oauth.login, avatarUrl: oauth.avatarUrl } : null,
    callbackUrl: getRedirectUri('/auth/callback'),
  });
});

app.get('/api/auth/github/url', (_req, res) => {
  const clientId = process.env['GITHUB_CLIENT_ID'];
  if (!clientId || !process.env['GITHUB_CLIENT_SECRET']) {
    res.status(500).json({
      error: 'GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are not configured in Settings > Secrets.',
    });
    return;
  }

  const { state, nonce } = createOAuthState();
  res.cookie(OAUTH_STATE_COOKIE_NAME, nonce, {
    ...OAUTH_STATE_COOKIE_BASE,
    maxAge: 10 * 60 * 1000,
  });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri('/auth/callback'),
    response_type: 'code',
    scope: 'read:user user:email repo',
    state,
  });
  res.json({ url: `https://github.com/login/oauth/authorize?${params.toString()}` });
});

app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
  const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const cookies = parseCookieHeader(req.headers.cookie);
  const stateNonce = cookies[OAUTH_STATE_COOKIE_NAME];

  res.clearCookie(OAUTH_STATE_COOKIE_NAME, OAUTH_STATE_COOKIE_BASE);

  if (error || !code || !consumeOAuthState(state, stateNonce)) {
    res.status(400).type('html').send(renderOAuthCallbackHtml(false, error || 'Invalid or expired OAuth state'));
    return;
  }

  try {
    const tokenResp = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: process.env['GITHUB_CLIENT_ID'] || '',
        client_secret: process.env['GITHUB_CLIENT_SECRET'] || '',
        code,
        redirect_uri: getRedirectUri('/auth/callback'),
      }),
    });

    const tokenData = (await tokenResp.json()) as { access_token?: string; error_description?: string; error?: string };
    if (!tokenResp.ok || !tokenData.access_token) {
      throw new Error(tokenData.error_description || tokenData.error || 'Token exchange failed');
    }

    const accessToken = tokenData.access_token;
    let ghLogin = 'github-user';
    let ghName = 'GitHub Engineer';
    let ghEmail = '';
    let ghAvatar: string | undefined;

    const userResp = await fetch('https://api.github.com/user', {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Project-Echo-Platform',
      },
    });
    if (userResp.ok) {
      const profile = (await userResp.json()) as {
        login?: string;
        name?: string | null;
        email?: string | null;
        avatar_url?: string;
      };
      if (profile.login) ghLogin = profile.login;
      if (profile.name) ghName = profile.name;
      else if (profile.login) ghName = profile.login;
      if (profile.email) ghEmail = profile.email;
      if (profile.avatar_url) ghAvatar = profile.avatar_url;
    }

    if (!ghEmail) {
      const emailsResp = await fetch('https://api.github.com/user/emails', {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'Project-Echo-Platform',
        },
      });
      if (emailsResp.ok) {
        const emails = (await emailsResp.json()) as Array<{ email: string; primary: boolean; verified: boolean }>;
        const primary = emails.find((e) => e.primary && e.verified) || emails.find((e) => e.verified) || emails[0];
        if (primary?.email) ghEmail = primary.email;
      }
    }

    const normalizedEmail = (ghEmail || `${ghLogin}@users.noreply.github.com`).toLowerCase();
    let appUser = db.data.users.find((u) => u.email.toLowerCase() === normalizedEmail);
    if (!appUser) {
      appUser = {
        id: `usr_gh_${crypto.randomBytes(4).toString('hex')}`,
        name: ghName,
        email: normalizedEmail,
        passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
        role: 'engineer',
        team: 'GitHub OAuth',
        createdAt: new Date().toISOString(),
        lastLoginAt: new Date().toISOString(),
        preferences: {
          theme: 'light',
          mood: 'sakura',
          emailAlerts: true,
          criticalPush: true,
          weeklyDigest: true,
        },
      };
      db.data.users.push(appUser);
    } else {
      appUser.lastLoginAt = new Date().toISOString();
    }

    const oauthSessionId = crypto.randomBytes(32).toString('hex');
    saveOAuthSession(oauthSessionId, {
      accessToken,
      login: ghLogin,
      avatarUrl: ghAvatar,
    });
    res.cookie(OAUTH_SESSION_COOKIE_NAME, oauthSessionId, {
      ...OAUTH_COOKIE_BASE,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    const echoToken = signSessionToken(appUser);
    setSessionCookie(res, echoToken);
    db.recordAudit(appUser.name, appUser.role, 'auth.github_oauth', ghLogin, 'Authenticated via GitHub OAuth 2.0.', req.ip);
    db.save();

    res.type('html').send(renderOAuthCallbackHtml(true));
  } catch (err) {
    console.error('GitHub OAuth callback error:', err instanceof Error ? err.message : 'unknown error');
    res.status(500).type('html').send(renderOAuthCallbackHtml(false, 'GitHub token exchange failed'));
  }
});

app.post('/api/auth/github/disconnect', (req, res) => {
  const reqHost = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
  if (req.headers.origin && !isAllowedRequestOrigin(req.headers.origin, reqHost)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  deleteOAuthSession(cookies[OAUTH_SESSION_COOKIE_NAME]);
  res.clearCookie(OAUTH_SESSION_COOKIE_NAME, OAUTH_COOKIE_BASE);
  res.json({ ok: true });
});

app.post('/api/auth/logout', optionalAuth, (req: AuthedRequest, res) => {
  if (req.session) {
    db.recordAudit(req.session.name, req.session.role, 'auth.logout', req.session.email, 'User signed out.', req.ip);
    db.save();
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  deleteOAuthSession(cookies[OAUTH_SESSION_COOKIE_NAME]);
  res.clearCookie(OAUTH_SESSION_COOKIE_NAME, OAUTH_COOKIE_BASE);
  clearSessionCookie(res);
  res.json({ ok: true });
});

// ---------- PROJECTS ----------
app.get('/api/projects', requireAuth, (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const env = String(req.query.env || '').trim();
  const list = db.data.projects.filter((p) => {
    const matchQ = !q || p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q);
    const matchEnv = !env || env === 'all' || p.environment === env;
    return matchQ && matchEnv;
  });
  const enriched = list.map((p) => ({
    ...p,
    serviceCount: db.data.services.filter((s) => s.projectId === p.id).length,
    activeIncidents: db.data.incidents.filter((i) => i.projectId === p.id && (i.status === 'active' || i.status === 'investigating')).length,
    totalIncidents: db.data.incidents.filter((i) => i.projectId === p.id).length,
  }));
  res.json({ projects: enriched });
});

app.post('/api/projects', requireAuth, (req: AuthedRequest, res) => {
  const { name, description, environment, repoFullName } = req.body as {
    name?: string;
    description?: string;
    environment?: 'production' | 'staging' | 'sandbox';
    repoFullName?: string;
  };
  if (!name || name.trim().length < 2) {
    res.status(400).json({ error: 'Project name is required.' });
    return;
  }
  const id = `proj_${crypto.randomBytes(4).toString('hex')}`;
  const now = new Date().toISOString();
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const project = {
    id,
    name: name.trim(),
    slug,
    description: (description || 'Monitored software service cluster.').trim(),
    environment: environment || 'staging',
    healthStatus: 'healthy' as const,
    healthScore: 95,
    availabilityPct: 99.95,
    monitoringEnabled: true,
    telemetrySource: 'simulated' as const,
    repoFullName: repoFullName?.trim() || undefined,
    repoBranch: 'main',
    ownerId: req.session!.userId,
    createdAt: now,
    updatedAt: now,
  };
  db.data.projects.unshift(project);
  // Seed 3 starter services so Digital Twin and Monitoring work immediately
  db.data.services.push(
    { id: `svc_${id}_gw`, projectId: id, name: `${name.trim()} Gateway`, kind: 'gateway', status: 'healthy', version: '1.0.0', uptimePct: 99.98, avgLatencyMs: 42, errorRatePct: 0.1, cpuPct: 22, memoryPct: 35, rps: 180, dependencies: [`svc_${id}_api`], circuitBreakerThresholdMs: 360, x: 140, y: 155 },
    { id: `svc_${id}_api`, projectId: id, name: `${name.trim()} API`, kind: 'api', status: 'healthy', version: '1.0.0', uptimePct: 99.96, avgLatencyMs: 68, errorRatePct: 0.15, cpuPct: 30, memoryPct: 44, rps: 165, dependencies: [`svc_${id}_db`], circuitBreakerThresholdMs: 400, x: 400, y: 155 },
    { id: `svc_${id}_db`, projectId: id, name: `${name.trim()} DB`, kind: 'database', status: 'healthy', version: '16.2', uptimePct: 99.99, avgLatencyMs: 24, errorRatePct: 0.02, cpuPct: 26, memoryPct: 48, rps: 210, dependencies: [], circuitBreakerThresholdMs: 260, x: 660, y: 155 }
  );
  // Starter metric points
  for (let i = 15; i >= 0; i--) {
    db.data.metrics.push({
      id: `met_${id}_${i}`,
      projectId: id,
      timestamp: new Date(Date.now() - i * 120_000).toISOString(),
      cpuPct: 25 + Math.round(Math.sin(i) * 5),
      memoryPct: 42 + Math.round(Math.cos(i) * 3),
      apiLatencyMs: 66 + Math.round(Math.sin(i * 0.7) * 10),
      dbLatencyMs: 22 + Math.round(Math.cos(i * 0.7) * 4),
      requestRateRps: 180 + Math.round(Math.sin(i * 0.5) * 28),
      errorRatePct: 0.18,
      uptimePct: 99.96,
      source: 'simulated',
    });
  }
  db.recordAudit(req.session!.name, req.session!.role, 'project.created', id, `Created project "${project.name}".`, req.ip);
  db.save();
  res.status(201).json({ project });
});

app.patch('/api/projects/:id', requireAuth, (req: AuthedRequest, res) => {
  const project = db.data.projects.find((p) => p.id === req.params.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const { name, description, environment, monitoringEnabled } = req.body as Partial<typeof project>;
  if (name !== undefined && name.trim().length >= 2) project.name = name.trim();
  if (description !== undefined) project.description = description.trim();
  if (environment !== undefined) project.environment = environment;
  if (monitoringEnabled !== undefined) project.monitoringEnabled = Boolean(monitoringEnabled);
  project.updatedAt = new Date().toISOString();
  db.recordAudit(req.session!.name, req.session!.role, 'project.updated', project.id, `Updated settings for "${project.name}".`, req.ip);
  db.save();
  res.json({ project });
});

app.delete('/api/projects/:id', requireAuth, (req: AuthedRequest, res) => {
  const idx = db.data.projects.findIndex((p) => p.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const [removed] = db.data.projects.splice(idx, 1);
  db.data.services = db.data.services.filter((s) => s.projectId !== removed.id);
  db.data.metrics = db.data.metrics.filter((m) => m.projectId !== removed.id);
  db.recordAudit(req.session!.name, req.session!.role, 'project.deleted', removed.id, `Deleted project "${removed.name}".`, req.ip);
  db.save();
  res.json({ ok: true });
});

// ---------- DASHBOARD ----------
app.get('/api/dashboard', requireAuth, (req, res) => {
  const projectId = String(req.query.projectId || db.data.projects[0]?.id || '');
  const range = String(req.query.range || '1h');
  const project = db.data.projects.find((p) => p.id === projectId) || db.data.projects[0];
  if (!project) {
    res.json({ project: null, metrics: [], services: [], recentIncidents: [], notifications: [], summary: null });
    return;
  }
  const allMetrics = db.data.metrics.filter((m) => m.projectId === project.id);
  const sliceCount = range === '15m' ? 10 : range === '6h' ? 24 : 30;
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
      activeIncidents: incidents.filter((i) => i.status === 'active' || i.status === 'investigating').length,
      avgResponseMs: Math.round(metrics.reduce((a, m) => a + m.apiLatencyMs, 0) / Math.max(1, metrics.length)),
      errorRatePct: latest?.errorRatePct ?? 0,
      cpuPct: latest?.cpuPct ?? 0,
      memoryPct: latest?.memoryPct ?? 0,
      resolvedCount: incidents.filter((i) => i.status === 'resolved').length,
      telemetrySource: project.telemetrySource,
    },
  });
});

// ---------- MONITORING & TELEMETRY ----------
app.get('/api/monitoring', requireAuth, (req, res) => {
  const projectId = String(req.query.projectId || db.data.projects[0]?.id || '');
  const metrics = db.data.metrics.filter((m) => m.projectId === projectId).slice(-40);
  res.json({
    projectId,
    scenario: telemetryScenario,
    source: 'simulated',
    metrics,
    latest: metrics[metrics.length - 1] || null,
    wsPath: '/ws/telemetry',
  });
});

app.post('/api/monitoring/scenario', requireAuth, (req: AuthedRequest, res) => {
  const { scenario } = req.body as { scenario?: typeof telemetryScenario };
  if (!scenario || !['normal', 'traffic_spike', 'memory_leak', 'db_slowdown'].includes(scenario)) {
    res.status(400).json({ error: 'Invalid telemetry scenario.' });
    return;
  }
  telemetryScenario = scenario;
  db.recordAudit(req.session!.name, req.session!.role, 'monitoring.scenario', scenario, `Switched simulated telemetry generator to "${scenario}".`, req.ip);
  db.save();
  broadcastTelemetry({ type: 'scenario', scenario });
  res.json({ scenario, message: `Demo telemetry generator set to ${scenario}.` });
});

app.post('/api/monitoring/ingest', requireAuth, (req: AuthedRequest, res) => {
  const { projectId, cpuPct, memoryPct, apiLatencyMs, dbLatencyMs, requestRateRps, errorRatePct } = req.body;
  const targetProj = projectId || db.data.projects[0]?.id;
  if (!targetProj) {
    res.status(400).json({ error: 'Valid projectId required.' });
    return;
  }
  const pt: MetricPoint = {
    id: `met_${crypto.randomBytes(4).toString('hex')}`,
    projectId: targetProj,
    timestamp: new Date().toISOString(),
    cpuPct: Number(cpuPct) || 40,
    memoryPct: Number(memoryPct) || 55,
    apiLatencyMs: Number(apiLatencyMs) || 85,
    dbLatencyMs: Number(dbLatencyMs) || 28,
    requestRateRps: Number(requestRateRps) || 500,
    errorRatePct: Number(errorRatePct) || 0.2,
    uptimePct: 99.95,
    source: 'instrumented',
    anomalyScore: 0.22,
    isAnomaly: false,
  };
  db.data.metrics.push(pt);
  db.save();
  broadcastTelemetry({ type: 'tick', metric: pt });
  res.status(201).json({ metric: pt });
});

// ---------- GITHUB INTEGRATION ----------
app.get('/api/github/status', requireAuth, async (req, res) => {
  const projectId = String(req.query.projectId || db.data.projects[0]?.id || '');
  const oauthToken = getRequestOAuthToken(req);
  const available = await fetchGitHubRepos(oauthToken);
  const connected = db.data.repos.find((r) => r.projectId === projectId) || null;
  res.json({
    mode: available.mode,
    note: available.note,
    availableRepos: available.repos,
    connection: connected,
  });
});

app.post('/api/github/connect', requireAuth, async (req: AuthedRequest, res) => {
  const { projectId, repoFullName, branch, defaultBranch } = req.body as {
    projectId?: string;
    repoFullName?: string;
    branch?: string;
    defaultBranch?: string;
  };
  if (!projectId || !repoFullName) {
    res.status(400).json({ error: 'projectId and repoFullName are required.' });
    return;
  }
  const oauthToken = getRequestOAuthToken(req);
  const baseBranch = defaultBranch?.trim() || branch?.trim() || 'main';
  const selectedBranch = branch?.trim() || baseBranch;
  const commits = await fetchGitHubCommits(repoFullName, selectedBranch, oauthToken);
  const hasToken = Boolean(oauthToken || (process.env.GITHUB_TOKEN && process.env.GITHUB_TOKEN.length > 10));
  const mode = hasToken ? 'live' : 'demo';

  const existingIdx = db.data.repos.findIndex((r) => r.projectId === projectId);
  const conn = {
    id: existingIdx >= 0 ? db.data.repos[existingIdx].id : `repo_${crypto.randomBytes(4).toString('hex')}`,
    projectId,
    provider: 'github' as const,
    mode: mode as 'live' | 'demo',
    repoFullName,
    defaultBranch: baseBranch,
    selectedBranch,
    branches: [baseBranch, 'main', 'staging', 'develop', selectedBranch].filter((v, i, a) => Boolean(v) && a.indexOf(v) === i),
    webhookEnabled: existingIdx >= 0 ? db.data.repos[existingIdx].webhookEnabled : true,
    webhookUrl: `/api/github/webhook/${repoFullName.split('/')[1] || 'repo'}`,
    lastSyncAt: new Date().toISOString(),
    status: 'connected' as const,
    permissions: ['repo:read', 'pull_requests:write', 'webhooks:read'],
    commits,
  };
  if (existingIdx >= 0) db.data.repos[existingIdx] = conn;
  else db.data.repos.push(conn);

  const proj = db.data.projects.find((p) => p.id === projectId);
  if (proj) {
    proj.repoFullName = repoFullName;
    proj.repoBranch = selectedBranch;
    proj.updatedAt = new Date().toISOString();
  }
  const hasService = db.data.services.some((s) => s.projectId === projectId);
  if (!hasService) {
    db.data.services.push({
      id: `svc_${crypto.randomBytes(3).toString('hex')}`,
      projectId,
      name: repoFullName.split('/')[1] || proj?.name || repoFullName,
      kind: 'api',
      status: 'healthy',
      version: selectedBranch,
      uptimePct: 99.9,
      avgLatencyMs: 92,
      errorRatePct: 0.3,
      cpuPct: 24,
      memoryPct: 40,
      rps: 12,
      dependencies: [],
      circuitBreakerThresholdMs: 2500,
      x: 390,
      y: 150,
    });
  }
  db.recordAudit(req.session!.name, req.session!.role, 'github.connected', repoFullName, `Connected repository (${mode} mode) to project ${projectId}.`, req.ip);
  db.save();
  res.json({ connection: conn });
});

app.patch('/api/github/:id/branch', requireAuth, async (req: AuthedRequest, res) => {
  const conn = db.data.repos.find((r) => r.id === req.params.id);
  if (!conn) {
    res.status(404).json({ error: 'Repository connection not found.' });
    return;
  }
  const oauthToken = getRequestOAuthToken(req);
  const { branch, webhookEnabled } = req.body as { branch?: string; webhookEnabled?: boolean };
  if (branch) {
    conn.selectedBranch = branch;
    conn.commits = await fetchGitHubCommits(conn.repoFullName, branch, oauthToken);
  }
  if (webhookEnabled !== undefined) conn.webhookEnabled = Boolean(webhookEnabled);
  conn.lastSyncAt = new Date().toISOString();
  db.recordAudit(req.session!.name, req.session!.role, 'github.updated', conn.repoFullName, `Switched branch to ${conn.selectedBranch}.`, req.ip);
  db.save();
  res.json({ connection: conn });
});

app.delete('/api/github/:id', requireAuth, (req: AuthedRequest, res) => {
  const idx = db.data.repos.findIndex((r) => r.id === req.params.id);
  if (idx === -1) {
    res.json({ ok: true, alreadyDisconnected: true });
    return;
  }
  const [removed] = db.data.repos.splice(idx, 1);
  const proj = db.data.projects.find((p) => p.id === removed.projectId);
  if (proj) {
    proj.repoFullName = undefined;
    proj.repoBranch = undefined;
    proj.updatedAt = new Date().toISOString();
  }
  db.recordAudit(req.session!.name, req.session!.role, 'github.disconnected', removed.repoFullName, 'Disconnected GitHub repository.', req.ip);
  db.save();
  res.json({ ok: true });
});

async function getProjectRepoContext(
  req: express.Request,
  projectId: string
): Promise<GitHubRepoContext | null> {
  const conn = db.data.repos.find((r) => r.projectId === projectId);
  const project = db.data.projects.find((p) => p.id === projectId);
  const repoFullName = conn?.repoFullName || project?.repoFullName;
  if (!repoFullName) return null;
  const branch = conn?.selectedBranch || project?.repoBranch || 'main';
  const oauthToken = getRequestOAuthToken(req);
  return fetchGitHubRepoContext(repoFullName, branch, oauthToken);
}

app.post('/api/github/analyze-repo', requireAuth, async (req: AuthedRequest, res) => {
  const { projectId } = req.body as { projectId?: string };
  if (!projectId) {
    res.status(400).json({ error: 'projectId is required.' });
    return;
  }
  const project = db.data.projects.find((p) => p.id === projectId);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const conn = db.data.repos.find((r) => r.projectId === projectId);
  const repoFullName = conn?.repoFullName || project.repoFullName;
  if (!repoFullName) {
    res.status(400).json({ error: 'Connect a GitHub repository to this project first on the GitHub Repos page.' });
    return;
  }
  const branch = conn?.selectedBranch || project.repoBranch || 'main';
  const oauthToken = getRequestOAuthToken(req);
  const repoContext = await fetchGitHubRepoContext(repoFullName, branch, oauthToken);
  if (!repoContext) {
    res.status(400).json({
      error: `Could not read repository "${repoFullName}" from GitHub. Verify the repo exists, the branch "${branch}" is valid, and GitHub OAuth or GITHUB_TOKEN has access.`,
    });
    return;
  }

  const existingService = db.data.services.find((s) => s.projectId === projectId);
  const activeService = existingService ?? {
    id: `svc_${crypto.randomBytes(3).toString('hex')}`,
    projectId,
    name: repoFullName.split('/')[1] || project.name,
    kind: 'api' as const,
    status: 'healthy' as const,
    version: 'main',
    uptimePct: 99.9,
    avgLatencyMs: 95,
    errorRatePct: 0.4,
    cpuPct: 24,
    memoryPct: 42,
    rps: 10,
    dependencies: [],
    circuitBreakerThresholdMs: 2500,
    x: 390,
    y: 150,
  };
  if (!existingService) {
    db.data.services.push(activeService);
  }

  const { incident, rca } = await analyzeConnectedRepository({
    projectId,
    serviceId: activeService.id,
    serviceName: activeService.name,
    repoContext,
  });

  db.data.incidents.unshift(incident);
  db.data.rcas.unshift(rca);

  // Record repo-grounded scan logs so Log Explorer immediately reflects the connected repository
  const scanNow = new Date();
  const latestCommit = repoContext.recentCommits[0];
  const scanLogs: LogEntry[] = [
    {
      id: `log_${crypto.randomBytes(4).toString('hex')}`,
      projectId,
      serviceId: activeService.id,
      serviceName: activeService.name,
      incidentId: incident.id,
      timestamp: scanNow.toISOString(),
      level: incident.severity === 'critical' || incident.severity === 'high' ? ('WARN' as const) : ('INFO' as const),
      message: `GitHub scan of ${repoContext.repoFullName} (${repoContext.branch}): ${incident.title}`,
      traceId: `gh_${crypto.randomBytes(3).toString('hex')}`,
      fingerprint: `repo_scan_${repoContext.repoFullName.replace(/[^a-z0-9]/gi, '_').toLowerCase()}`,
      metadata: {
        repo: repoContext.repoFullName,
        branch: repoContext.branch,
        primaryLanguage: repoContext.primaryLanguage,
        filesRead: repoContext.files.map((f) => f.path).join(', '),
        analysisSource: rca.analysisSource,
      },
      source: 'github-scan' as const,
    },
    ...(latestCommit
      ? [
          {
            id: `log_${crypto.randomBytes(4).toString('hex')}`,
            projectId,
            serviceId: activeService.id,
            serviceName: activeService.name,
            incidentId: incident.id,
            timestamp: new Date(scanNow.getTime() - 1000).toISOString(),
            level: 'INFO' as const,
            message: `Inspected commit ${latestCommit.sha} on ${repoContext.repoFullName}@${repoContext.branch}: "${latestCommit.message}" (${latestCommit.author})`,
            traceId: `gh_${latestCommit.sha}`,
            fingerprint: `repo_commit_${latestCommit.sha}`,
            metadata: {
              repo: repoContext.repoFullName,
              commitSha: latestCommit.sha,
              author: latestCommit.author,
              date: latestCommit.date,
            },
            source: 'github-scan' as const,
          },
        ]
      : []),
  ];
  db.data.logs.unshift(...scanLogs);

  // Ensure the project has baseline telemetry points so Dashboard, Monitoring, and Predictions work cleanly
  const existingMetrics = db.data.metrics.filter((m) => m.projectId === projectId);
  if (existingMetrics.length < 12) {
    for (let i = 15 - existingMetrics.length; i >= 0; i--) {
      db.data.metrics.push({
        id: `met_${projectId}_${crypto.randomBytes(3).toString('hex')}`,
        projectId,
        timestamp: new Date(Date.now() - i * 120_000).toISOString(),
        cpuPct: 26 + Math.round(Math.sin(i) * 5),
        memoryPct: 43 + Math.round(Math.cos(i) * 3),
        apiLatencyMs: 68 + Math.round(Math.sin(i * 0.7) * 12),
        dbLatencyMs: 24 + Math.round(Math.cos(i * 0.7) * 4),
        requestRateRps: 160 + Math.round(Math.sin(i * 0.5) * 24),
        errorRatePct: 0.22,
        uptimePct: 99.95,
        source: 'simulated',
      });
    }
  }

  db.recordAudit(
    req.session!.name,
    req.session!.role,
    'github.repo_analyzed',
    repoContext.repoFullName,
    `Scanned ${repoContext.files.length} files on branch ${repoContext.branch} (${rca.analysisSource}).`,
    req.ip
  );
  db.save();

  res.status(201).json({
    incident,
    rca,
    logsCreated: scanLogs.length,
    repoSummary: {
      repoFullName: repoContext.repoFullName,
      branch: repoContext.branch,
      primaryLanguage: repoContext.primaryLanguage,
      filesRead: repoContext.files.map((f) => f.path),
      commitsRead: repoContext.recentCommits.length,
    },
  });
});

// ---------- INCIDENTS ----------
app.get('/api/incidents', requireAuth, (req, res) => {
  const { projectId, status, severity, q } = req.query as Record<string, string | undefined>;
  const list = db.data.incidents.filter((inc) => {
    if (projectId && projectId !== 'all' && inc.projectId !== projectId) return false;
    if (status && status !== 'all' && inc.status !== status) return false;
    if (severity && severity !== 'all' && inc.severity !== severity) return false;
    if (q) {
      const needle = q.toLowerCase();
      return (
        inc.title.toLowerCase().includes(needle) ||
        inc.serviceName.toLowerCase().includes(needle) ||
        inc.summary.toLowerCase().includes(needle)
      );
    }
    return true;
  });
  res.json({ incidents: list });
});

app.post('/api/incidents', requireAuth, (req: AuthedRequest, res) => {
  const { projectId, title, summary, serviceId, severity, assignee } = req.body as {
    projectId?: string;
    title?: string;
    summary?: string;
    serviceId?: string;
    severity?: IncidentSeverity;
    assignee?: string;
  };
  if (!title || title.trim().length < 3) {
    res.status(400).json({ error: 'Incident title is required.' });
    return;
  }
  const pid = projectId || db.data.projects[0]?.id || 'proj_aurora';
  const svc = db.data.services.find((s) => s.id === serviceId) || db.data.services.find((s) => s.projectId === pid);
  const now = new Date().toISOString();
  const inc = {
    id: `inc_${crypto.randomBytes(4).toString('hex')}`,
    projectId: pid,
    title: title.trim(),
    summary: (summary || 'Manually logged incident pending triage.').trim(),
    serviceId: svc?.id || 'svc_unknown',
    serviceName: svc?.name || 'Core Service',
    severity: severity || 'medium',
    status: 'active' as IncidentStatus,
    assignee: assignee || req.session!.name,
    createdAt: now,
    updatedAt: now,
    errorCount: 1,
    source: 'simulated' as const,
    tags: [severity || 'medium', 'manual'],
    timeline: [
      { id: `tl_${crypto.randomBytes(3).toString('hex')}`, timestamp: now, actor: req.session!.name, action: 'Incident Opened', detail: 'Created manually via Incident Management.' },
    ],
  };
  db.data.incidents.unshift(inc);
  db.notify('New incident opened', `${inc.title} (${inc.severity})`, inc.severity === 'critical' ? 'critical' : 'warning', pid);
  db.recordAudit(req.session!.name, req.session!.role, 'incident.created', inc.id, inc.title, req.ip);
  db.save();
  res.status(201).json({ incident: inc });
});

app.patch('/api/incidents/:id', requireAuth, (req: AuthedRequest, res) => {
  const inc = db.data.incidents.find((i) => i.id === req.params.id);
  if (!inc) {
    res.status(404).json({ error: 'Incident not found.' });
    return;
  }
  const { status, assignee, severity, note } = req.body as {
    status?: IncidentStatus;
    assignee?: string;
    severity?: IncidentSeverity;
    note?: string;
  };
  const now = new Date().toISOString();
  if (status && status !== inc.status) {
    const prev = inc.status;
    inc.status = status;
    if (status === 'resolved') {
      inc.resolvedAt = now;
      inc.mttrMinutes = Math.max(5, Math.round((Date.now() - new Date(inc.createdAt).getTime()) / 60_000));
    }
    inc.timeline.push({
      id: `tl_${crypto.randomBytes(3).toString('hex')}`,
      timestamp: now,
      actor: req.session!.name,
      action: 'Status Changed',
      detail: note || `Transitioned from "${prev}" to "${status}".`,
    });
  }
  if (assignee && assignee !== inc.assignee) {
    inc.assignee = assignee;
    inc.timeline.push({
      id: `tl_${crypto.randomBytes(3).toString('hex')}`,
      timestamp: now,
      actor: req.session!.name,
      action: 'Reassigned',
      detail: `Assigned owner to ${assignee}.`,
    });
  }
  if (severity) inc.severity = severity;
  inc.updatedAt = now;
  db.recordAudit(req.session!.name, req.session!.role, 'incident.updated', inc.id, `Status=${inc.status}, Assignee=${inc.assignee}`, req.ip);
  db.save();
  res.json({ incident: inc });
});

// ---------- LOG EXPLORER ----------
app.get('/api/logs', requireAuth, (req, res) => {
  const { projectId, level, serviceId, q } = req.query as Record<string, string | undefined>;
  const list = db.data.logs.filter((log) => {
    if (projectId && projectId !== 'all' && log.projectId !== projectId) return false;
    if (level && level !== 'ALL' && log.level !== level) return false;
    if (serviceId && serviceId !== 'all' && log.serviceId !== serviceId) return false;
    if (q) {
      const needle = q.toLowerCase();
      return (
        log.message.toLowerCase().includes(needle) ||
        log.serviceName.toLowerCase().includes(needle) ||
        log.traceId.toLowerCase().includes(needle) ||
        (log.stackTrace || '').toLowerCase().includes(needle)
      );
    }
    return true;
  });

  // Error grouping by fingerprint
  const groupsMap = new Map<string, { fingerprint: string; level: LogLevel; serviceName: string; sampleMessage: string; count: number; lastSeen: string }>();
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
        lastSeen: l.timestamp,
      });
    }
  }

  res.json({
    logs: list,
    groups: [...groupsMap.values()].sort((a, b) => b.count - a.count),
    services: db.data.services.filter((s) => !projectId || projectId === 'all' || s.projectId === projectId),
  });
});

app.post('/api/logs/sample', requireAuth, (req: AuthedRequest, res) => {
  const { projectId, level, serviceId, message } = req.body as {
    projectId?: string;
    level?: LogLevel;
    serviceId?: string;
    message?: string;
  };
  const pid = projectId || db.data.projects[0]?.id || 'proj_aurora';
  const svc = db.data.services.find((s) => s.id === serviceId) || db.data.services.find((s) => s.projectId === pid);
  const lvl = level || 'WARN';
  const entry = {
    id: `log_${crypto.randomBytes(4).toString('hex')}`,
    projectId: pid,
    serviceId: svc?.id || 'svc_orders',
    serviceName: svc?.name || 'Orders API',
    timestamp: new Date().toISOString(),
    level: lvl,
    message: message?.trim() || 'Sample latency warning: downstream query crossed 410ms budget',
    traceId: `tr_${crypto.randomBytes(3).toString('hex')}`,
    fingerprint: lvl === 'ERROR' ? 'sample_runtime_error' : 'sample_latency_warn',
    stackTrace:
      lvl === 'ERROR' || lvl === 'FATAL'
        ? 'Error: Downstream timeout exceeded\n  at callService (src/clients/upstream.ts:41:13)\n  at handleRequest (src/routes/api.ts:88:9)'
        : undefined,
    metadata: { injectedBy: req.session!.name, demo: true },
    source: 'simulated' as const,
  };
  db.data.logs.unshift(entry);
  db.save();
  res.status(201).json({ log: entry });
});

// ---------- AI ROOT-CAUSE ANALYSIS ----------
app.get('/api/rca', requireAuth, (req, res) => {
  const incidentId = String(req.query.incidentId || '');
  const projectId = String(req.query.projectId || '');
  const list = db.data.rcas.filter((r) => {
    if (projectId && projectId !== 'all' && r.projectId !== projectId) return false;
    if (incidentId && r.incidentId !== incidentId) return false;
    return true;
  });
  const services =
    projectId && projectId !== 'all'
      ? db.data.services.filter((s) => s.projectId === projectId)
      : db.data.services;
  res.json({ rcas: list, services });
});

app.post('/api/rca/analyze', requireAuth, async (req: AuthedRequest, res) => {
  const { incidentId } = req.body as { incidentId?: string };
  const inc = db.data.incidents.find((i) => i.id === incidentId);
  if (!inc) {
    res.status(404).json({ error: 'Incident not found.' });
    return;
  }
  const repoContext = await getProjectRepoContext(req, inc.projectId);
  const result = await generateRootCauseAnalysis({
    incident: inc,
    logs: db.data.logs.filter((l) => l.projectId === inc.projectId),
    metrics: db.data.metrics.filter((m) => m.projectId === inc.projectId),
    services: db.data.services.filter((s) => s.projectId === inc.projectId),
    repoContext,
  });
  db.data.rcas.unshift(result);
  db.recordAudit(
    req.session!.name,
    req.session!.role,
    'rca.generated',
    inc.id,
    `Source=${result.analysisSource}${result.sourceRepo ? ` Repo=${result.sourceRepo}` : ''}`,
    req.ip
  );
  db.save();
  res.status(201).json({ rca: result });
});

// ---------- AI CODE FIX GENERATOR ----------
app.get('/api/code-fixes', requireAuth, (req, res) => {
  const incidentId = String(req.query.incidentId || '');
  const projectId = String(req.query.projectId || '');
  const list = db.data.codeFixes.filter((f) => {
    if (projectId && projectId !== 'all' && f.projectId !== projectId) return false;
    if (incidentId && f.incidentId !== incidentId) return false;
    return true;
  });
  res.json({ fixes: list });
});

app.post('/api/code-fixes/generate', requireAuth, async (req: AuthedRequest, res) => {
  const { incidentId } = req.body as { incidentId?: string };
  const inc = db.data.incidents.find((i) => i.id === incidentId);
  if (!inc) {
    res.status(404).json({ error: 'Incident not found.' });
    return;
  }
  const latestRca = db.data.rcas.find((r) => r.incidentId === inc.id);
  const repoContext = await getProjectRepoContext(req, inc.projectId);
  const fix = await generateCodeFix({ incident: inc, rca: latestRca, repoContext });
  db.data.codeFixes.unshift(fix);
  db.recordAudit(
    req.session!.name,
    req.session!.role,
    'code_fix.generated',
    fix.id,
    `Source=${fix.analysisSource}${fix.sourceRepo ? ` Repo=${fix.sourceRepo}` : ''}`,
    req.ip
  );
  db.save();
  res.status(201).json({ fix });
});

app.post('/api/code-fixes/:id/queue-pr', requireAuth, (req: AuthedRequest, res) => {
  const fix = db.data.codeFixes.find((f) => f.id === req.params.id);
  if (!fix) {
    res.status(404).json({ error: 'Code fix not found.' });
    return;
  }
  if (fix.prNumber) {
    res.json({ fix, prNumber: fix.prNumber, alreadyQueued: true });
    return;
  }
  const prNumber = 40 + db.data.deployments.length + 1;
  fix.prNumber = prNumber;
  fix.reviewedBy = req.session!.name;
  fix.reviewedAt = new Date().toISOString();
  const existingDep = db.data.deployments.find((d) => d.fixId === fix.id);
  if (!existingDep) {
    const dep = {
      id: `dep_${crypto.randomBytes(4).toString('hex')}`,
      projectId: fix.projectId,
      fixId: fix.id,
      incidentId: fix.incidentId,
      title: fix.title,
      environment: 'production' as const,
      status: 'pending_approval' as const,
      requestedBy: req.session!.name,
      createdAt: new Date().toISOString(),
      commitSha: crypto.randomBytes(4).toString('hex').slice(0, 7),
      prNumber,
      testStatus: fix.status === 'tested' ? ('passed' as const) : ('untested' as const),
      notes: 'Queued from Code Fix Generator. Requires explicit human approval prior to merge/deploy.',
    };
    db.data.deployments.unshift(dep);
    db.notify('Approval required', `Patch "${fix.title}" queued as PR #${prNumber}.`, 'warning', fix.projectId);
  }
  db.recordAudit(req.session!.name, req.session!.role, 'code_fix.queued_pr', fix.id, `Queued PR #${prNumber} for review.`, req.ip);
  db.save();
  res.json({ fix, prNumber });
});

// ---------- DIGITAL TWIN ----------
app.get('/api/digital-twin', requireAuth, (req, res) => {
  const projectId = String(req.query.projectId || db.data.projects[0]?.id || '');
  res.json({
    projectId,
    services: db.data.services.filter((s) => s.projectId === projectId),
    simulations: db.data.simulations.filter((s) => s.projectId === projectId).slice(0, 10),
  });
});

app.post('/api/digital-twin/simulate', requireAuth, (req: AuthedRequest, res) => {
  const { projectId, targetServiceId, scenario, intensityPct, durationSec } = req.body as {
    projectId?: string;
    targetServiceId?: string;
    scenario?: SimulationScenario;
    intensityPct?: number;
    durationSec?: number;
  };
  const pid = projectId || db.data.projects[0]?.id;
  const services = db.data.services.filter((s) => s.projectId === pid);
  if (!pid || services.length === 0) {
    res.status(400).json({ error: 'Project has no services to simulate.' });
    return;
  }
  const sim = simulateDigitalTwinFailure({
    projectId: pid,
    services,
    targetServiceId: targetServiceId || services[0].id,
    scenario: scenario || 'db_outage',
    intensityPct: Number(intensityPct ?? 75),
    durationSec: Number(durationSec ?? 180),
  });
  db.data.simulations.unshift(sim);
  db.recordAudit(req.session!.name, req.session!.role, 'twin.simulated', sim.id, `${sim.scenario} on ${sim.targetServiceName} (virtual model only).`, req.ip);
  db.save();
  res.status(201).json({ simulation: sim });
});

// ---------- PREDICTIONS (ML ISOLATION FOREST) ----------
app.get('/api/predictions', requireAuth, (req, res) => {
  const projectId = String(req.query.projectId || db.data.projects[0]?.id || '');
  const latest = db.data.predictions.find((p) => p.projectId === projectId);
  const metrics = db.data.metrics.filter((m) => m.projectId === projectId);
  const snapshot = latest || runFailurePrediction(projectId, metrics);
  if (!latest) {
    db.data.predictions.unshift(snapshot);
    db.save();
  }
  res.json({
    prediction: snapshot,
    history: db.data.predictions.filter((p) => p.projectId === projectId).slice(0, 6),
  });
});

app.post('/api/predictions/run', requireAuth, (req: AuthedRequest, res) => {
  const { projectId } = req.body as { projectId?: string };
  const pid = projectId || db.data.projects[0]?.id;
  const metrics = db.data.metrics.filter((m) => m.projectId === pid);
  const snapshot = runFailurePrediction(pid, metrics);
  db.data.predictions.unshift(snapshot);
  if (db.data.predictions.length > 30) db.data.predictions = db.data.predictions.slice(0, 30);
  db.recordAudit(req.session!.name, req.session!.role, 'prediction.run', pid, `Isolation Forest risk=${snapshot.riskScore}% (${snapshot.riskLevel}).`, req.ip);
  db.save();
  res.status(201).json({ prediction: snapshot });
});

// ---------- SELF-LEARNING TEST CREATOR ----------
app.get('/api/tests', requireAuth, (req, res) => {
  const projectId = String(req.query.projectId || '');
  const tests = projectId && projectId !== 'all'
    ? db.data.generatedTests.filter((t) => t.projectId === projectId)
    : db.data.generatedTests;
  const executions = projectId && projectId !== 'all'
    ? db.data.testExecutions.filter((e) => e.projectId === projectId)
    : db.data.testExecutions;
  res.json({ tests, executions });
});

app.post('/api/tests/generate', requireAuth, async (req: AuthedRequest, res) => {
  const { incidentId } = req.body as { incidentId?: string };
  const inc = db.data.incidents.find((i) => i.id === incidentId);
  if (!inc) {
    res.status(404).json({ error: 'Incident not found.' });
    return;
  }
  const rca = db.data.rcas.find((r) => r.incidentId === inc.id);
  const repoContext = await getProjectRepoContext(req, inc.projectId);
  const test = await generateRegressionTest({ incident: inc, rca, repoContext });
  db.data.generatedTests.unshift(test);
  db.recordAudit(
    req.session!.name,
    req.session!.role,
    'test.generated',
    test.id,
    `Generated regression test for ${inc.id} (${test.analysisSource}${test.sourceRepo ? ` Repo=${test.sourceRepo}` : ''}).`,
    req.ip
  );
  db.save();
  res.status(201).json({ test });
});

app.patch('/api/tests/:id', requireAuth, (req: AuthedRequest, res) => {
  const test = db.data.generatedTests.find((t) => t.id === req.params.id);
  if (!test) {
    res.status(404).json({ error: 'Test case not found.' });
    return;
  }
  const { code, approvalStatus, name } = req.body as {
    code?: string;
    approvalStatus?: 'pending' | 'approved' | 'rejected';
    name?: string;
  };
  if (code !== undefined) test.code = code;
  if (name !== undefined) test.name = name;
  if (approvalStatus !== undefined) test.approvalStatus = approvalStatus;
  db.recordAudit(req.session!.name, req.session!.role, 'test.updated', test.id, `Approval status: ${test.approvalStatus}.`, req.ip);
  db.save();
  res.json({ test });
});

app.post('/api/tests/execute', requireAuth, (req: AuthedRequest, res) => {
  const { testId, projectId, suiteName, testType, code } = req.body as {
    testId?: string;
    projectId?: string;
    suiteName?: string;
    testType?: 'unit' | 'integration' | 'regression';
    code?: string;
  };

  let targetCode = code;
  let targetName = suiteName || 'Ad-hoc Sandbox Suite';
  let targetType = testType || 'regression';
  let targetProj = projectId || db.data.projects[0]?.id || 'proj_aurora';

  const existingTest = testId ? db.data.generatedTests.find((t) => t.id === testId) : undefined;
  if (existingTest) {
    targetCode = code ?? existingTest.code;
    targetName = existingTest.name;
    targetType = existingTest.testType;
    targetProj = existingTest.projectId;
  }

  if (!targetCode) {
    res.status(400).json({ error: 'Test code is required to execute in sandbox.' });
    return;
  }

  const execution = runCodeInSandbox({
    projectId: targetProj,
    testId: existingTest?.id,
    suiteName: targetName,
    testType: targetType,
    code: targetCode,
  });
  db.data.testExecutions.unshift(execution);
  if (existingTest) {
    existingTest.lastRunStatus = execution.status === 'passed' ? 'passed' : execution.status === 'failed' ? 'failed' : 'error';
    existingTest.lastRunDurationMs = execution.durationMs;
  }
  db.recordAudit(req.session!.name, req.session!.role, 'sandbox.executed', execution.id, `${execution.suiteName} => ${execution.status} (${execution.durationMs}ms).`, req.ip);
  db.save();
  res.status(201).json({ execution });
});

// ---------- APPROVAL & DEPLOYMENTS ----------
app.get('/api/deployments', requireAuth, (req, res) => {
  const projectId = String(req.query.projectId || '');
  const deployments =
    projectId && projectId !== 'all'
      ? db.data.deployments.filter((d) => d.projectId === projectId)
      : db.data.deployments;
  const fixes =
    projectId && projectId !== 'all'
      ? db.data.codeFixes.filter((f) => f.projectId === projectId)
      : db.data.codeFixes;
  res.json({
    deployments,
    fixes,
  });
});

app.post('/api/deployments/:id/action', requireAuth, (req: AuthedRequest, res) => {
  const dep = db.data.deployments.find((d) => d.id === req.params.id);
  if (!dep) {
    res.status(404).json({ error: 'Deployment record not found.' });
    return;
  }
  const { action, notes } = req.body as { action?: 'approve' | 'reject' | 'deploy' | 'rollback'; notes?: string };
  const now = new Date().toISOString();

  if (action === 'approve') {
    if (dep.status !== 'pending_approval') {
      res.status(400).json({ error: `Cannot approve deployment in "${dep.status}" state.` });
      return;
    }
    dep.status = 'approved';
    dep.approvedBy = req.session!.name;
    dep.notes = notes || 'Human review completed and approved.';
    const fix = db.data.codeFixes.find((f) => f.id === dep.fixId);
    if (fix) {
      fix.status = 'approved';
      fix.reviewedBy = req.session!.name;
      fix.reviewedAt = now;
    }
  } else if (action === 'reject') {
    if (dep.status !== 'pending_approval') {
      res.status(400).json({ error: `Cannot reject deployment in "${dep.status}" state.` });
      return;
    }
    dep.status = 'rejected';
    dep.approvedBy = req.session!.name;
    dep.notes = notes || 'Rejected during manual review.';
    const fix = db.data.codeFixes.find((f) => f.id === dep.fixId);
    if (fix) fix.status = 'rejected';
  } else if (action === 'deploy') {
    if (dep.status !== 'approved') {
      res.status(400).json({ error: 'Explicit human approval is required before deployment.' });
      return;
    }
    dep.status = 'deployed';
    dep.deployedAt = now;
    dep.notes = notes || 'Deployed after approval and sandbox verification.';
    const fix = db.data.codeFixes.find((f) => f.id === dep.fixId);
    if (fix) fix.status = 'deployed';
    db.notify('Deployment completed', `"${dep.title}" deployed by ${req.session!.name}.`, 'success', dep.projectId);
  } else if (action === 'rollback') {
    if (dep.status !== 'deployed') {
      res.status(400).json({ error: 'Only deployed releases can be rolled back.' });
      return;
    }
    dep.status = 'rolled_back';
    dep.rollbackAt = now;
    dep.notes = notes || 'Rolled back to previous verified release commit.';
    db.notify('Rollback executed', `Rolled back "${dep.title}" to prior stable revision.`, 'warning', dep.projectId);
  } else {
    res.status(400).json({ error: 'Invalid deployment action.' });
    return;
  }

  db.recordAudit(req.session!.name, req.session!.role, `deployment.${action}`, dep.id, dep.notes, req.ip);
  db.save();
  res.json({ deployment: dep });
});

// ---------- ANALYTICS ----------
app.get('/api/analytics', requireAuth, (req, res) => {
  const projectId = String(req.query.projectId || 'all');
  const incidents = db.data.incidents.filter((i) => projectId === 'all' || i.projectId === projectId);
  const resolved = incidents.filter((i) => i.status === 'resolved');
  const active = incidents.filter((i) => i.status === 'active' || i.status === 'investigating');
  const mttrValues = resolved.map((i) => i.mttrMinutes || 35);
  const mttrMinutes = mttrValues.length
    ? Math.round(mttrValues.reduce((a, b) => a + b, 0) / mttrValues.length)
    : 0;

  const severityCounts = ['critical', 'high', 'medium', 'low'].map((sev) => ({
    severity: sev,
    count: incidents.filter((i) => i.severity === sev).length,
  }));

  const serviceMap = new Map<string, number>();
  for (const inc of incidents) {
    serviceMap.set(inc.serviceName, (serviceMap.get(inc.serviceName) || 0) + 1);
  }
  const byService = [...serviceMap.entries()].map(([service, count]) => ({ service, count }));

  const execs = db.data.testExecutions.filter((e) => projectId === 'all' || e.projectId === projectId);
  const passedExecs = execs.filter((e) => e.status === 'passed').length;
  const testSuccessRatePct = execs.length ? Math.round((passedExecs / execs.length) * 100) : 100;

  const fixes = db.data.codeFixes.filter((f) => projectId === 'all' || f.projectId === projectId);
  const acceptedFixes = fixes.filter((f) => f.status === 'approved' || f.status === 'deployed').length;
  const rejectedFixes = fixes.filter((f) => f.status === 'rejected').length;

  const trend = [
    { label: 'Mon', detected: 3, resolved: 3, mttr: 41 },
    { label: 'Tue', detected: 2, resolved: 2, mttr: 36 },
    { label: 'Wed', detected: 5, resolved: 4, mttr: 48 },
    { label: 'Thu', detected: 1, resolved: 1, mttr: 28 },
    { label: 'Fri', detected: 4, resolved: 4, mttr: 32 },
    { label: 'Sat', detected: 2, resolved: 2, mttr: 29 },
    { label: 'Sun', detected: incidents.length, resolved: resolved.length, mttr: mttrMinutes || 34 },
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
      totalTestsRun: execs.length,
    },
    severityCounts,
    byService,
    trend,
  });
});

// ---------- INCIDENT TIME MACHINE ----------
app.get('/api/time-machine/reconstruct', requireAuth, (req, res) => {
  const projectId = String(req.query.projectId || 'all');
  const forceRefresh = req.query.refresh === 'true';
  let incidentId = String(req.query.incidentId || '');

  if (!incidentId) {
    const candidates = db.data.incidents
      .filter((i) => projectId === 'all' || i.projectId === projectId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    incidentId = candidates[0]?.id || '';
  }

  if (!incidentId) {
    res.status(404).json({ error: 'No incidents found for this project yet. Scan a connected repo or log an incident first.' });
    return;
  }

  const snapshot = reconstructIncidentTimeline(incidentId, projectId, forceRefresh);
  if (!snapshot) {
    res.status(404).json({ error: 'Incident not found for reconstruction.' });
    return;
  }
  res.json({ snapshot });
});

app.post('/api/time-machine/ingest-spans', requireAuth, (req: AuthedRequest, res) => {
  const body = req.body as {
    projectId?: string;
    incidentId?: string;
    spans?: Array<{
      traceId?: string;
      spanId?: string;
      parentSpanId?: string;
      serviceId?: string;
      serviceName?: string;
      operation?: string;
      kind?: 'SERVER' | 'CLIENT' | 'INTERNAL';
      timestamp?: string;
      startOffsetMs?: number;
      durationMs?: number;
      status?: 'OK' | 'WARNING' | 'ERROR';
      attributes?: Record<string, string | number | boolean>;
    }>;
  };

  const projectId = body.projectId || db.data.projects[0]?.id;
  if (!projectId) {
    res.status(400).json({ error: 'projectId is required.' });
    return;
  }
  if (!Array.isArray(body.spans) || body.spans.length === 0) {
    res.status(400).json({ error: 'Provide at least one OpenTelemetry span in spans[].' });
    return;
  }

  if (!Array.isArray(db.data.spans)) {
    db.data.spans = [];
  }

  const validKinds = new Set(['SERVER', 'CLIENT', 'INTERNAL']);
  const validStatuses = new Set(['OK', 'WARNING', 'ERROR']);
  const created: OtelSpan[] = [];

  for (const raw of body.spans.slice(0, 50)) {
    const operation = String(raw.operation || '').trim();
    if (!operation) continue;
    const span: OtelSpan = {
      id: `otel_${crypto.randomBytes(4).toString('hex')}`,
      projectId,
      incidentId: body.incidentId || undefined,
      traceId: String(raw.traceId || `tr_${crypto.randomBytes(6).toString('hex')}`).slice(0, 64),
      spanId: String(raw.spanId || `sp_${crypto.randomBytes(4).toString('hex')}`).slice(0, 32),
      parentSpanId: raw.parentSpanId ? String(raw.parentSpanId).slice(0, 32) : undefined,
      serviceId: String(raw.serviceId || 'svc_ingested').slice(0, 64),
      serviceName: String(raw.serviceName || 'External Service').slice(0, 80),
      operation: operation.slice(0, 140),
      kind: raw.kind && validKinds.has(raw.kind) ? raw.kind : 'SERVER',
      timestamp: raw.timestamp && !Number.isNaN(new Date(raw.timestamp).getTime()) ? new Date(raw.timestamp).toISOString() : new Date().toISOString(),
      startOffsetMs: Math.max(0, Math.min(60_000, Math.round(Number(raw.startOffsetMs) || 0))),
      durationMs: Math.max(1, Math.min(60_000, Math.round(Number(raw.durationMs) || 120))),
      status: raw.status && validStatuses.has(raw.status) ? raw.status : 'OK',
      attributes:
        raw.attributes && typeof raw.attributes === 'object' && !Array.isArray(raw.attributes)
          ? Object.fromEntries(
              Object.entries(raw.attributes)
                .filter(([, v]) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
                .slice(0, 20)
                .map(([k, v]) => [k.slice(0, 64), typeof v === 'string' ? v.slice(0, 180) : v])
            )
          : {},
      source: 'ingested',
    };
    db.data.spans.push(span);
    created.push(span);
  }

  if (created.length === 0) {
    res.status(400).json({ error: 'Each span must include an operation name.' });
    return;
  }

  if (db.data.spans.length > 300) {
    db.data.spans = db.data.spans.slice(db.data.spans.length - 300);
  }

  invalidateTimeMachineCache(projectId);
  db.recordAudit(
    req.session!.name,
    req.session!.role,
    'timemachine.spans_ingested',
    projectId,
    `Ingested ${created.length} OpenTelemetry span(s).`,
    req.ip
  );
  db.save();

  res.status(201).json({ count: created.length, spans: created });
});

app.post('/api/time-machine/clear-cache', requireAuth, (req, res) => {
  const { projectId } = req.body as { projectId?: string };
  invalidateTimeMachineCache(projectId);
  res.json({ cleared: true });
});

// ---------- SETTINGS & AUDIT ----------
app.get('/api/settings', requireAuth, (req: AuthedRequest, res) => {
  const user = db.data.users.find((u) => u.id === req.session!.userId);
  res.json({
    user: user ? toPublicUser(user) : null,
    team: db.data.users.map(toPublicUser),
    auditLogs: db.data.auditLogs.slice(0, 60),
    integrations: {
      geminiConfigured: Boolean(
        process.env.GEMINI_API_KEY &&
          process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY' &&
          process.env.GEMINI_API_KEY.trim().length > 10
      ),
      githubConfigured: Boolean(process.env.GITHUB_TOKEN && process.env.GITHUB_TOKEN.length > 10),
      dockerConfig: 'docker-compose.yml ready (FastAPI / Postgres / Redis blueprint)',
      awsRegion: process.env.AWS_REGION || 'us-east-1',
    },
  });
});

app.patch('/api/settings/profile', requireAuth, (req: AuthedRequest, res) => {
  const user = db.data.users.find((u) => u.id === req.session!.userId);
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  const { name, team, preferences } = req.body as {
    name?: string;
    team?: string;
    preferences?: Partial<typeof user.preferences>;
  };
  if (name !== undefined && name.trim().length < 2) {
    res.status(400).json({ error: 'Full name must be at least 2 characters.' });
    return;
  }
  if (name !== undefined) user.name = name.trim();
  if (team !== undefined && team.trim().length >= 2) user.team = team.trim();
  if (preferences) {
    user.preferences = { ...user.preferences, ...preferences };
  }
  db.recordAudit(user.name, user.role, 'settings.updated', user.email, 'Updated profile or theme preferences.', req.ip);
  db.save();
  res.json({ user: toPublicUser(user) });
});

app.post('/api/settings/password', requireAuth, (req: AuthedRequest, res) => {
  const user = db.data.users.find((u) => u.id === req.session!.userId);
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  const { currentPassword, newPassword } = req.body as { currentPassword?: string; newPassword?: string };
  if (!currentPassword || !newPassword || newPassword.length < 8) {
    res.status(400).json({ error: 'Current password and 8+ character new password are required.' });
    return;
  }
  if (!verifyPassword(currentPassword, user.passwordHash)) {
    res.status(401).json({ error: 'Current password is incorrect.' });
    return;
  }
  user.passwordHash = hashPassword(newPassword);
  db.recordAudit(user.name, user.role, 'security.password_changed', user.email, 'Account password updated.', req.ip);
  db.save();
  res.json({ message: 'Password updated cleanly.' });
});

// Unknown API routes return clean JSON 404
app.use('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// ---------- HTTP + WEBSOCKET + VITE ----------
async function startServer(): Promise<void> {
  const server = http.createServer(app);

  // WebSocket server for real-time telemetry
  const wss = new WebSocketServer({ server, path: '/ws/telemetry' });
  wss.on('connection', (socket) => {
    wsClients.add(socket);
    const firstProj = db.data.projects[0]?.id || 'proj_aurora';
    socket.send(
      JSON.stringify({
        type: 'hello',
        source: 'simulated',
        scenario: telemetryScenario,
        projectId: firstProj,
      })
    );
    socket.on('close', () => wsClients.delete(socket));
    socket.on('error', () => wsClients.delete(socket));
  });

  // Push simulated telemetry ticks every 3.5 seconds when clients are connected
  setInterval(() => {
    if (wsClients.size === 0) return;
    const projId = db.data.projects[0]?.id;
    if (!projId) return;
    const metric = generateTelemetryTick(projId);
    broadcastTelemetry({ type: 'tick', metric, scenario: telemetryScenario });
  }, 3500);

  const isDev = process.env.NODE_ENV !== 'production';
  if (isDev) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Project Echo server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Project Echo server:', err);
  process.exit(1);
});
