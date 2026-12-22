import { useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Bot,
  Boxes,
  BrainCircuit,
  Code2,
  FlaskConical,
  FolderKanban,
  GitBranch,
  Github,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Rocket,
  ScrollText,
  Settings,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useProjects } from '../contexts/ProjectContext';
import { EchoBrandMark, MoodThemeBar } from '../components/MoodThemeBar';

interface NavGroup {
  label: string;
  items: Array<{ to: string; label: string; icon: ReactNode }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Overview',
    items: [
      { to: '/dashboard', label: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4" /> },
      { to: '/projects', label: 'Projects', icon: <FolderKanban className="w-4 h-4" /> },
      { to: '/github', label: 'GitHub Repos', icon: <GitBranch className="w-4 h-4" /> },
    ],
  },
  {
    label: 'Observe',
    items: [
      { to: '/monitoring', label: 'Live Monitoring', icon: <Activity className="w-4 h-4" /> },
      { to: '/incidents', label: 'Incidents', icon: <ShieldAlert className="w-4 h-4" /> },
      { to: '/logs', label: 'Log Explorer', icon: <ScrollText className="w-4 h-4" /> },
      { to: '/time-machine', label: 'Time Machine', icon: <History className="w-4 h-4" /> },
    ],
  },
  {
    label: 'AI & Simulate',
    items: [
      { to: '/predictions', label: 'Bug Predictor', icon: <BrainCircuit className="w-4 h-4" /> },
      { to: '/digital-twin', label: 'Digital Twin', icon: <Boxes className="w-4 h-4" /> },
      { to: '/rca', label: 'Root-Cause AI', icon: <Bot className="w-4 h-4" /> },
      { to: '/code-fix', label: 'Code Fixer', icon: <Code2 className="w-4 h-4" /> },
    ],
  },
  {
    label: 'Verify & Ship',
    items: [
      { to: '/test-creator', label: 'Test Creator', icon: <Sparkles className="w-4 h-4" /> },
      { to: '/testing', label: 'Sandbox Tests', icon: <FlaskConical className="w-4 h-4" /> },
      { to: '/deployments', label: 'Approvals & Deploys', icon: <Rocket className="w-4 h-4" /> },
      { to: '/analytics', label: 'Analytics', icon: <BarChart3 className="w-4 h-4" /> },
      { to: '/settings', label: 'Settings', icon: <Settings className="w-4 h-4" /> },
    ],
  },
];

