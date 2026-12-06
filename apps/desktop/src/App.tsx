import { GeminiDockSettingsSchema, type Project } from '@hs/protocol';
import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { lazy, Suspense, useEffect } from 'react';
import { CommandPalette } from './components/CommandPalette';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { StatusBanner } from './components/StatusBanner';
import {
  coreCall,
  getCoreStatus,
  subscribeCoreNotification,
  subscribeCoreStatus,
} from './lib/core';
import { type Locale, translate } from './lib/i18n';
import { type ThemeMode, useUiStore } from './store/ui';
import { DispatcherView } from './views/dispatcher';
import { OverviewView } from './views/overview';
import { PromptLabView } from './views/promptlab';
import { RoutingView } from './views/routing';
import { SessionsView } from './views/sessions';
import { TasksView } from './views/tasks';

const ExplorerView = lazy(() => import('./views/explorer'));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function DesktopShell() {
  const qc = useQueryClient();
  const activeView = useUiStore((s) => s.activeView);
  const coreStatus = useUiStore((s) => s.coreStatus);
  const setCoreStatus = useUiStore((s) => s.setCoreStatus);
  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  const locale = useUiStore((s) => s.locale);
  const setLocale = useUiStore((s) => s.setLocale);
  const setActiveProjectId = useUiStore((s) => s.setActiveProjectId);
  const setGeminiDock = useUiStore((s) => s.setGeminiDock);

  // Apply theme to document element.
  useEffect(() => {
    const root = document.documentElement;
    const effectiveDark =
      theme === 'dark' ||
      (theme === 'system' &&
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);
    root.classList.toggle('dark', effectiveDark);
    root.classList.toggle('light', !effectiveDark);
  }, [theme]);

  // Subscribe to core://status and core://notification events from the Rust shell.
  useEffect(() => {
    let active = true;
    let unlistenStatus: (() => void) | undefined;
    let unlistenNotification: (() => void) | undefined;

    void getCoreStatus().then((status) => {
      if (active) {
        setCoreStatus(status);
      }
    });

    void subscribeCoreStatus((status) => {
      if (active) {
        setCoreStatus(status);
      }
    }).then((unlisten) => {
      if (active) {
        unlistenStatus = unlisten;
      } else {
        unlisten();
      }
    });

    void subscribeCoreNotification((notification) => {
      if (!active) {
        return;
      }
      if (notification.method === 'quota.updated') {
        void qc.invalidateQueries({ queryKey: ['quota'] });
      } else if (notification.method === 'policy.updated') {
        void qc.invalidateQueries({ queryKey: ['routing'] });
      } else if (notification.method === 'core.status') {
        setCoreStatus(notification.params);
      }
    }).then((unlisten) => {
      if (active) {
        unlistenNotification = unlisten;
      } else {
        unlisten();
      }
    });

    return () => {
      active = false;
      unlistenStatus?.();
      unlistenNotification?.();
    };
  }, [qc, setCoreStatus]);

  const isCoreReady = coreStatus.state === 'ready';

  // Hydrate persisted settings once core is ready.
  useEffect(() => {
    if (!isCoreReady) {
      return;
    }
    let cancelled = false;
    void Promise.allSettled([
      coreCall('settings.get', { key: 'theme' }),
      coreCall('settings.get', { key: 'locale' }),
      coreCall('settings.get', { key: 'active_project_id' }),
      coreCall('settings.get', { key: 'gemini_dock' }),
    ]).then(([themeRes, localeRes, projectRes, dockRes]) => {
      if (cancelled) {
        return;
      }
      if (
        themeRes.status === 'fulfilled' &&
        (themeRes.value === 'dark' || themeRes.value === 'light' || themeRes.value === 'system')
      ) {
        setTheme(themeRes.value as ThemeMode);
      }
      if (
        localeRes.status === 'fulfilled' &&
        (localeRes.value === 'pt-BR' || localeRes.value === 'en')
      ) {
        setLocale(localeRes.value as Locale);
      }
      if (projectRes.status === 'fulfilled' && typeof projectRes.value === 'string') {
        setActiveProjectId(projectRes.value);
      }
      if (dockRes.status === 'fulfilled' && dockRes.value !== null && dockRes.value !== undefined) {
        const parsed = GeminiDockSettingsSchema.safeParse(dockRes.value);
        if (parsed.success) {
          setGeminiDock(parsed.data);
        }
      }
    });

    return () => {
      cancelled = true;
    };
  }, [isCoreReady, setActiveProjectId, setGeminiDock, setLocale, setTheme]);

  const projectsQuery = useQuery<Project[]>({
    queryKey: ['projects'],
    queryFn: () => coreCall('projects.list', {}),
    enabled: isCoreReady,
    initialData: [],
  });

  const setActiveProjectMutation = useMutation({
    mutationFn: (id: string) => coreCall('projects.setActive', { id }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['projects'] });
    },
  });

  const renderActiveView = () => {
    switch (activeView) {
      case 'overview':
        return <OverviewView projects={projectsQuery.data} />;
      case 'dispatcher':
        return <DispatcherView />;
      case 'explorer':
        return (
          <Suspense
            fallback={
              <div className="p-6 text-xs text-slate-400">
                {translate(locale, 'explorer.loadingFiles')}
              </div>
            }
          >
            <ExplorerView projects={projectsQuery.data} />
          </Suspense>
        );
      case 'tasks':
        return <TasksView />;
      case 'routing':
        return <RoutingView />;
      case 'promptlab':
        return <PromptLabView />;
      case 'sessions':
        return <SessionsView />;
    }
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
      <StatusBanner />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar
          projects={projectsQuery.data}
          onSelectProject={(projectId) => setActiveProjectMutation.mutate(projectId)}
        />
        <main className="min-w-0 flex-1 overflow-y-auto bg-slate-950">{renderActiveView()}</main>
      </div>
      <CommandPalette />
      <SettingsModal />
    </div>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <DesktopShell />
    </QueryClientProvider>
  );
}

export default App;
