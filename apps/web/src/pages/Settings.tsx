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
import { Button, SegmentedControl } from '../components/ui/Controls';
import { Icon, type IconName } from '../components/ui/Icon';
import { cn } from '../util';

/**
 * Settings.
 *
 * Grouped as inset cards with a heading above each, so scanning for a
 * setting is a matter of reading six short titles rather than parsing one
 * long page. The common path (appearance, saving a URL) is first; the
 * machinery (tokens) is last.
 */

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <section className="mb-7">
      <h2 className="px-1 pb-1.5 text-footnote font-650 uppercase tracking-[0.05em] text-label-3">{title}</h2>
      <div className="inset-group p-4">
        {description ? <p className="mb-3 text-footnote text-label-2">{description}</p> : null}
        {children}
      </div>
    </section>
  );
}

/** Inline result of an action, in the four kinds feedback comes in. */
function StatusLine({ ok, children }: { ok: boolean; children: React.ReactNode }): React.ReactElement {
  return (
    <p
      role="status"
      className={cn('mt-2.5 flex items-start gap-1.5 text-footnote', ok ? 'text-success' : 'text-danger')}
    >
      <span className="mt-px shrink-0">
        <Icon name={ok ? 'check' : 'warning'} size={14} strokeWidth={2} />
      </span>
      {children}
    </p>
  );
}

function TextField({
  id,
  label,
  hint,
  ...input
}: {
  id: string;
  label: string;
  hint?: React.ReactNode;
} & React.InputHTMLAttributes<HTMLInputElement>): React.ReactElement {
  return (
    <div>
      <label htmlFor={id} className="flex flex-wrap items-baseline gap-x-2 pb-1">
        <span className="text-footnote font-550 text-label-2">{label}</span>
        {hint ? <span className="text-caption text-label-3">{hint}</span> : null}
      </label>
      <input id={id} {...input} className="w-full rounded-md bg-fill-3 px-3 py-2.5 text-subhead text-label" />
    </div>
  );
}

export function Settings(): React.ReactElement {
  return (
    <div data-scroll className="h-full overflow-y-auto">
      <div className="mx-auto max-w-2xl px-4 pb-16 pt-6">
        <h1 className="mb-6 px-1 text-large-title text-label">Settings</h1>
        <AppearanceSection />
        <SaveUrlSection />
        <TranslationSection />
        <ImportExportSection />
        <TokensSection />
      </div>
    </div>
  );
}