export function AppShell({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { user, logout } = useAuth();
  const { projects, activeProject, activeProjectId, setActiveProjectId } = useProjects();
  const navigate = useNavigate();
  const location = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const showRepoStrip =
    location.pathname !== '/github' &&
    location.pathname !== '/incidents' &&
    location.pathname !== '/rca' &&
    location.pathname !== '/code-fix' &&
    location.pathname !== '/test-creator';

  const handleLogout = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await logout();
      navigate('/');
    } finally {
      setSigningOut(false);
    }
  };

  const renderNav = (onSelect?: () => void) => (
    <div className="flex flex-col h-full">
      <div className="px-4 py-4 border-b-2 border-[var(--echo-border)] flex items-center justify-between">
        <Link to="/" onClick={onSelect} className="focus:outline-none">
          <EchoBrandMark />
        </Link>
        {onSelect && (
          <button
            type="button"
            onClick={onSelect}
            aria-label="Close navigation menu"
            className="lg:hidden p-1.5 rounded-lg border-2 border-[var(--echo-border)] bg-[var(--echo-card)]"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto p-3 space-y-4">
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            <div className="px-2.5 mb-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--echo-muted)]">
              {group.label}
            </div>
            <div className="space-y-1">
              {group.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={onSelect}
                  className={({ isActive }) =>
                    `flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13px] font-semibold transition-all whitespace-nowrap ${
                      isActive
                        ? 'bg-[var(--echo-accent-soft)] text-[var(--echo-text)] border-2 border-[var(--echo-border)] shadow-[2px_2px_0_var(--echo-shadow-color)]'
                        : 'text-[var(--echo-muted)] hover:text-[var(--echo-text)] hover:bg-[var(--echo-elevated)] border-2 border-transparent'
                    }`
                  }
                >
                  <span className="shrink-0">{item.icon}</span>
                  <span className="truncate">{item.label}</span>
                </NavLink>
              ))}
            </div>
          </div>
        ))}
      </nav>

      <div className="p-3 border-t-2 border-[var(--echo-border)] bg-[var(--tint-lavender)]/40">
        {user && (
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-bold text-[var(--echo-text)] truncate">{user.name}</div>
              <div className="text-[11px] text-[var(--echo-muted)] capitalize truncate">
                {user.role} · {user.team}
              </div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              disabled={signingOut}
              title="Sign out"
              aria-label="Sign out"
              className="p-2 rounded-xl border-2 border-[var(--echo-border)] bg-[var(--echo-card)] hover:bg-[var(--tint-blush)] cursor-pointer shrink-0 disabled:opacity-50"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen echo-canvas echo-confetti-bg flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[252px] shrink-0 bg-[var(--echo-sidebar)] border-r-[2.5px] border-[var(--echo-border)] sticky top-0 h-screen">
        {renderNav()}
      </aside>

      {/* Mobile Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[264px] bg-[var(--echo-sidebar)] border-r-[2.5px] border-[var(--echo-border)] h-full shadow-xl">
            {renderNav(() => setDrawerOpen(false))}
          </div>
          <div className="flex-1 bg-black/40" onClick={() => setDrawerOpen(false)} />
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 bg-[var(--echo-sidebar)]/92 backdrop-blur-md border-b-[2.5px] border-[var(--echo-border)] px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded-xl border-2 border-[var(--echo-border)] bg-[var(--echo-card)] shrink-0"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <h1 className="font-display font-bold text-lg sm:text-xl text-[var(--echo-text)] truncate leading-tight">
                {title}
              </h1>
              {subtitle && (
                <p className="text-xs text-[var(--echo-muted)] truncate hidden sm:block">{subtitle}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {projects.length > 0 && (
              <select
                aria-label="Select active project"
                value={activeProjectId}
                onChange={(e) => setActiveProjectId(e.target.value)}
                className="echo-input px-2.5 sm:px-3 py-1.5 text-xs font-semibold max-w-[140px] sm:max-w-[200px] cursor-pointer"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            <MoodThemeBar compact />
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 py-6 max-w-[1400px] w-full mx-auto space-y-5">
          {showRepoStrip && (
            activeProject?.repoFullName ? (
              <div className="echo-window-sm bg-[var(--tint-sky)] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 font-semibold text-[var(--echo-text)] min-w-0">
                  <Github className="w-4 h-4 shrink-0" />
                  <span className="truncate">
                    Working with repo: <strong className="font-mono">{activeProject.repoFullName}</strong>{' '}
                    <span className="text-[var(--echo-muted)]">({activeProject.repoBranch || 'main'})</span>
                  </span>
                </div>
                <Link to="/github" className="font-bold text-[var(--echo-accent)] hover:underline shrink-0">
                  Manage Repo →
                </Link>
              </div>
            ) : activeProject ? (
              <div className="echo-window-sm bg-[var(--tint-butter)] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[var(--echo-text)]">
                  No GitHub repository linked to <strong>{activeProject.name}</strong> yet.
                </span>
                <Link to="/github" className="font-bold text-[var(--echo-accent)] underline shrink-0">
                  Connect GitHub Repo →
                </Link>
              </div>
            ) : null
          )}
          {actions && <div className="flex flex-wrap items-center justify-end gap-2.5">{actions}</div>}
          {children}
        </main>
      </div>
    </div>
  );
}
