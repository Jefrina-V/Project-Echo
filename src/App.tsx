import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ThemeProvider } from './contexts/ThemeContext';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ProjectProvider } from './contexts/ProjectContext';

import { LandingPage } from './pages/LandingPage';
import { AuthPage } from './pages/AuthPage';
import { DashboardPage } from './pages/DashboardPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { GitHubPage } from './pages/GitHubPage';
import { MonitoringPage } from './pages/MonitoringPage';
import { IncidentsPage } from './pages/IncidentsPage';
import { LogsPage } from './pages/LogsPage';
import { TimeMachinePage } from './pages/TimeMachinePage';
import { RcaPage } from './pages/RcaPage';
import { CodeFixPage } from './pages/CodeFixPage';
import { DigitalTwinPage } from './pages/DigitalTwinPage';
import { PredictionsPage } from './pages/PredictionsPage';
import { TestCreatorPage } from './pages/TestCreatorPage';
import { TestingPage } from './pages/TestingPage';
import { DeploymentsPage } from './pages/DeploymentsPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { SettingsPage } from './pages/SettingsPage';

function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen echo-canvas flex items-center justify-center p-6">
        <div className="echo-window px-6 py-4 text-sm font-semibold">Loading Project Echo...</div>
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/auth" replace />;
  }
  return <>{children}</>;
}

export default function App() {
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/project-echo')) {
    const nextPath = window.location.pathname === '/' ? '/project-echo' : `/project-echo${window.location.pathname}`;
    window.history.replaceState(null, '', `${nextPath}${window.location.search}${window.location.hash}`);
  }

  return (
    <ThemeProvider>
      <AuthProvider>
        <ProjectProvider>
          <BrowserRouter basename="/project-echo">
            <Routes>
              {/* Page 1: Landing */}
              <Route path="/" element={<LandingPage />} />
              {/* Page 2: Login / Signup */}
              <Route path="/auth" element={<AuthPage />} />

              {/* Pages 3–17: Authenticated Workspace */}
              <Route path="/dashboard" element={<ProtectedRoute><DashboardPage /></ProtectedRoute>} />
              <Route path="/projects" element={<ProtectedRoute><ProjectsPage /></ProtectedRoute>} />
              <Route path="/github" element={<ProtectedRoute><GitHubPage /></ProtectedRoute>} />
              <Route path="/monitoring" element={<ProtectedRoute><MonitoringPage /></ProtectedRoute>} />
              <Route path="/incidents" element={<ProtectedRoute><IncidentsPage /></ProtectedRoute>} />
              <Route path="/logs" element={<ProtectedRoute><LogsPage /></ProtectedRoute>} />
              <Route path="/time-machine" element={<ProtectedRoute><TimeMachinePage /></ProtectedRoute>} />
              <Route path="/rca" element={<ProtectedRoute><RcaPage /></ProtectedRoute>} />
              <Route path="/code-fix" element={<ProtectedRoute><CodeFixPage /></ProtectedRoute>} />
              <Route path="/digital-twin" element={<ProtectedRoute><DigitalTwinPage /></ProtectedRoute>} />
              <Route path="/predictions" element={<ProtectedRoute><PredictionsPage /></ProtectedRoute>} />
              <Route path="/test-creator" element={<ProtectedRoute><TestCreatorPage /></ProtectedRoute>} />
              <Route path="/testing" element={<ProtectedRoute><TestingPage /></ProtectedRoute>} />
              <Route path="/deployments" element={<ProtectedRoute><DeploymentsPage /></ProtectedRoute>} />
              <Route path="/analytics" element={<ProtectedRoute><AnalyticsPage /></ProtectedRoute>} />
              <Route path="/settings" element={<ProtectedRoute><SettingsPage /></ProtectedRoute>} />

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </BrowserRouter>
        </ProjectProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}
