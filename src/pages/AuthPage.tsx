import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, KeyRound, LogIn, UserPlus } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { api, extractErrorMessage } from '../services/api';
import { EchoWindow } from '../components/EchoWindow';
import { EchoMascot } from '../components/EchoMascot';
import { EchoButton, SourceBanner } from '../components/EchoUI';
import { GitHubOAuthButton } from '../components/GitHubOAuthButton';
import { EchoBrandMark, MoodThemeBar } from '../components/MoodThemeBar';

type AuthMode = 'login' | 'register' | 'forgot' | 'reset';

export function AuthPage() {
  const { login, register, loginDemo, refreshUser } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState<AuthMode>('login');
  const [name, setName] = useState('');
  const [team, setTeam] = useState('Platform Engineering');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      if (mode === 'login') {
        await login(email, password);
        navigate('/dashboard');
      } else if (mode === 'register') {
        await register({ name, email, password, team });
        navigate('/dashboard');
      } else if (mode === 'forgot') {
        const res = await api.post<{ message: string; demoResetToken?: string }>('/auth/forgot-password', { email });
        setNotice(
          res.data.demoResetToken
            ? `${res.data.message} Token: ${res.data.demoResetToken}`
            : res.data.message
        );
        if (res.data.demoResetToken) {
          setResetToken(res.data.demoResetToken);
          setMode('reset');
        }
      } else if (mode === 'reset') {
        const res = await api.post<{ message: string }>('/auth/reset-password', {
          email,
          token: resetToken,
          newPassword,
        });
        setNotice(res.data.message);
        setMode('login');
      }
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDemo = async () => {
    setError('');
    setBusy(true);
    try {
      await loginDemo();
      navigate('/dashboard');
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen echo-canvas echo-confetti-bg flex flex-col">
      <header className="px-4 sm:px-6 py-4 flex items-center justify-between max-w-6xl w-full mx-auto">
        <Link to="/">
          <EchoBrandMark />
        </Link>
        <MoodThemeBar />
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-8">
        <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          <div className="lg:col-span-5 space-y-5 text-center lg:text-left">
            <EchoMascot
              mood={mode === 'register' ? 'happy' : mode === 'forgot' || mode === 'reset' ? 'thinking' : 'focus'}
              message="Passwords are hashed with salted scrypt. Sessions use HMAC-signed HttpOnly cookies."
              size={84}
            />
            <h1 className="font-display font-bold text-3xl text-[var(--echo-text)]">
              Welcome back to Project Echo
            </h1>
            <p className="text-sm text-[var(--echo-muted)] leading-relaxed">
              Sign in to monitor your services, run digital twin simulations, analyze incidents with AI, and approve
              sandbox-verified fixes.
            </p>
            <div className="space-y-2">
              <EchoButton variant="mint" onClick={handleDemo} disabled={busy} className="w-full sm:w-auto">
                Enter Demo Workspace (alex@projectecho.dev)
              </EchoButton>
              <div className="text-[11px] text-[var(--echo-muted)]">
                Pre-seeded sandbox account with simulated telemetry &amp; incidents.
              </div>
            </div>
          </div>

          <div className="lg:col-span-7">
            <EchoWindow
              title={
                mode === 'login'
                  ? 'Sign In'
                  : mode === 'register'
                  ? 'Create Engineer Account'
                  : mode === 'forgot'
                  ? 'Forgot Password'
                  : 'Reset Password'
              }
              icon={<KeyRound className="w-4 h-4" />}
              tint="default"
            >
              <div className="flex items-center gap-2 mb-5">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError('');
                    setNotice('');
                  }}
                  className={`echo-btn px-3.5 py-1.5 text-xs font-bold cursor-pointer ${
                    mode === 'login' ? 'bg-[var(--echo-accent)] text-[var(--echo-accent-text)]' : 'bg-[var(--echo-elevated)]'
                  }`}
                >
                  Login
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setError('');
                    setNotice('');
                  }}
                  className={`echo-btn px-3.5 py-1.5 text-xs font-bold cursor-pointer ${
                    mode === 'register' ? 'bg-[var(--echo-accent)] text-[var(--echo-accent-text)]' : 'bg-[var(--echo-elevated)]'
                  }`}
                >
                  Sign Up
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('forgot');
                    setError('');
                    setNotice('');
                  }}
                  className={`echo-btn px-3.5 py-1.5 text-xs font-bold cursor-pointer ${
                    mode === 'forgot' || mode === 'reset'
                      ? 'bg-[var(--echo-accent)] text-[var(--echo-accent-text)]'
                      : 'bg-[var(--echo-elevated)]'
                  }`}
                >
                  Reset
                </button>
              </div>

              {error && (
                <div className="mb-4 px-3.5 py-2.5 rounded-xl border-2 border-[#dc5a72] bg-[var(--tint-blush)] text-xs font-semibold text-[var(--echo-text)]">
                  {error}
                </div>
              )}
              {notice && (
                <div className="mb-4 px-3.5 py-2.5 rounded-xl border-2 border-[var(--echo-success)] bg-[var(--tint-mint)] text-xs font-semibold text-[var(--echo-text)] break-all">
                  {notice}
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-3.5">
                {mode === 'register' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block space-y-1 text-xs font-semibold">
                      <span>Full name</span>
                      <input
                        type="text"
                        required
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Priya Nair"
                        className="echo-input w-full px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="block space-y-1 text-xs font-semibold">
                      <span>Team</span>
                      <input
                        type="text"
                        value={team}
                        onChange={(e) => setTeam(e.target.value)}
                        placeholder="Platform SRE"
                        className="echo-input w-full px-3 py-2 text-sm"
                      />
                    </label>
                  </div>
                )}

                <label className="block space-y-1 text-xs font-semibold">
                  <span>Email address</span>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@company.dev"
                    className="echo-input w-full px-3 py-2 text-sm"
                  />
                </label>

                {(mode === 'login' || mode === 'register') && (
                  <label className="block space-y-1 text-xs font-semibold">
                    <span>Password</span>
                    <div className="relative">
                      <input
                        type={showPw ? 'text' : 'password'}
                        required
                        minLength={mode === 'register' ? 8 : 1}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={mode === 'register' ? 'At least 8 characters' : 'Enter password'}
                        className="echo-input w-full px-3 py-2 pr-10 text-sm"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPw((s) => !s)}
                        aria-label={showPw ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--echo-muted)] hover:text-[var(--echo-text)] cursor-pointer"
                      >
                        {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </label>
                )}

                {mode === 'reset' && (
                  <>
                    <label className="block space-y-1 text-xs font-semibold">
                      <span>Reset token</span>
                      <input
                        type="text"
                        required
                        value={resetToken}
                        onChange={(e) => setResetToken(e.target.value)}
                        className="echo-input w-full px-3 py-2 text-xs font-mono"
                      />
                    </label>
                    <label className="block space-y-1 text-xs font-semibold">
                      <span>New password (8+ chars)</span>
                      <input
                        type={showPw ? 'text' : 'password'}
                        required
                        minLength={8}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        className="echo-input w-full px-3 py-2 text-sm"
                      />
                    </label>
                  </>
                )}

                <EchoButton type="submit" disabled={busy} className="w-full mt-2">
                  {mode === 'login' ? (
                    <>
                      <LogIn className="w-4 h-4" /> {busy ? 'Signing in...' : 'Sign In'}
                    </>
                  ) : mode === 'register' ? (
                    <>
                      <UserPlus className="w-4 h-4" /> {busy ? 'Creating account...' : 'Create Account'}
                    </>
                  ) : mode === 'forgot' ? (
                    busy ? 'Generating token...' : 'Request Reset Token'
                  ) : (
                    busy ? 'Updating password...' : 'Update Password'
                  )}
                </EchoButton>
              </form>

              <div className="mt-5 pt-4 border-t-2 border-[var(--echo-border-soft)] space-y-3">
                <SourceBanner
                  title="GitHub OAuth"
                  detail="Uses server-side GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET stored in Settings > Secrets. Opens GitHub directly in a secure popup."
                />
                <GitHubOAuthButton
                  label="Continue with GitHub"
                  className="w-full"
                  onSuccess={async () => {
                    try {
                      localStorage.removeItem('echo_token');
                    } catch {
                      // ignore
                    }
                    await refreshUser();
                    navigate('/dashboard');
                  }}
                  onError={(msg) => setError(msg)}
                />
              </div>
            </EchoWindow>
          </div>
        </div>
      </main>
    </div>
  );
}
