import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import {
  TranslateResponse,
  TranslationSettingsResponse,
  TranslationTestResponse,
  type TargetLanguage,
  type TranslationSettingsUpdate,
} from '@dogear/shared';
import { api, post, put } from '../api';

export function useTranslationSettings() {
  return useQuery({
    queryKey: ['translationSettings'],
    queryFn: () => api('/api/settings/translation', TranslationSettingsResponse),
  });
}

export function useSaveTranslationSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: TranslationSettingsUpdate) => api('/api/settings/translation', TranslationSettingsResponse, put(body)),
    onSuccess: (data) => qc.setQueryData(['translationSettings'], data),
  });
}

export function useClearTranslationKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api('/api/settings/translation/clear', z.object({ ok: z.boolean() }), { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['translationSettings'] }),
  });
}

export function useTestTranslation() {
  return useMutation({
    mutationFn: () => api('/api/settings/translation/test', TranslationTestResponse, { method: 'POST' }),
  });
}

export function useTranslateBlocks() {
  return useMutation({
    mutationFn: (body: { itemId: number; targetLanguage: TargetLanguage; blockIds: number[] }) =>
      api('/api/translate', TranslateResponse, post(body)),
  });
}

export function useTranslateSelection() {
  return useMutation({
    mutationFn: (body: { text: string; targetLanguage: TargetLanguage }) =>
      api('/api/translate/selection', z.object({ text: z.string() }), post(body)),
  });
}
