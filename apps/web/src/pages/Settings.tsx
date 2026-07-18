import React, { useState } from 'react';
import type { AppTheme, TargetLanguage } from '@dogear/shared';
import { TARGET_LANGUAGE_LABELS } from '@dogear/shared';
import { useCreateToken, useRevokeToken, useSaveUrl, useTokens } from '../queries';
import {
  useClearTranslationKey,
  useSaveTranslationSettings,
  useTestTranslation,
  useTranslationSettings,
} from '../lib/translate-queries';
import { setAppTheme, useAppTheme } from '../theme';
import { ApiClientError } from '../api';
import { cn } from '../util';

function Section({ title, children }: { title: string; children: React.ReactNode }): React.ReactElement {
  return (
    <section className="rounded-xl border border-stone-200 bg-white p-5 dark:border-stone-700 dark:bg-stone-900">
      <h2 className="mb-3 text-sm font-semibold text-stone-900 dark:text-stone-100">{title}</h2>
      {children}
    </section>
  );
}

export function Settings(): React.ReactElement {
  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4">
      <h1 className="text-lg font-semibold text-stone-900 dark:text-stone-100">Settings</h1>
      <ThemeSection />
      <SaveUrlSection />
      <TranslationSection />
      <ImportExportSection />
      <TokensSection />
    </div>
  );
}

