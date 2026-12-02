'use client';

/**
 * ADM-S4 · API settings — a READ-ONLY view of rate limits, CORS origins, outbound webhooks and secret slots. Secrets are
 * never returned: each slot says only whether it is configured, always masked. Non-secret values (rate limits, CORS) can be
 * PROPOSED for change through the four-eyes flow; approving records the decision and the value changes only when the
 * deployment configuration is rolled out. No API keys and no webhooks exist in this build — stated, not invented.
 */
import type { ApiSettingRow, ApiSettingsResponse } from '@gp/shared/schemas';
import { SYSTEM_REASON_CATEGORIES } from '@gp/shared/schemas';
import { Gauge, Globe2, KeyRound, Lock, Plug, ShieldCheck, Webhook } from 'lucide-react';
import * as React from 'react';

import {
  KeyValues,
  KpiGrid,
  KpiTile,
  PageStack,
  Panel,
  Pill,
  QueryView,
} from '@/components/admin-b/primitives';
import { ReasonDialog, type ReasonValues } from '@/components/admin-b/reason-dialog';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { toast } from '@/components/ui/sonner';
import { useApiSettings, useProposeApiSetting } from '@/lib/api/admin-compliance';
import { PreflightError } from '@/components/admin-b/reason-logic';
import { useResetOnOpen } from '@/components/admin-b/use-open-reset';
import { newIdempotencyKey } from '@/lib/api/client';

import { FOUR_EYES_NOTICE, RequestList } from '../compliance/shared';
import { SystemHeader } from './header';

/** A rule found before anything is sent: shown on the form, the typed authenticator code is kept (verify3 truth#10). */
const invalid = (message: string) => new PreflightError(message, 'form');

function ProposeDialog({
  open,
  onOpenChange,
  target,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  target: { key: string; label: string; value: string; unit: string | null; list?: boolean } | null;
}) {
  const propose = useProposeApiSetting();
  const [value, setValue] = React.useState('');
  const [idem, setIdem] = React.useState(() => newIdempotencyKey());
  useResetOnOpen(open && target !== null, () => {
    setValue(target?.value ?? '');
    setIdem(newIdempotencyKey());
  });
  return (
    <ReasonDialog
      open={open && target !== null}
      blockedBecause={!value.trim() ? 'Enter the new value to continue.' : null}
      onOpenChange={onOpenChange}
      title={target ? `Propose a change · ${target.label}` : 'Propose a change'}
      description="Creates a request for a second admin. Approving records the decision; the running value changes only when the deployment configuration is rolled out. Never enter a secret here."
      categories={SYSTEM_REASON_CATEGORIES}
      fourEyes={FOUR_EYES_NOTICE}
      confirmLabel="Send for approval"
      summary={
        target ? (
          <p className="text-body-s text-text-secondary">
            Current value: <span className="font-mono text-mono-s text-text-primary break-all">{target.value}</span>
            {target.unit ? ` ${target.unit}` : ''}
          </p>
        ) : null
      }
      onSubmit={async (v: ReasonValues) => {
        if (!target) return;
        if (!value.trim()) throw invalid('Enter the new value.');
        const res = await propose.mutateAsync({
          settingKey: target.key,
          newValue: value.trim(),
          reason: v.reason,
          reasonCategory: v.reasonCategory,
          mfaCode: v.mfaCode ?? '',
          idempotencyKey: idem,
        });
        toast({ type: 'success', title: `${res.request.ref} sent`, description: 'A different admin must approve it.' });
      }}
    >
      <Field label={target?.list ? 'New origins (comma-separated)' : 'New value'} helper={target?.list ? 'https:// origins only, no wildcards, no paths.' : target?.unit ? `In ${target.unit}.` : undefined}>
        <Input value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" spellCheck={false} maxLength={1000} className="font-mono" />
      </Field>
    </ReasonDialog>
  );
}

