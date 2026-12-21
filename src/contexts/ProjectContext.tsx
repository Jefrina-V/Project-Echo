import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from '../services/api';
import { useAuth } from './AuthContext';
import type { Project } from '../types/echo';

interface ProjectContextValue {
  projects: Project[];
  activeProjectId: string;
  activeProject: Project | null;
  setActiveProjectId: (id: string) => void;
  refreshProjects: () => Promise<void>;
  loadingProjects: boolean;
}

const ProjectContext = createContext<ProjectContextValue | null>(null);

export function ProjectProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectIdState] = useState<string>(() => {
    try {
      return localStorage.getItem('echo_active_project') || '';
    } catch {
      return '';
    }
  });
  const [loadingProjects, setLoadingProjects] = useState(false);

  const refreshProjects = useCallback(async () => {
    if (!user) {
      setProjects([]);
      return;
    }
    setLoadingProjects(true);
    try {
      const res = await api.get<{ projects: Project[] }>('/projects');
      const list = res.data.projects || [];
      setProjects(list);
      if (list.length > 0) {
        setActiveProjectIdState((cur) => {
          const valid = list.some((p) => p.id === cur);
          const next = valid ? cur : list[0].id;
          try {
            localStorage.setItem('echo_active_project', next);
          } catch {
            // ignore
          }
          return next;
        });
      }
    } finally {
      setLoadingProjects(false);
    }
  }, [user]);

  useEffect(() => {
    void refreshProjects();
  }, [refreshProjects]);

  const setActiveProjectId = (id: string) => {
    setActiveProjectIdState(id);
    try {
      localStorage.setItem('echo_active_project', id);
    } catch {
      // ignore
    }
  };

  const activeProject = projects.find((p) => p.id === activeProjectId) || projects[0] || null;

  return (
    <ProjectContext.Provider
      value={{
        projects,
        activeProjectId: activeProject?.id || activeProjectId,
        activeProject,
        setActiveProjectId,
        refreshProjects,
        loadingProjects,
      }}
    >
      {children}
    </ProjectContext.Provider>
  );
}

export function useProjects(): ProjectContextValue {
  const ctx = useContext(ProjectContext);
  if (!ctx) throw new Error('useProjects must be used inside ProjectProvider');
  return ctx;
}
