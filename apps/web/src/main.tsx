import React, { useEffect, useRef, useState } from 'react';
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
import { usePageSwipe } from './lib/use-page-swipe';
import { useMe, useSaveUrl } from './queries';
import { ApiClientError } from './api';
import { Sidebar } from './components/Sidebar';
import { CommandPalette } from './components/CommandPalette';
import { ErrorState, Loading } from './components/States';
import { Layer } from './components/ui/Layer';
import { IconButton } from './components/ui/Controls';
import { Icon } from './components/ui/Icon';
import { Logo } from './components/ui/Logo';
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
  const pageRef = useRef<HTMLDivElement>(null);

  // Edge-swipe back/forward. Suspended while the drawer is open, since that
  // gesture already owns the left edge.
  usePageSwipe(pageRef, !sidebarOpen);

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

  if (me.isLoading) return <Loading label="Loading your library…" />;
  if (me.isError) return <Loading label="Redirecting to sign-in…" />;

  return (
    <div className="flex h-[100dvh] bg-bg text-label">
      {/* Structural region: a heavier material than the floating controls
          inside it, so the hierarchy reads without a hard border. */}
      <aside className="hidden w-[15.5rem] shrink-0 bg-grouped pl-safe-l hairline-b md:block">
        <Sidebar />
      </aside>

      <Layer
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        kind="panel"
        side="left"
        label="Library navigation"
        className="bg-grouped"
      >
        <Sidebar onClose={() => setSidebarOpen(false)} />
      </Layer>

      <div ref={pageRef} className="flex min-w-0 flex-1 flex-col will-change-transform">
        {/* Compact-width chrome. Floats over the content rather than taking
            a fixed strip out of it. */}
        <div className="relative z-chrome flex shrink-0 items-center gap-1 px-1 pt-safe-t material-bar hairline-b md:hidden">
          <IconButton label="Open navigation" onClick={() => setSidebarOpen(true)}>
            <Icon name="sidebar" size={21} />
          </IconButton>
          <Logo size={19} className="text-tint" />
          <span className="text-headline vibrant">Dogear</span>
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="ml-auto mr-1 inline-flex h-9 items-center gap-1.5 rounded-full bg-fill-3 px-3.5 text-footnote text-label-2 transition-colors hover:bg-fill-2"
          >
            <Icon name="search" size={15} />
            Search
          </button>
        </div>

        <main data-scroll className="min-h-0 flex-1 overflow-y-auto">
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
    if (!url) return <ErrorState error={new Error('No URL was provided to save.')} />;
    if (error) return <ErrorState error={new Error(`Could not save that page. ${error}`)} />;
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