export function ApiSettingsBody({ d }: { d: ApiSettingsResponse }) {
  const [target, setTarget] = React.useState<{ key: string; label: string; value: string; unit: string | null; list?: boolean } | null>(null);
  const propose = (r: ApiSettingRow) => setTarget({ key: r.key, label: r.label, value: r.value, unit: r.unit });
  return (
    <>
      <ProposeDialog open={target !== null} onOpenChange={(o) => !o && setTarget(null)} target={target} />
      <KpiGrid>
        <KpiTile label="Rate limit" icon={Gauge} value={d.kpis.rateLimitPerMinute} sub="Per IP, all routes (admin sign-in is stricter)" demo />
        <KpiTile label="Allowed origins" icon={Globe2} value={String(d.kpis.corsOrigins)} unit="origins" sub="CORS" demo />
        <KpiTile label="Webhook endpoints" icon={Webhook} value={String(d.kpis.webhooks)} sub="None configured in this build" demo />
        <KpiTile label="API keys" icon={KeyRound} value={String(d.kpis.apiKeys)} sub="Not supported in this build" demo />
      </KpiGrid>
      <Alert type="regulatory" title="Read-only view">
        {d.scopePolicy[0]} No setting, key or webhook can change a draw result, a winner, a balance, a ledger row or the audit log.
      </Alert>
      <div className="grid gap-5 laptop:grid-cols-2">
        <Panel title="Rate limits" icon={Gauge} description="Deployment configuration · proposals need a second admin" demo>
          <ul className="flex flex-col divide-y divide-border-subtle">
            {d.rateLimits.map((r) => (
              <li key={r.key} className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0">
                <span className="flex min-w-0 flex-col">
                  <span className="text-body-s-strong text-text-primary">{r.label}</span>
                  <span className="font-mono text-mono-s text-text-tertiary">{r.key}</span>
                </span>
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-body-s-strong tabular-nums text-text-primary">
                    {r.value}
                    {r.unit ? <span className="ml-1 text-caption text-text-tertiary">{r.unit}</span> : null}
                  </span>
                  {r.pending ? <Pill tone="warning">Change pending · {r.pending}</Pill> : null}
                  {d.controls.canPropose && !r.pending ? (
                    <Button size="s" variant="ghost" className="max-tablet:min-h-11" onClick={() => propose(r)}>
                      Propose change
                    </Button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="CORS origins" icon={Globe2} description={d.cors.source} demo>
          <ul className="mb-3 flex flex-col gap-1.5">
            {d.cors.origins.map((o) => (
              <li key={o} className="font-mono text-mono-s break-all text-text-primary">
                {o}
              </li>
            ))}
          </ul>
          {d.cors.pending ? <Pill tone="warning">Change pending · {d.cors.pending}</Pill> : null}
          {d.controls.canPropose && !d.cors.pending ? (
            <Button
              size="s"
              variant="secondary"
              className="max-tablet:min-h-11"
              onClick={() => setTarget({ key: 'CORS_ORIGINS', label: 'Allowed browser origins (CORS)', value: d.cors.origins.join(','), unit: null, list: true })}
            >
              Propose change
            </Button>
          ) : null}
        </Panel>
      </div>
      <div className="grid gap-5 laptop:grid-cols-2">
        <Panel title="Webhooks" icon={Webhook} description="Outbound endpoints" demo>
          <p className="text-body-s text-text-secondary">{d.webhooks.note}</p>
        </Panel>
        <Panel title="API keys" icon={KeyRound} description="Machine access" demo>
          <p className="text-body-s text-text-secondary">{d.apiKeys.note}</p>
        </Panel>
      </div>
      <div className="grid gap-5 laptop:grid-cols-2">
        <Panel title="Secrets" icon={Lock} description="Never shown — only whether each slot is configured">
          <ul className="flex flex-col divide-y divide-border-subtle">
            {d.secrets.map((s) => (
              <li key={s.key} className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
                <span className="flex min-w-0 flex-col">
                  <span className="text-body-s text-text-primary">{s.label}</span>
                  <span className="font-mono text-mono-s text-text-tertiary">{s.key}</span>
                </span>
                <span className="flex items-center gap-2">
                  <span aria-label="masked value" className="font-mono text-mono-s text-text-secondary">
                    {s.masked}
                  </span>
                  <Pill tone={s.state === 'configured' ? 'success' : 'neutral'}>{s.state === 'configured' ? 'Configured' : 'Not set'}</Pill>
                </span>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="Integrations" icon={Plug} description="Credentials and URLs are masked">
          <KeyValues items={d.integrations.map((i) => ({ k: i.label, v: <span title={i.detail}>{i.state} · {i.detail}</span> }))} />
        </Panel>
      </div>
      <Panel title="Change requests" icon={ShieldCheck} description="Four-eyes: approving records the decision; the value changes when the configuration is rolled out." demo>
        <RequestList rows={d.requests} scope="system" empty="No change requests yet." />
      </Panel>
      <Panel title="Scope policy" icon={ShieldCheck}>
        <ul className="flex flex-col gap-2 text-body-s text-text-secondary">
          {d.scopePolicy.map((p) => (
            <li key={p} className="flex gap-2">
              <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-text-success" />
              {p}
            </li>
          ))}
        </ul>
      </Panel>
    </>
  );
}

export function ApiSettingsPage() {
  const q = useApiSettings();
  return (
    <PageStack>
      <SystemHeader
        title="API settings"
        description="Rate limits, CORS origins, webhooks and secret slots of this deployment. Read-only: secrets are never shown, and non-secret values change only through a four-eyes request."
      />
      <QueryView query={q}>{(d) => <ApiSettingsBody d={d} />}</QueryView>
    </PageStack>
  );
}