function AppearanceSection(): React.ReactElement {
  const theme = useAppTheme();
  return (
    <Section title="Appearance">
      <div className="flex items-center justify-between gap-4">
        <span className="text-subhead text-label">Theme</span>
        <SegmentedControl
          label="App theme"
          value={theme}
          onChange={(t) => setAppTheme(t as AppTheme)}
          options={[
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
            { value: 'system', label: 'Auto' },
          ]}
        />
      </div>
      <p className="mt-2 text-caption text-label-3">
        Auto follows your device. Reading themes are set separately, from Aa in the reader.
      </p>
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
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={async (e) => {
          e.preventDefault();
          setMsg(null);
          try {
            const res = await save.mutateAsync(url);
            setMsg({ ok: true, text: `Saved “${res.title}”.` });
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
          className="min-w-0 flex-1 rounded-md bg-fill-3 px-3 py-2.5 text-subhead text-label"
        />
        <Button type="submit" variant="filled" disabled={save.isPending} feedback="success">
          {save.isPending ? 'Saving…' : 'Save'}
        </Button>
      </form>
      {msg ? <StatusLine ok={msg.ok}>{msg.text}</StatusLine> : null}
      <BookmarkletHint />
    </Section>
  );
}

function BookmarkletHint(): React.ReactElement {
  const code = `javascript:(function(){location.href='${window.location.origin}/save?url='+encodeURIComponent(location.href);})()`;
  return (
    <details className="mt-3 border-t border-separator pt-3">
      <summary className="cursor-pointer select-none text-footnote text-label-2 marker:text-label-3">
        Other ways to save
      </summary>
      <p className="mt-2 text-footnote text-label-2">
        Drag this to your bookmarks bar:{' '}
        <a
          href={code}
          className="font-550 text-tint underline underline-offset-2"
          onClick={(e) => e.preventDefault()}
          draggable
        >
          Save to Dogear
        </a>
      </p>
      <p className="mt-1 text-caption text-label-3">
        It opens Dogear with the current page ready to save. The Chrome extension and the mobile share sheet do the
        same thing without leaving the page.
      </p>
    </details>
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
    <Section
      title="Translation"
      description="Translations go through OpenRouter. Your provider key is stored on the server and is never shown again after saving."
    >
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setMsg(null);
          try {
            await save.mutateAsync({ ...(apiKey ? { apiKey } : {}), model: currentModel });
            setApiKey('');
            setMsg({ ok: true, text: 'Saved.' });
          } catch (err) {
            setMsg({ ok: false, text: err instanceof ApiClientError ? err.message : 'Save failed' });
          }
        }}
      >
        <TextField
          id="or-key"
          label="API key"
          hint={
            settings.data?.apiKeyMasked ? (
              <code className="rounded bg-fill-2 px-1 font-mono">{settings.data.apiKeyMasked}</code>
            ) : (
              'Not set'
            )
          }
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={settings.data?.apiKeyMasked ? 'Enter a new key to replace it' : 'sk-or-…'}
          autoComplete="off"
        />

        <TextField
          id="or-model"
          label="Model"
          value={currentModel}
          onChange={(e) => setModel(e.target.value)}
          spellCheck={false}
        />

        <div>
          <label htmlFor="or-lang" className="block pb-1 text-footnote font-550 text-label-2">
            Target language
          </label>
          <select
            id="or-lang"
            value={settings.data?.targetLanguage ?? 'en'}
            onChange={(e) => void save.mutateAsync({ targetLanguage: e.target.value as TargetLanguage })}
            className="w-full rounded-md bg-fill-3 px-3 py-2.5 text-subhead text-label"
          >
            {(Object.entries(TARGET_LANGUAGE_LABELS) as Array<[TargetLanguage, string]>).map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap gap-2 pt-1">
          <Button type="submit" variant="filled" disabled={save.isPending}>
            Save
          </Button>
          <Button
            variant="gray"
            disabled={test.isPending}
            onClick={() =>
              void test
                .mutateAsync()
                .then((r) => setMsg({ ok: r.ok, text: r.message }))
                .catch((err: unknown) =>
                  setMsg({ ok: false, text: err instanceof ApiClientError ? err.message : 'Test failed' })
                )
            }
          >
            {test.isPending ? 'Testing…' : 'Test connection'}
          </Button>
          <Button
            variant="plain-danger"
            onClick={() => void clear.mutateAsync().then(() => setMsg({ ok: true, text: 'Key cleared.' }))}
          >
            Clear key
          </Button>
        </div>
      </form>
      {msg ? <StatusLine ok={msg.ok}>{msg.text}</StatusLine> : null}
    </Section>
  );
}

function ImportExportSection(): React.ReactElement {
  const [kind, setKind] = useState<'omnivore' | 'pocket-csv' | 'pocket-html'>('omnivore');
  const [report, setReport] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const doImport = async (file: File): Promise<void> => {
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
    <Section title="Import & export" description="Your library is yours: bring it in from elsewhere, take it out whole.">
      <div className="flex flex-col gap-2 sm:flex-row">
        <select
          value={kind}
          onChange={(e) => setKind(e.target.value as typeof kind)}
          aria-label="Import format"
          className="min-w-0 flex-1 rounded-md bg-fill-3 px-3 py-2.5 text-subhead text-label"
        >
          <option value="omnivore">Omnivore export (.zip)</option>
          <option value="pocket-csv">Pocket export (.csv)</option>
          <option value="pocket-html">Pocket export (.html)</option>
        </select>
        <label
          className={cn(
            'inline-flex h-touch cursor-pointer select-none items-center justify-center gap-2 rounded-md bg-tint px-4 text-subhead font-550 text-tint-fg transition-colors hover:bg-tint/90',
            busy && 'pointer-events-none opacity-60'
          )}
        >
          <Icon name="upload" size={17} />
          {busy ? 'Importing…' : 'Choose file'}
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
      {report ? <StatusLine ok={report.ok}>{report.text}</StatusLine> : null}

      <div className="mt-4 flex flex-wrap gap-2 border-t border-separator pt-4">
        <ExportLink href="/api/export/json" icon="download" label="Export JSON" />
        <ExportLink href="/api/export/markdown" icon="download" label="Export Markdown (Obsidian)" />
      </div>
    </Section>
  );
}

function ExportLink({ href, icon, label }: { href: string; icon: IconName; label: string }): React.ReactElement {
  return (
    <a
      href={href}
      download
      className="inline-flex h-touch items-center gap-2 rounded-md bg-fill-2 px-4 text-subhead font-450 text-label transition-colors hover:bg-fill-1"
    >
      <Icon name={icon} size={17} />
      {label}
    </a>
  );
}

function TokensSection(): React.ReactElement {
  const tokens = useTokens();
  const create = useCreateToken();
  const revoke = useRevokeToken();
  const [name, setName] = useState('');
  const [freshToken, setFreshToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  return (
    <Section
      title="API tokens"
      description="Tokens authenticate the Chrome extension and any automations. A token is shown in full exactly once, at creation."
    >
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={async (e) => {
          e.preventDefault();
          const res = await create.mutateAsync(name || 'unnamed');
          setFreshToken(res.token);
          setCopied(false);
          setName('');
        }}
      >
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Token name (e.g. laptop-chrome)"
          aria-label="Token name"
          required
          className="min-w-0 flex-1 rounded-md bg-fill-3 px-3 py-2.5 text-subhead text-label"
        />
        <Button type="submit" variant="filled" disabled={create.isPending}>
          Create
        </Button>
      </form>

      {freshToken ? (
        <div className="mt-3 rounded-md bg-tint/12 p-3" role="alert">
          <p className="flex items-center gap-1.5 text-footnote font-550 text-tint">
            <Icon name="warning" size={14} />
            Copy this now — it will not be shown again.
          </p>
          <div className="mt-2 flex items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded bg-surface px-2 py-1.5 font-mono text-caption text-label">
              {freshToken}
            </code>
            <Button
              size="sm"
              variant="tinted"
              feedback="success"
              onClick={() => {
                void navigator.clipboard.writeText(freshToken);
                setCopied(true);
              }}
            >
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
        </div>
      ) : null}

      <ul className="mt-4">
        {(tokens.data?.tokens ?? []).map((t) => (
          <li key={t.id} className="flex items-center justify-between gap-3 border-t border-separator py-2.5">
            <div className="min-w-0">
              <p className="truncate text-subhead font-550 text-label">{t.name}</p>
              <p className="truncate text-caption text-label-3">
                {t.prefix}… · created {new Date(t.createdAt).toLocaleDateString()}
                {t.lastUsedAt ? ` · last used ${new Date(t.lastUsedAt).toLocaleDateString()}` : ' · never used'}
              </p>
            </div>
            <Button
              size="sm"
              variant="plain-danger"
              className="shrink-0"
              onClick={() => revoke.mutate(t.id)}
            >
              Revoke
            </Button>
          </li>
        ))}
        {tokens.data && tokens.data.tokens.length === 0 ? (
          <li className="border-t border-separator py-3 text-footnote text-label-3">No tokens yet.</li>
        ) : null}
      </ul>
    </Section>
  );
}
