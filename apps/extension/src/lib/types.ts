import type { ArticleCapture, SaveRequest, ThreadCapture } from '@dogear/shared';

export interface QueuedOperation {
  /** Stable UUID assigned before the first request attempt. */
  id: string;
  kind: 'capture' | 'save';
  payload: ArticleCapture | ThreadCapture | SaveRequest;
  createdAt: number;
  attempts: number;
  nextAttemptAt: number;
  status: 'queued' | 'auth-error' | 'permanent-error';
  lastError: string | null;
  /** Human label for the options page (title or URL). */
  label: string;
}

export interface ExtensionSettings {
  serverUrl: string | null;
  token: string | null;
}

export interface SendOutcome {
  kind: 'ok' | 'auth' | 'permanent' | 'retryable';
  detail: string;
}
