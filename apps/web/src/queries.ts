import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { z } from 'zod';
import {
  BootstrapStatus,
  CountsResponse,
  CreateTokenResponse,
  ItemDetail,
  ListItemsResponse,
  ReaderPrefs,
  SearchResponse,
  TokenListResponse,
  UserResponse,
  type LibraryFilter,
  type LibraryView,
  type UpdateItemRequest,
} from '@dogear/shared';
import { api, patch, post, put, ApiClientError } from './api';
import { clearUserCaches, enqueueOfflineSave, removeOfflineItem } from './lib/pwa';

const Me = z.object({ id: z.number(), email: z.string() });
const Ok = z.object({ ok: z.boolean() }).passthrough();

export const keys = {
  me: ['me'] as const,
  bootstrap: ['bootstrap'] as const,
  counts: ['counts'] as const,
  items: (view: LibraryView, filter: LibraryFilter, tag: string | null) =>
    ['items', view, filter, tag ?? ''] as const,
  item: (id: number) => ['item', id] as const,
  search: (q: string) => ['search', q] as const,
  tokens: ['tokens'] as const,
  readerPrefs: ['readerPrefs'] as const,
};

export function useMe() {
  return useQuery({
    queryKey: keys.me,
    queryFn: () => api('/api/auth/me', Me),
    retry: (count, err) => !(err instanceof ApiClientError && err.status === 401) && count < 2,
    staleTime: 60_000,
  });
}

export function useBootstrap() {
  return useQuery({ queryKey: keys.bootstrap, queryFn: () => api('/api/bootstrap', BootstrapStatus) });
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { email: string; password: string }) => api('/api/auth/login', UserResponse, post(body)),
    onSuccess: () => qc.invalidateQueries(),
  });
}

export function useRegister() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { email: string; password: string }) => api('/api/auth/register', UserResponse, post(body)),
    onSuccess: () => qc.invalidateQueries(),
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api('/api/auth/logout', Ok, { method: 'POST' }),
    onSuccess: () => {
      qc.clear();
      clearUserCaches(); // user-specific offline caches must not outlive the session
    },
  });
}

export function useCounts() {
  return useQuery({ queryKey: keys.counts, queryFn: () => api('/api/counts', CountsResponse) });
}

export function useItems(view: LibraryView, filter: LibraryFilter, tag: string | null) {
  return useInfiniteQuery({
    queryKey: keys.items(view, filter, tag),
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ view, filter, limit: '30' });
      if (tag) params.set('tag', tag);
      if (pageParam) params.set('cursor', pageParam);
      return api(`/api/items?${params}`, ListItemsResponse);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export function useItem(id: number) {
  return useQuery({ queryKey: keys.item(id), queryFn: () => api(`/api/items/${id}`, ItemDetail) });
}

export function useUpdateItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: UpdateItemRequest }) =>
      api(`/api/items/${id}`, z.unknown(), patch(body)),
    onSuccess: (_data, { id }) => {
      qc.invalidateQueries({ queryKey: ['items'] });
      qc.invalidateQueries({ queryKey: keys.item(id) });
      qc.invalidateQueries({ queryKey: keys.counts });
    },
  });
}

export function useDeleteItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api(`/api/items/${id}`, Ok, { method: 'DELETE' }),
    onSuccess: async (_data, id) => {
      qc.removeQueries({ queryKey: keys.item(id) });
      qc.removeQueries({ queryKey: ['annotations', id] });
      qc.setQueriesData<{ pages?: Array<{ items: Array<{ id: number }> }> }>({ queryKey: ['items'] }, (old) =>
        old?.pages ? { ...old, pages: old.pages.map((page) => ({ ...page, items: page.items.filter((item) => item.id !== id) })) } : old
      );
      qc.setQueriesData<{ results: Array<{ item: { id: number } }> }>({ queryKey: ['search'] }, (old) =>
        old ? { ...old, results: old.results.filter((result) => result.item.id !== id) } : old
      );
      removeOfflineItem(id);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['items'] }),
        qc.invalidateQueries({ queryKey: keys.counts }),
        qc.invalidateQueries({ queryKey: ['search'] }),
      ]);
    },
  });
}

export function useSaveProgress() {
  return useMutation({
    mutationFn: ({
      id,
      percent,
      blockId,
      blockOffset,
    }: {
      id: number;
      percent: number;
      blockId: number | null;
      blockOffset: number | null;
    }) => api(`/api/items/${id}/progress`, Ok, post({ percent, blockId, blockOffset })),
  });
}

export function useSearch(q: string) {
  return useQuery({
    queryKey: keys.search(q),
    queryFn: () => api(`/api/search?q=${encodeURIComponent(q)}`, SearchResponse),
    enabled: q.trim().length > 0,
    staleTime: 10_000,
    placeholderData: (prev) => prev,
  });
}

export function useTokens() {
  return useQuery({ queryKey: keys.tokens, queryFn: () => api('/api/tokens', TokenListResponse) });
}

export function useCreateToken() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => api('/api/tokens', CreateTokenResponse, post({ name })),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.tokens }),
  });
}

export function useRevokeToken() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api(`/api/tokens/${id}`, Ok, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.tokens }),
  });
}

export function useReaderPrefs() {
  return useQuery({
    queryKey: keys.readerPrefs,
    queryFn: () => api('/api/settings/reader', ReaderPrefs),
    staleTime: 5 * 60_000,
  });
}

export function useSaveReaderPrefs() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (prefs: ReaderPrefs) => api('/api/settings/reader', ReaderPrefs, put(prefs)),
    onSuccess: (data) => qc.setQueryData(keys.readerPrefs, data),
  });
}

export function useSaveUrl() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (url: string) => {
      try {
        return await api(
          '/api/save',
          z.object({ itemId: z.number(), title: z.string() }).passthrough(),
          post({ url, idempotencyKey: crypto.randomUUID() })
        );
      } catch (err) {
        if (err instanceof ApiClientError && err.status === 0) {
          // Offline: queue durably in the service worker; retried on reconnect/launch.
          enqueueOfflineSave(url);
          throw new ApiClientError(0, 'queued_offline', 'You are offline — the save was queued and will retry automatically.');
        }
        throw err;
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['items'] });
      qc.invalidateQueries({ queryKey: keys.counts });
    },
  });
}