function ImportExportSection(): React.ReactElement {
  const [kind, setKind] = useState<'omnivore' | 'pocket-csv' | 'pocket-html'>('omnivore');
  const [report, setReport] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const doImport = async (file: File) => {
    setBusy(true);
    setReport(null);
    try {
      const res = await fetch(`/api/import/${kind}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: file,
      });
      const body = (await res.json()) as {
        imported?: number;
        skipped?: number;
        failed?: number;
        errors?: string[];
        error?: { message: string };
      };
      if (!res.ok) {
        setReport({ ok: false, text: body.error?.message ?? `Import failed (${res.status})` });
        return;
      }
      setReport({
        ok: (body.failed ?? 0) === 0,
        text:
          `Imported ${body.imported}, skipped ${body.skipped}, failed ${body.failed}.` +
          (body.errors?.length ? ` First errors: ${body.errors.slice(0, 3).join(' · ')}` : ''),
      });
    } catch {
      setReport({ ok: false, text: 'Import failed — network error.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Import & export">
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={kind}
          onChange={(e) => setKind(e.target.value as typeof kind)}
          aria-label="Import format"
          className="rounded-md border border-stone-300 bg-white px-3 py-2 text-sm dark:border-stone-600 dark:bg-stone-900"
        >
          <option value="omnivore">Omnivore export (.zip)</option>
          <option value="pocket-csv">Pocket export (.csv)</option>
          <option value="pocket-html">Pocket export (.html)</option>
        </select>
        <label className="cursor-pointer rounded-md bg-amber-600 px-4 py-2 text-xs font-medium text-white hover:bg-amber-700">
          {busy ? 'Importing…' : 'Choose file & import'}
          <input
            type="file"
            className="sr-only"
            accept=".zip,.csv,.html"
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void doImport(f);
              e.target.value = '';
            }}
          />
        </label>
      </div>
      {report ? (
        <p role="status" className={cn('mt-2 text-xs', report.ok ? 'text-green-700 dark:text-green-400' : 'text-amber-700 dark:text-amber-400')}>
          {report.text}
        </p>
      ) : null}
      <div className="mt-4 flex gap-2">
        <a href="/api/export/json" download className="rounded-md border border-stone-300 px-4 py-1.5 text-xs font-medium text-stone-600 hover:bg-stone-100 dark:border-stone-600 dark:text-stone-300 dark:hover:bg-stone-800">
          Export JSON
        </a>
        <a href="/api/export/markdown" download className="rounded-md border border-stone-300 px-4 py-1.5 text-xs font-medium text-stone-600 hover:bg-stone-100 dark:border-stone-600 dark:text-stone-300 dark:hover:bg-stone-800">
          Export Markdown ZIP (Obsidian)
        </a>
      </div>
    </Section>
  );
}

function TranslationSection(): React.ReactElement {
  const settings = useTranslationSettings();
  const save = useSaveTranslationSettings();
  const clear = useClearTranslationKey();
  const test = useTestTranslation();
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const currentModel = model ?? settings.data?.model ?? 'google/gemini-2.5-flash-lite';

  return (
    <Section title="Translation (OpenRouter)">
      <p className="mb-3 text-xs text-stone-500 dark:text-stone-400">
        Your provider key is stored on the server only and never shown again after saving.
      </p>
      <form
        className="space-y-2"
        onSubmit={async (e) => {
          e.preventDefault();
          setMsg(null);
          try {
            await save.mutateAsync({
              ...(apiKey ? { apiKey } : {}),
              model: currentModel,
            });
            setApiKey('');
            setMsg({ ok: true, text: 'Saved.' });
          } catch (err) {
            setMsg({ ok: false, text: err instanceof ApiClientError ? err.message : 'Save failed' });
          }
        }}
      >
        <label className="block text-xs font-medium text-stone-500 dark:text-stone-400">
          API key {settings.data?.apiKeyMasked ? <span className="ml-1 rounded bg-stone-100 px-1 font-mono dark:bg-stone-800">{settings.data.apiKeyMasked}</span> : <span className="ml-1 text-stone-400">(not set)</span>}
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={settings.data?.apiKeyMasked ? 'Enter a new key to replace' : 'sk-or-…'}
            autoComplete="off"
            className="mt-1 w-full rounded-md border border-stone-300 bg-transparent px-3 py-2 text-sm dark:border-stone-600"
          />
        </label>
        <label className="block text-xs font-medium text-stone-500 dark:text-stone-400">
          Model
          <input
            value={currentModel}
            onChange={(e) => setModel(e.target.value)}
            className="mt-1 w-full rounded-md border border-stone-300 bg-transparent px-3 py-2 text-sm dark:border-stone-600"
          />
        </label>
        <label className="block text-xs font-medium text-stone-500 dark:text-stone-400">
          Target language
          <select
            value={settings.data?.targetLanguage ?? 'en'}
            onChange={(e) => void save.mutateAsync({ targetLanguage: e.target.value as TargetLanguage })}
            className="mt-1 w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm dark:border-stone-600 dark:bg-stone-900"
          >
            {(Object.entries(TARGET_LANGUAGE_LABELS) as Array<[TargetLanguage, string]>).map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div className="flex gap-2 pt-1">
          <button type="submit" disabled={save.isPending} className="rounded-md bg-amber-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-60">
            Save
          </button>
          <button
            type="button"
            onClick={() => void test.mutateAsync().then((r) => setMsg({ ok: r.ok, text: r.message })).catch((err: unknown) => setMsg({ ok: false, text: err instanceof ApiClientError ? err.message : 'Test failed' }))}
            disabled={test.isPending}
            className="rounded-md border border-stone-300 px-4 py-1.5 text-xs font-medium text-stone-600 hover:bg-stone-100 dark:border-stone-600 dark:text-stone-300 dark:hover:bg-stone-800"
          >
            {test.isPending ? 'Testing…' : 'Test'}
          </button>
          <button
            type="button"
            onClick={() => void clear.mutateAsync().then(() => setMsg({ ok: true, text: 'Key cleared.' }))}
            className="rounded-md border border-red-300 px-4 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-800 dark:text-red-400"
          >
            Clear key
          </button>
        </div>
      </form>
      {msg ? (
        <p role="status" className={cn('mt-2 text-xs', msg.ok ? 'text-green-700 dark:text-green-400' : 'text-red-600 dark:text-red-400')}>
          {msg.text}
        </p>
      ) : null}
    </Section>
  );
}

function ThemeSection(): React.ReactElement {
  const theme = useAppTheme();
  return (
    <Section title="Appearance">
      <div className="flex gap-2" role="radiogroup" aria-label="App theme">
        {(['light', 'dark', 'system'] as AppTheme[]).map((t) => (
          <button
            key={t}
            role="radio"
            aria-checked={theme === t}
            onClick={() => setAppTheme(t)}
            className={cn(
              'rounded-md border px-3 py-1.5 text-sm capitalize',
              theme === t
                ? 'border-amber-500 bg-amber-50 text-amber-900 dark:bg-amber-900/30 dark:text-amber-200'
                : 'border-stone-300 text-stone-600 hover:bg-stone-100 dark:border-stone-600 dark:text-stone-300 dark:hover:bg-stone-800'
            )}
          >
            {t}
          </button>
        ))}
      </div>
    </Section>
  );
}

function SaveUrlSection(): React.ReactElement {
  const save = useSaveUrl();
  const [url, setUrl] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <Section title="Save a URL">
      <form
        className="flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          setMsg(null);
          try {
            const res = await save.mutateAsync(url);
            setMsg({ ok: true, text: `Saved: ${res.title}` });
            setUrl('');
          } catch (err) {
            setMsg({ ok: false, text: err instanceof ApiClientError ? err.message : 'Save failed' });
          }
        }}
      >
        <input
          type="url"
          required
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://example.com/article"
          aria-label="URL to save"
          className="flex-1 rounded-md border border-stone-300 bg-transparent px-3 py-2 text-sm text-stone-900 dark:border-stone-600 dark:text-stone-100"
        />
        <button
          type="submit"
          disabled={save.isPending}
          className="rounded-md bg-amber-600 px-4 py-2 text-sm font-medium text-white hover:bg-amber-700 disabled:opacity-60"
        >
          {save.isPending ? 'Saving…' : 'Save'}
        </button>
      </form>
      {msg ? (
        <p role="status" className={cn('mt-2 text-xs', msg.ok ? 'text-green-700 dark:text-green-400' : 'text-red-600 dark:text-red-400')}>
          {msg.text}
        </p>
      ) : null}
      <BookmarkletHint />
    </Section>
  );
}

function BookmarkletHint(): React.ReactElement {
  const code = `javascript:(function(){location.href='${window.location.origin}/save?url='+encodeURIComponent(location.href);})()`;
  return (
    <details className="mt-3 text-xs text-stone-500 dark:text-stone-400">
      <summary className="cursor-pointer select-none">Bookmarklet</summary>
      <p className="mt-2">
        Drag this link to your bookmarks bar:{' '}
        <a href={code} className="font-medium text-amber-700 underline dark:text-amber-400" onClick={(e) => e.preventDefault()}>
          Save to Dogear
        </a>
      </p>
      <p className="mt-1">It opens Dogear with the current page pre-filled for saving.</p>
    </details>
  );
}

function TokensSection(): React.ReactElement {
  const tokens = useTokens();
  const create = useCreateToken();
  const revoke = useRevokeToken();
  const [name, setName] = useState('');
  const [freshToken, setFreshToken] = useState<string | null>(null);

  return (
    <Section title="API tokens">
      <p className="mb-3 text-xs text-stone-500 dark:text-stone-400">
        Tokens authenticate the Chrome extension and automations. A token is shown in full exactly once, at creation.
      </p>
      <form
        className="flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const res = await create.mutateAsync(name || 'unnamed');
          setFreshToken(res.token);
          setName('');
        }}
      >
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Token name (e.g. laptop-chrome)"
          aria-label="Token name"
          required
          className="flex-1 rounded-md border border-stone-300 bg-transparent px-3 py-2 text-sm text-stone-900 dark:border-stone-600 dark:text-stone-100"
        />
        <button type="submit" disabled={create.isPending} className="rounded-md bg-amber-600 px-4 py-2 text-sm font-medium text-white hover:bg-amber-700 disabled:opacity-60">
          Create
        </button>
      </form>

      {freshToken ? (
        <div className="mt-3 rounded-md border border-amber-400 bg-amber-50 p-3 dark:border-amber-600 dark:bg-amber-900/20" role="alert">
          <p className="text-xs font-medium text-amber-900 dark:text-amber-200">
            Copy this token now — it will not be shown again.
          </p>
          <div className="mt-1 flex items-center gap-2">
            <code className="flex-1 break-all rounded bg-white px-2 py-1 text-xs dark:bg-stone-900">{freshToken}</code>
            <button
              type="button"
              onClick={() => void navigator.clipboard.writeText(freshToken)}
              className="rounded border border-amber-500 px-2 py-1 text-xs text-amber-800 dark:text-amber-200"
            >
              Copy
            </button>
          </div>
        </div>
      ) : null}

      <ul className="mt-4 divide-y divide-stone-200 dark:divide-stone-700">
        {(tokens.data?.tokens ?? []).map((t) => (
          <li key={t.id} className="flex items-center justify-between py-2 text-sm">
            <div>
              <p className="font-medium text-stone-800 dark:text-stone-200">{t.name}</p>
              <p className="text-xs text-stone-400">
                {t.prefix}… · created {new Date(t.createdAt).toLocaleDateString()}
                {t.lastUsedAt ? ` · last used ${new Date(t.lastUsedAt).toLocaleDateString()}` : ' · never used'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => revoke.mutate(t.id)}
              className="rounded-md border border-red-300 px-2.5 py-1 text-xs text-red-600 hover:bg-red-50 dark:border-red-800 dark:text-red-400 dark:hover:bg-red-900/20"
            >
              Revoke
            </button>
          </li>
        ))}
        {tokens.data && tokens.data.tokens.length === 0 ? (
          <li className="py-2 text-xs text-stone-400">No tokens yet.</li>
        ) : null}
      </ul>
    </Section>
  );
}
