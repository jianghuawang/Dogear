import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { AnnotationListResponse, AnnotationResponse, type CreateAnnotationRequest, type UpdateAnnotationRequest } from '@dogear/shared';
import { api, patch, post } from '../api';

const Ok = z.object({ ok: z.boolean() });

export const annotationKeys = {
  item: (itemId: number) => ['annotations', itemId] as const,
};

export function useItemAnnotations(itemId: number) {
  return useQuery({
    queryKey: annotationKeys.item(itemId),
    queryFn: () => api(`/api/items/${itemId}/annotations`, AnnotationListResponse),
  });
}

export function useCreateAnnotation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateAnnotationRequest) => api('/api/annotations', AnnotationResponse, post(body)),
    onSuccess: (data) => qc.invalidateQueries({ queryKey: annotationKeys.item(data.itemId) }),
  });
}

export function useUpdateAnnotation(itemId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: UpdateAnnotationRequest }) =>
      api(`/api/annotations/${id}`, AnnotationResponse, patch(body)),
    onSuccess: () => qc.invalidateQueries({ queryKey: annotationKeys.item(itemId) }),
  });
}

export function useDeleteAnnotation(itemId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api(`/api/annotations/${id}`, Ok, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: annotationKeys.item(itemId) }),
  });
}
