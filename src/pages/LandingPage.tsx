import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Boxes,
  BrainCircuit,
  CheckCircle2,
  GitBranch,
  Lock,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { EchoWindow } from '../components/EchoWindow';
import { EchoMascot } from '../components/EchoMascot';
import { EchoButton, PastelKpiTile, SegmentedMeter } from '../components/EchoUI';
import { EchoBrandMark, MoodThemeBar } from '../components/MoodThemeBar';
import { useAuth } from '../contexts/AuthContext';
import { api } from '../services/api';

type HeroTab = 'predict' | 'simulate' | 'repair';

export function LandingPage() {
  const { user, loginDemo } = useAuth();
  const navigate = useNavigate();
  const [heroTab, setHeroTab] = useState<HeroTab>('predict');
  const [sliderThreshold, setSliderThreshold] = useState(65);
  const [sliderTimeout, setSliderTimeout] = useState(25);
  const [sliderSandbox, setSliderSandbox] = useState(12);
  const [enteringDemo, setEnteringDemo] = useState(false);
  const [overview, setOverview] = useState({
    projectsCount: 3,
    servicesCount: 12,
    resolvedIncidentsCount: 2,
    approvedTestsCount: 1,
  });

  useEffect(() => {
    api
      .get('/public/overview')
      .then((res) => setOverview(res.data))
      .catch(() => undefined);
  }, []);

  const handleExploreDemo = async () => {
    if (enteringDemo) return;
    if (user) {
      navigate('/dashboard');
      return;
    }
    setEnteringDemo(true);
    try {
      await loginDemo();
      navigate('/dashboard');
    } catch {
      navigate('/auth');
    } finally {
      setEnteringDemo(false);
    }
  };

  const mascotConfig = {
    predict: {
      mood: 'focus' as const,
      msg: 'Scanning telemetry windows with Isolation Forest. Drift stays calm.',
      meter: 84,
      label: 'Health Score',
    },
    simulate: {
      mood: 'thinking' as const,
      msg: 'Running virtual blast-radius check. Zero production traffic touched.',
      meter: 68,
      label: 'Resilience Margin',
    },
    repair: {
      mood: 'healing' as const,
      msg: 'Patch drafted & regression test passed in isolated sandbox!',
      meter: 96,
      label: 'Recovery Readiness',
    },
  }[heroTab];

  return (
    <div className="min-h-screen echo-canvas echo-confetti-bg text-[var(--echo-text)]">
      {/* Top Bar matching Screenshot template */}
      <header className="sticky top-0 z-40 border-b-[2.5px] border-[var(--echo-border)] bg-[var(--echo-sidebar)]/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
          <Link to="/" className="focus:outline-none">
            <EchoBrandMark />
          </Link>

          <nav className="hidden md:flex items-center gap-6 text-sm font-semibold text-[var(--echo-muted)]">
            <a href="#features" className="hover:text-[var(--echo-text)] transition-colors whitespace-nowrap">
              Features
            </a>
            <a href="#workflow" className="hover:text-[var(--echo-text)] transition-colors whitespace-nowrap">
              How It Works
            </a>
            <a href="#architecture" className="hover:text-[var(--echo-text)] transition-colors whitespace-nowrap">
              Architecture
            </a>
            <a href="#security" className="hover:text-[var(--echo-text)] transition-colors whitespace-nowrap">
              Security
            </a>
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <MoodThemeBar />
            <Link to={user ? '/dashboard' : '/auth'} className="hidden sm:inline-flex">
              <EchoButton size="sm">{user ? 'Dashboard' : 'Get Started'}</EchoButton>
            </Link>
          </div>
        </div>
      </header>

      {/* Hero Section mirroring the exact playful pastel screenshot layout */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 pt-12 pb-16">
        <div className="text-center max-w-3xl mx-auto mb-12">
          <h1 className="font-display font-bold text-4xl sm:text-5xl lg:text-[58px] leading-[1.08] tracking-tight text-[var(--echo-text)] [text-wrap:balance]">
            Keep your GitHub repo <span className="echo-wavy">healthy</span> automatically.
          </h1>
          <p className="mt-4 font-display font-semibold text-base sm:text-lg text-[var(--echo-accent)]">
            Predict. Simulate. Diagnose. Repair. Learn.
          </p>
          <p className="mt-3 text-sm sm:text-base text-[var(--echo-muted)] max-w-2xl mx-auto leading-relaxed">
            <strong>Project Echo</strong> connects directly to your GitHub repository to spot reliability risks early,
            read your real files and recent commits, explain root causes with AI, draft reviewable code fixes, and test
            every patch in an isolated sandbox before you approve it.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Link to={user ? '/dashboard' : '/auth'}>
              <EchoButton size="lg" variant="primary">
                {user ? 'Open Workspace' : 'Connect GitHub & Start'} <ArrowRight className="w-4 h-4" />
              </EchoButton>
            </Link>
            <EchoButton size="lg" variant="secondary" onClick={handleExploreDemo} disabled={enteringDemo}>
              <Play className="w-4 h-4" />
              {enteringDemo ? 'Opening Demo...' : 'Explore Live Demo'}
            </EchoButton>
          </div>
          <div className="mt-8 grid grid-cols-2 lg:grid-cols-4 gap-3 text-left max-w-4xl mx-auto">
            {[
              { n: '1', t: 'Connect Repo', d: 'Sign in with GitHub and link your repository.' },
              { n: '2', t: 'Scan & Predict', d: 'Read files/commits & watch health trends.' },
              { n: '3', t: 'Diagnose & Fix', d: 'AI explains bugs & drafts code patches.' },
              { n: '4', t: 'Test & Approve', d: 'Run sandbox tests before any deploy.' },
            ].map((item) => (
              <div key={item.n} className="echo-window-sm bg-[var(--echo-card)] p-3">
                <div className="text-[11px] font-bold text-[var(--echo-accent)] uppercase">Step {item.n}</div>
                <div className="font-display font-bold text-sm text-[var(--echo-text)] mt-0.5">{item.t}</div>
                <p className="text-[11px] text-[var(--echo-muted)] mt-0.5 leading-snug">{item.d}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Playful Tilted Bento Desktop Showcase mirroring Screenshots 1 & 2 */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Main Centerpiece Window */}
          <div className="lg:col-span-7 space-y-6">
            <EchoWindow
              title="Project Echo · Control Desk"
              subtitle="interactive preview"
              icon={<Activity className="w-4 h-4" />}
              tilt="left"
              headerRight={
                <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full border-[1.8px] border-[var(--echo-border)] bg-[var(--tint-sky)] capitalize">
                  {heroTab}
                </span>
              }
            >
              <div className="flex flex-wrap items-center justify-center gap-2.5 mb-6">
                {(
                  [
                    { id: 'predict', label: 'Predict', icon: <BrainCircuit className="w-3.5 h-3.5" /> },
                    { id: 'simulate', label: 'Simulate', icon: <Boxes className="w-3.5 h-3.5" /> },
                    { id: 'repair', label: 'Repair', icon: <Wrench className="w-3.5 h-3.5" /> },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setHeroTab(tab.id)}
                    className={`echo-btn inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold cursor-pointer ${
                      heroTab === tab.id
                        ? 'bg-[var(--echo-accent)] text-[var(--echo-accent-text)]'
                        : 'bg-[var(--tint-sky)] text-[var(--echo-text)]'
                    }`}
                  >
                    {tab.icon}
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-col sm:flex-row items-center justify-between gap-4 py-2 mb-5">
                <EchoMascot mood={mascotConfig.mood} message={mascotConfig.msg} size={86} />
                <div className="text-center sm:text-right">
                  <div className="text-xs font-bold uppercase tracking-wider text-[var(--echo-muted)]">
                    Demo Cluster Status
                  </div>
                  <div className="font-display font-bold text-3xl text-[var(--echo-text)] tabular-nums">
                    {overview.servicesCount} services
                  </div>
                  <div className="text-xs text-[var(--echo-muted)]">Clearly labeled simulated telemetry</div>
                </div>
              </div>

              <SegmentedMeter label={mascotConfig.label} valuePct={mascotConfig.meter} tone={heroTab === 'repair' ? 'mint' : 'accent'} />

              <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                <EchoButton size="md" onClick={handleExploreDemo} disabled={enteringDemo}>
                  <Play className="w-3.5 h-3.5" /> Open Workspace
                </EchoButton>
                <EchoButton size="md" variant="secondary" onClick={() => setHeroTab('predict')}>
                  <RotateCcw className="w-3.5 h-3.5" /> Reset Preview
                </EchoButton>
              </div>
            </EchoWindow>

            {/* Bottom-left Settings Preview Window mirroring Screenshot 2 */}
            <EchoWindow
              title="Settings · Guardrail Policy"
              icon={<Wrench className="w-4 h-4" />}
              tint="sky"
              tilt="none"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div className="space-y-2">
                  <div className="flex justify-between text-xs font-bold">
                    <span>Anomaly Risk Alert</span>
                    <span className="font-mono tabular-nums">{sliderThreshold}%</span>
                  </div>
                  <input
                    type="range"
                    min={20}
                    max={95}
                    value={sliderThreshold}
                    onChange={(e) => setSliderThreshold(Number(e.target.value))}
                    className="echo-slider"
                    aria-label="Anomaly risk alert threshold preview"
                  />
                </div>
                <div className="space-y-2">
                  <div className="flex justify-between text-xs font-bold">
                    <span>DB Pool Timeout</span>
                    <span className="font-mono tabular-nums">{(sliderTimeout / 10).toFixed(1)}s</span>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={60}
                    value={sliderTimeout}
                    onChange={(e) => setSliderTimeout(Number(e.target.value))}
                    className="echo-slider"
                    aria-label="Database timeout preview"
                  />
                </div>
                <div className="space-y-2">
                  <div className="flex justify-between text-xs font-bold">
                    <span>Sandbox Time Limit</span>
                    <span className="font-mono tabular-nums">{(sliderSandbox / 10).toFixed(1)}s</span>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={30}
                    value={sliderSandbox}
                    onChange={(e) => setSliderSandbox(Number(e.target.value))}
                    className="echo-slider"
                    aria-label="Sandbox time limit preview"
                  />
                </div>
                <div className="flex items-end">
                  <span className="text-xs font-semibold text-[var(--echo-text)] bg-[var(--echo-card)] border-2 border-[var(--echo-border)] rounded-xl px-3 py-2 w-full text-center">
                    Human approval required before deploy
                  </span>
                </div>
              </div>
            </EchoWindow>
          </div>

          {/* Right Column Windows mirroring Quest Log + Status Logbook */}
          <div className="lg:col-span-5 space-y-6">
            <EchoWindow
              title="Recovery Queue"
              subtitle="sandbox demo"
              icon={<Sparkles className="w-4 h-4" />}
              tint="mint"
              tilt="right"
            >
              <div className="space-y-2.5">
                {[
                  { title: 'Isolation Forest scan ready', meta: 'Orders API · 30 samples' },
                  { title: 'Patch queued for human review', meta: 'src/services/orderRepository.ts' },
                  { title: 'Regression test approved', meta: 'Bounded LRU cache eviction' },
                ].map((item) => (
                  <div
                    key={item.title}
                    className="echo-window-sm bg-[var(--echo-card)] px-3.5 py-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[var(--echo-text)] truncate">{item.title}</div>
                      <div className="text-[11px] text-[var(--echo-muted)] truncate">{item.meta}</div>
                    </div>
                    <CheckCircle2 className="w-4 h-4 text-[var(--echo-success)] shrink-0" />
                  </div>
                ))}
              </div>
            </EchoWindow>

            <EchoWindow
              title="Status · Logbook"
              subtitle="demo workspace"
              icon={<Activity className="w-4 h-4" />}
              tint="butter"
              tilt="none"
            >
              <div className="grid grid-cols-2 gap-3 mb-4">
                <PastelKpiTile
                  label="Projects"
                  value={overview.projectsCount}
                  subtext="tracked clusters"
                  tone="blush"
                />
                <PastelKpiTile
                  label="Services"
                  value={overview.servicesCount}
                  subtext="digital twin nodes"
                  tone="sky"
                />
                <PastelKpiTile
                  label="Resolved"
                  value={overview.resolvedIncidentsCount}
                  subtext="learned incidents"
                  tone="lavender"
                />
                <PastelKpiTile
                  label="Tests"
                  value={overview.approvedTestsCount}
                  subtext="sandbox approved"
                  tone="mint"
                />
              </div>
              <div className="echo-window-sm bg-[var(--echo-card)] p-3 flex items-end justify-between gap-2 h-20">
                {[38, 62, 48, 82, 54, 70, 91].map((h, i) => (
                  <div key={i} className="flex-1 flex flex-col items-center gap-1 h-full justify-end">
                    <div
                      className="w-full rounded-t-md border-[1.5px] border-[var(--echo-border)]"
                      style={{
                        height: `${h}%`,
                        backgroundColor: i === 6 ? 'var(--echo-accent)' : 'var(--tint-sky)',
                      }}
                    />
                    <span className="text-[9px] font-bold text-[var(--echo-muted)]">
                      {['M', 'T', 'W', 'T', 'F', 'S', 'S'][i]}
                    </span>
                  </div>
                ))}
              </div>
            </EchoWindow>
          </div>
        </div>

        {/* Three Signature Feature Cards mirroring bottom 3 cards of Screenshot 2 */}
        <div id="features" className="grid grid-cols-1 md:grid-cols-3 gap-5 mt-12">
          {[
            {
              icon: <BrainCircuit className="w-5 h-5" />,
              title: 'Before-the-Bug Predictor',
              body: 'Scores live CPU, RAM, latency, and error telemetry using an Isolation Forest + EWMA trend engine with transparent uncertainty ranges.',
              tint: 'bg-[var(--echo-card)]',
            },
            {
              icon: <Boxes className="w-5 h-5" />,
              title: 'Digital Twin Simulator',
              body: 'Rehearse DB outages, latency spikes, and cache stampedes on a virtual dependency graph to measure blast radius before production feels it.',
              tint: 'bg-[var(--echo-card)]',
            },
            {
              icon: <Sparkles className="w-5 h-5" />,
              title: 'Self-Learning Test Creator',
              body: 'Turns resolved incidents into reproducible regression tests, validates them inside an isolated VM sandbox, and promotes approved checks.',
              tint: 'bg-[var(--echo-card)]',
            },
          ].map((feat) => (
            <div key={feat.title} className={`echo-window p-5 ${feat.tint}`}>
              <div className="w-10 h-10 rounded-xl border-2 border-[var(--echo-border)] bg-[var(--tint-blush)] flex items-center justify-center mb-3 text-[var(--echo-text)]">
                {feat.icon}
              </div>
              <h3 className="font-display font-bold text-base text-[var(--echo-text)]">{feat.title}</h3>
              <p className="text-xs text-[var(--echo-muted)] mt-1.5 leading-relaxed">{feat.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Workflow Section */}
      <section id="workflow" className="max-w-7xl mx-auto px-4 sm:px-6 py-12">
        <EchoWindow title="How Project Echo Works" subtitle="5-stage closed loop" tint="lavender">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            {[
              { step: '01', name: 'Predict', desc: 'Collect live WebSocket telemetry and flag statistical anomalies early.' },
              { step: '02', name: 'Simulate', desc: 'Stress-test virtual service dependencies to map cascading risk.' },
              { step: '03', name: 'Diagnose', desc: 'Correlate logs, metrics, and traces with Gemini AI or labeled heuristics.' },
              { step: '04', name: 'Repair', desc: 'Generate reviewable code patches and validate them inside a sandbox.' },
              { step: '05', name: 'Learn', desc: 'Convert resolved incidents into approved regression suite checks.' },
            ].map((s) => (
              <div key={s.step} className="echo-window-sm bg-[var(--echo-card)] p-4">
                <span className="font-display font-bold text-xl text-[var(--echo-accent)]">{s.step}</span>
                <h4 className="font-display font-bold text-sm mt-1">{s.name}</h4>
                <p className="text-xs text-[var(--echo-muted)] mt-1 leading-relaxed">{s.desc}</p>
              </div>
            ))}
          </div>
          <div className="mt-5 pt-4 border-t-2 border-[var(--echo-border-soft)] grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="echo-window-sm bg-[var(--echo-card)] p-3.5">
              <div className="font-display font-bold text-[var(--echo-text)]">Observe (Projects · GitHub · Monitoring · Incidents · Logs)</div>
              <p className="text-[var(--echo-muted)] mt-1 leading-relaxed">
                Pick a project, link your GitHub repository, track health metrics, inspect scan logs, and manage issues scoped strictly to that repo.
              </p>
            </div>
            <div className="echo-window-sm bg-[var(--echo-card)] p-3.5">
              <div className="font-display font-bold text-[var(--echo-text)]">AI &amp; Simulate (Predictor · Digital Twin · RCA · Code Fixer)</div>
              <p className="text-[var(--echo-muted)] mt-1 leading-relaxed">
                Forecast failure risk, rehearse virtual outages, scan real repository code for root causes, and draft reviewable before/after patches.
              </p>
            </div>
            <div className="echo-window-sm bg-[var(--echo-card)] p-3.5">
              <div className="font-display font-bold text-[var(--echo-text)]">Verify &amp; Ship (Test Creator · Sandbox · Deploys · Analytics)</div>
              <p className="text-[var(--echo-muted)] mt-1 leading-relaxed">
                Generate regression checks, run them safely with zero network access, approve patches before release, and track reliability over time.
              </p>
            </div>
          </div>
        </EchoWindow>
      </section>

      {/* Architecture + Tech Stack + Security */}
      <section id="architecture" className="max-w-7xl mx-auto px-4 sm:px-6 pb-16 grid grid-cols-1 lg:grid-cols-2 gap-6">
        <EchoWindow title="Architecture & Stack" icon={<GitBranch className="w-4 h-4" />} tint="sky">
          <div className="space-y-3 text-xs text-[var(--echo-text)] leading-relaxed">
            <div className="echo-window-sm bg-[var(--echo-card)] p-3 font-mono text-[11px] overflow-x-auto">
              React + TypeScript SPA (17 Pages) ⇄ REST + WebSocket API<br />
              Express / FastAPI-Blueprint Core ⇄ Persistent DB Store<br />
              ├─ Isolation Forest + EWMA Predictor<br />
              ├─ Virtual Digital Twin Graph Engine<br />
              ├─ Gemini API (Interactions) w/ Labeled Fallback<br />
              └─ Isolated Sandbox Test Runner &amp; GitHub Adapter
            </div>
            <p className="text-[var(--echo-muted)]">
              Includes Docker Compose, GitHub Actions CI, PostgreSQL/FastAPI reference architecture, and full audit
              logging. All simulated telemetry and fallback analyses are explicitly labeled.
            </p>
          </div>
        </EchoWindow>

        <div id="security">
          <EchoWindow title="Security & Reliability" icon={<ShieldCheck className="w-4 h-4" />} tint="mint">
            <ul className="space-y-2.5 text-xs text-[var(--echo-text)]">
              {[
                'Salted scrypt password hashing and HMAC-signed HttpOnly session cookies.',
                'Mandatory human approval gate before any code patch is merged or deployed.',
                'Sandboxed test runner blocks require, fs, process, network, and secrets.',
                'Server-side secret handling — API keys are never sent to the browser.',
                'Role-based authorization, sliding-window rate limiting, and audit trails.',
              ].map((line) => (
                <li key={line} className="flex items-start gap-2">
                  <Lock className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[var(--echo-success)]" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </EchoWindow>
        </div>
      </section>

      <footer className="border-t-[2.5px] border-[var(--echo-border)] bg-[var(--echo-sidebar)] py-6 px-4 sm:px-6">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[var(--echo-muted)]">
          <span>Project Echo — Predict. Simulate. Diagnose. Repair. Learn.</span>
          <div className="flex items-center gap-4 font-semibold">
            <Link to="/auth" className="hover:text-[var(--echo-text)]">
              Sign In
            </Link>
            <Link to="/dashboard" className="hover:text-[var(--echo-text)]">
              Dashboard
            </Link>
            <button type="button" onClick={handleExploreDemo} disabled={enteringDemo} className="hover:text-[var(--echo-text)] cursor-pointer disabled:opacity-50">
              {enteringDemo ? 'Opening Demo...' : 'Explore Demo'}
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
