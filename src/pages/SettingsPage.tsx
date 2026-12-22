import { useEffect, useState, type FormEvent } from 'react';
import { Bell, Lock, Settings, ShieldCheck, Users } from 'lucide-react';
import { AppShell } from '../layouts/AppShell';
import { EchoWindow } from '../components/EchoWindow';
import { EchoButton } from '../components/EchoUI';
import { MoodThemeBar } from '../components/MoodThemeBar';
import { useAuth } from '../contexts/AuthContext';
import { useProjects } from '../contexts/ProjectContext';
import { useTheme } from '../contexts/ThemeContext';
import { api, extractErrorMessage } from '../services/api';
import type { AuditLogEntry, PublicUser } from '../types/echo';

interface SettingsPayload {
  user: PublicUser | null;
  team: PublicUser[];
  auditLogs: AuditLogEntry[];
  integrations: {
    geminiConfigured: boolean;
    githubConfigured: boolean;
    dockerConfig: string;
    awsRegion: string;
  };
}

export function SettingsPage() {
  const { refreshUser } = useAuth();
  const { activeProject } = useProjects();
  const { mode, mood } = useTheme();
  const [payload, setPayload] = useState<SettingsPayload | null>(null);
  const [name, setName] = useState('');
  const [team, setTeam] = useState('');
  const [emailAlerts, setEmailAlerts] = useState(true);
  const [criticalPush, setCriticalPush] = useState(true);
  const [weeklyDigest, setWeeklyDigest] = useState(true);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .get<SettingsPayload>('/settings')
      .then((res) => {
        setPayload(res.data);
        if (res.data.user) {
          setName(res.data.user.name);
          setTeam(res.data.user.team);
          setEmailAlerts(res.data.user.preferences.emailAlerts);
          setCriticalPush(res.data.user.preferences.criticalPush);
          setWeeklyDigest(res.data.user.preferences.weeklyDigest);
        }
      })
      .catch(() => {
        setError('Unable to load settings right now. Please refresh.');
      });
  }, []);

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (savingProfile) return;
    setSavingProfile(true);
    setNotice('');
    setError('');
    try {
      await api.patch('/settings/profile', {
        name: name.trim(),
        team: team.trim(),
        preferences: { theme: mode, mood, emailAlerts, criticalPush, weeklyDigest },
      });
      await refreshUser();
      setNotice('Profile and preferences saved.');
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSavingProfile(false);
    }
  };

  const changePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (savingPassword) return;
    setSavingPassword(true);
    setNotice('');
    setError('');
    try {
      const res = await api.post<{ message: string }>('/settings/password', { currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setNotice(res.data.message);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <AppShell
      title="Settings & Integrations"
      subtitle="Account profile, theme moods, notifications, security, integration status, and audit logs"
    >
      {notice && <div className="echo-window-sm bg-[var(--tint-mint)] px-4 py-2.5 text-xs font-semibold">{notice}</div>}
      {error && <div className="echo-window-sm bg-[var(--tint-blush)] px-4 py-2.5 text-xs font-semibold text-[#dc5a72]">{error}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <EchoWindow title="Profile & Preferences" icon={<Settings className="w-4 h-4" />} tint="lavender" className="lg:col-span-6">
          <form onSubmit={saveProfile} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block text-xs font-semibold space-y-1">
                <span>Full name</span>
                <input required minLength={2} value={name} onChange={(e) => setName(e.target.value)} className="echo-input w-full px-3 py-2 text-sm" />
              </label>
              <label className="block text-xs font-semibold space-y-1">
                <span>Team</span>
                <input value={team} onChange={(e) => setTeam(e.target.value)} className="echo-input w-full px-3 py-2 text-sm" />
              </label>
            </div>

            <div className="echo-window-sm bg-[var(--echo-card)] p-3 flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-bold">Theme &amp; Mood Palette</div>
                <div className="text-[11px] text-[var(--echo-muted)] capitalize">Mode: {mode} · Mood: {mood}</div>
              </div>
              <MoodThemeBar />
            </div>

            <div className="space-y-2 text-xs font-semibold">
              <div className="flex items-center gap-1.5 text-[var(--echo-muted)] uppercase text-[10px]">
                <Bell className="w-3.5 h-3.5" /> Notifications
              </div>
              {[
                { label: 'Email alerts on elevated risk', checked: emailAlerts, set: setEmailAlerts },
                { label: 'Critical incident push alerts', checked: criticalPush, set: setCriticalPush },
                { label: 'Weekly reliability digest', checked: weeklyDigest, set: setWeeklyDigest },
              ].map((item) => (
                <label key={item.label} className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={item.checked} onChange={(e) => item.set(e.target.checked)} className="w-4 h-4 accent-[var(--echo-accent)]" />
                  <span>{item.label}</span>
                </label>
              ))}
            </div>

            <EchoButton type="submit" disabled={savingProfile}>
              {savingProfile ? 'Saving...' : 'Save Preferences'}
            </EchoButton>
          </form>
        </EchoWindow>

        <div className="lg:col-span-6 space-y-5">
          <EchoWindow title="Security & Password" icon={<Lock className="w-4 h-4" />} tint="blush">
            <form onSubmit={changePassword} className="space-y-3">
              <label className="block text-xs font-semibold space-y-1">
                <span>Current password</span>
                <input type="password" required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className="echo-input w-full px-3 py-2 text-sm" />
              </label>
              <label className="block text-xs font-semibold space-y-1">
                <span>New password (8+ chars)</span>
                <input type="password" required minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="echo-input w-full px-3 py-2 text-sm" />
              </label>
              <EchoButton type="submit" variant="secondary" disabled={savingPassword}>
                {savingPassword ? 'Updating...' : 'Update Password'}
              </EchoButton>
            </form>
          </EchoWindow>

          <EchoWindow title="Server Integrations Status" icon={<ShieldCheck className="w-4 h-4" />} tint="sky">
            <div className="space-y-2 text-xs">
              <div className="flex justify-between py-1 border-b border-[var(--echo-border-soft)]">
                <span className="font-semibold">Gemini AI Service</span>
                <span className={payload?.integrations.geminiConfigured ? 'text-[var(--echo-success)] font-bold' : 'text-[var(--echo-warning)] font-bold'}>
                  {payload?.integrations.geminiConfigured ? 'Configured (server-side)' : 'Fallback mode (no key)'}
                </span>
              </div>
              <div className="flex justify-between py-1 border-b border-[var(--echo-border-soft)]">
                <span className="font-semibold">GitHub API Token</span>
                <span className={payload?.integrations.githubConfigured ? 'text-[var(--echo-success)] font-bold' : 'text-[var(--echo-warning)] font-bold'}>
                  {payload?.integrations.githubConfigured ? 'Connected' : 'Demo sandbox mode'}
                </span>
              </div>
              <div className="flex justify-between py-1 border-b border-[var(--echo-border-soft)] gap-2">
                <span className="font-semibold">Active Project Repo</span>
                <span className="font-mono text-right truncate">
                  {activeProject?.repoFullName
                    ? `${activeProject.repoFullName} (${activeProject.repoBranch || 'main'})`
                    : 'Not linked yet'}
                </span>
              </div>
              <div className="flex justify-between py-1 border-b border-[var(--echo-border-soft)]">
                <span className="font-semibold">Docker Blueprint</span>
                <span className="text-[var(--echo-muted)]">{payload?.integrations.dockerConfig}</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="font-semibold">AWS Region</span>
                <span className="font-mono">{payload?.integrations.awsRegion || 'us-east-1'}</span>
              </div>
              <p className="text-[11px] text-[var(--echo-muted)] pt-1">
                All secret keys are read exclusively from server environment variables and never exposed to the browser.
              </p>
            </div>
          </EchoWindow>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <EchoWindow title="Team Roster" icon={<Users className="w-4 h-4" />} tint="mint" className="lg:col-span-5">
          <div className="space-y-2">
            {(payload?.team || []).map((member) => (
              <div key={member.id} className="echo-window-sm bg-[var(--echo-card)] px-3.5 py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-bold truncate">{member.name}</div>
                  <div className="text-[11px] text-[var(--echo-muted)] truncate">{member.email}</div>
                </div>
                <span className="text-[11px] font-semibold capitalize shrink-0">{member.role}</span>
              </div>
            ))}
          </div>
        </EchoWindow>

        <EchoWindow title="Audit Logs" subtitle={`${payload?.auditLogs.length || 0} recent events`} className="lg:col-span-7">
          <div className="overflow-x-auto max-h-[260px]">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--echo-border-soft)] text-[var(--echo-muted)]">
                  <th className="py-1.5 pr-2">Time</th>
                  <th className="py-1.5 px-2">Actor</th>
                  <th className="py-1.5 px-2">Action</th>
                  <th className="py-1.5 pl-2">Detail</th>
                </tr>
              </thead>
              <tbody>
                {(payload?.auditLogs || []).map((a) => (
                  <tr key={a.id} className="border-b border-[var(--echo-border-soft)]/50">
                    <td className="py-1.5 pr-2 font-mono text-[10px] tabular-nums whitespace-nowrap">
                      {new Date(a.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </td>
                    <td className="py-1.5 px-2 whitespace-nowrap font-semibold">{a.actor}</td>
                    <td className="py-1.5 px-2 font-mono text-[10px] whitespace-nowrap">{a.action}</td>
                    <td className="py-1.5 pl-2 text-[var(--echo-muted)] truncate max-w-[260px]">{a.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </EchoWindow>
      </div>
    </AppShell>
  );
}
