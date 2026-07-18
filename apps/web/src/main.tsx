import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useNavigate,
  useSearch as useRouteSearch,
} from '@tanstack/react-router';
import './styles.css';
import { applyTheme } from './theme';
import { installShareFlush } from './lib/pwa';
import { useMe, useSaveUrl } from './queries';
import { ApiClientError } from './api';
import { Sidebar } from './components/Sidebar';
import { CommandPalette } from './components/CommandPalette';
import { Loading } from './components/States';
import { Library } from './pages/Library';
import { Login } from './pages/Login';
import { Reader } from './pages/Reader';
import { Settings } from './pages/Settings';

applyTheme();
installShareFlush();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false },
  },
});

function Shell(): React.ReactElement {
  const me = useMe();
  const navigate = useNavigate();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (me.isError && me.error instanceof ApiClientError && me.error.status === 401) {
      navigate({ to: '/login' });
    }
  }, [me.isError, me.error, navigate]);

  if (me.isLoading) return <Loading label="Loading Dogear…" />;
  if (me.isError) return <Loading label="Redirecting to sign-in…" />;

  return (
    <div className="flex h-screen bg-stone-50 text-stone-900 dark:bg-stone-950 dark:text-stone-100">
      <aside className="hidden w-60 shrink-0 border-r border-stone-200 bg-stone-100/60 dark:border-stone-800 dark:bg-stone-900/60 md:block">
        <Sidebar />
      </aside>
      {sidebarOpen ? (
        <div className="fixed inset-0 z-40 flex md:hidden" role="dialog" aria-modal="true">
          <div className="w-64 border-r border-stone-200 bg-stone-100 dark:border-stone-800 dark:bg-stone-900">
            <Sidebar onClose={() => setSidebarOpen(false)} />
          </div>
          <div className="flex-1 bg-black/40" onClick={() => setSidebarOpen(false)} />
        </div>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b border-stone-200 px-3 py-2 dark:border-stone-800 md:hidden">
          <button type="button" aria-label="Open menu" onClick={() => setSidebarOpen(true)} className="rounded p-1 text-stone-600 dark:text-stone-300">
            ☰
          </button>
          <span className="text-sm font-semibold">Dogear</span>
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="ml-auto rounded-md border border-stone-300 px-2 py-1 text-xs text-stone-500 dark:border-stone-600 dark:text-stone-400"
          >
            Search ⌘K
          </button>
        </div>
        <main className="min-h-0 flex-1 overflow-y-auto">
          <Outlet />
        </main>
      </div>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}

const rootRoute = createRootRoute({
  component: () => <Outlet />,
});

const loginRoute = createRoute({ getParentRoute: () => rootRoute, path: '/login', component: Login });

const shellRoute = createRoute({ getParentRoute: () => rootRoute, id: 'shell', component: Shell });

const inboxRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/',
  component: () => <Library view="inbox" />,
});
const archiveRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/archive',
  component: () => <Library view="archive" />,
});
const favoritesRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/favorites',
  component: () => <Library view="favorites" />,
});
const tagRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/tag/$name',
  component: function TagPage() {
    const { name } = tagRoute.useParams();
    return <Library view="inbox" tag={name} />;
  },
});
const settingsRoute = createRoute({ getParentRoute: () => shellRoute, path: '/settings', component: Settings });

const readerRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/read/$itemId',
  component: function ReaderPage() {
    const { itemId } = readerRoute.useParams();
    return <Reader itemId={Number(itemId)} />;
  },
});

const saveRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/save',
  validateSearch: (search: Record<string, unknown>) => ({ url: typeof search.url === 'string' ? search.url : '' }),
  component: function SavePage() {
    const { url } = useRouteSearch({ from: saveRoute.id });
    const save = useSaveUrl();
    const navigate = useNavigate();
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
      if (!url) return;
      save
        .mutateAsync(url)
        .then((res) => navigate({ to: '/read/$itemId', params: { itemId: String(res.itemId) } }))
        .catch((err: unknown) => setError(err instanceof ApiClientError ? err.message : 'Save failed'));
    }, [url]);
    if (!url) return <div className="p-8 text-sm">No URL provided.</div>;
    if (error)
      return (
        <div className="p-8 text-sm" role="alert">
          Could not save: {error}
        </div>
      );
    return <Loading label={`Saving ${url}…`} />;
  },
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  shellRoute.addChildren([inboxRoute, archiveRoute, favoritesRoute, tagRoute, settingsRoute, readerRoute, saveRoute]),
]);

const router = createRouter({ routeTree });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </React.StrictMode>
);
