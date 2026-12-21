# Project Echo — Self-Healing Software Platform

> **Predict. Simulate. Diagnose. Repair. Learn.**

Project Echo is a full-stack self-healing software platform built with React, TypeScript, Vite, Tailwind CSS, Recharts, Express, WebSockets, an in-process Isolation Forest + EWMA failure prediction engine, server-side Gemini AI integration (`@google/genai` Interactions API) with clearly labeled rule-based fallbacks, a virtual Digital Twin failure simulator, and an isolated sandbox test runner.

## Quick Start

```bash
npm install
cp .env.example .env
npm run dev
```

Visit `http://localhost:3000`. Use **Explore Demo** or sign in with `alex@projectecho.dev` / `EchoDemo!2026`.

## All 17 Pages

1. **Landing Page** (`/`) — Marketing overview with interactive retro-pastel desktop window showcase
2. **Login / Signup** (`/auth`) — Salted `scrypt` auth, HMAC-signed HttpOnly cookies, forgot/reset password flow
3. **Main Dashboard** (`/dashboard`) — System health, availability, active incidents, latency charts, activity
4. **Projects** (`/projects`) — Full CRUD with search, environment filters, monitoring toggles
5. **GitHub Repos** (`/github`) — REST API adapter (live with `GITHUB_TOKEN`, labeled demo fallback otherwise)
6. **Live Monitoring** (`/monitoring`) — WebSocket telemetry (`/ws/telemetry`) + scenario generator
7. **Incidents** (`/incidents`) — Create, filter, assign, transition statuses, inspect timeline
8. **Log Explorer** (`/logs`) — Search, severity/service filters, fingerprint grouping, stack trace viewer
9. **AI Root-Cause Analysis** (`/rca`) — Separates verified evidence from hypotheses with uncertainty note
10. **AI Code Fix Generator** (`/code-fix`) — Side-by-side & unified diff review, risk notes, PR queue
11. **Digital Twin Simulator** (`/digital-twin`) — Virtual dependency graph & blast-radius propagation math
12. **Before-the-Bug Predictor** (`/predictions`) — Real 64-tree Isolation Forest + EWMA trend regression
13. **Self-Learning Test Creator** (`/test-creator`) — Generates editable regression tests from incidents
14. **Testing & Validation** (`/testing`) — Isolated Node VM sandbox (`1200ms` timeout, no host APIs)
15. **Approval & Deployment** (`/deployments`) — Mandatory human approval gate, deploy & rollback controls
16. **Incident Analytics** (`/analytics`) — MTTR, trends, severity & service distribution charts
17. **Settings & Integrations** (`/settings`) — Profile, Light/Dark + 4 Mood themes, security, team, audit logs

## Architecture

```
Browser (React 19 + Vite + Tailwind v4 + Recharts)
        │  REST (/api/*)  +  WebSocket (/ws/telemetry)
        ▼
Express Server (server.ts)
 ├── Security Layer (scrypt, HMAC cookies, RBAC, rate limit, audit log)
 ├── Persistent Store (server/db.ts -> data/echo-db.json)
 ├── ML Engine (Isolation Forest + EWMA Time-Series Forecaster)
 ├── AI Service (Gemini Interactions API w/ explicit fallback disclosure)
 ├── Digital Twin Engine (BFS dependency blast-radius simulator)
 ├── Sandbox Runner (Restricted Node VM policy: no fs/net/process/secrets)
 └── GitHub Integration Adapter (Live API or clearly labeled demo repos)
```

## Production Deployment

- Docker Compose stack included (`Dockerfile` + `docker-compose.yml` with PostgreSQL 16 and Redis 7)
- GitHub Actions workflow included (`.github/workflows/ci.yml`)
- Health endpoint: `GET /api/health`

## Limitations & Transparent Disclosures

- In the single-container Node runtime, persistence uses an atomic JSON store (`data/echo-db.json`) while `docker-compose.yml` provisions PostgreSQL & Redis for scaling.
- Simulated telemetry, demo repositories, and non-LLM rule-based fallbacks (when `GEMINI_API_KEY` or `GITHUB_TOKEN` is absent) are always explicitly labeled in the UI.
- The sandbox executes inside a restricted Node `vm` context (blocking `require`, `process`, `fs`, `fetch`, `globalThis`) with a 1.2s timeout. Production deployments should pair it with container/seccomp isolation.
