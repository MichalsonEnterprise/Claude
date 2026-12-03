'use client';

import {
  REVIEW_CHECKLIST,
  marketingTitle,
  type KeyTerms,
  type MarketingItemDetail,
  type MarketingKind,
} from '@gp/shared/schemas';
import { useQueryClient } from '@tanstack/react-query';
import { Ban, GitCompare, History, ListChecks, Lock, MessageSquare, Send, ShieldCheck } from 'lucide-react';
import { useRouter } from 'next/navigation';
import * as React from 'react';

import { PageSkeleton, Panel, QueryView } from '@/components/admin-b/primitives';
import { ReasonDialog } from '@/components/admin-b/reason-dialog';
import { useResetOnOpen } from '@/components/admin-b/use-open-reset';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { CheckboxField } from '@/components/ui/checkbox';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Textarea } from '@/components/ui/input';
import { toast } from '@/components/ui/sonner';
import { writeOutcomeUnknown } from '@/components/admin-b/reason-logic';
import { ApiRequestError } from '@/lib/api/client';
import {
  growthKeys,
  useCommentItem,
  useCreateItem,
  useMarketingItem,
  useMarketingItems,
  useRetireItem,
  useReviewItem,
  useSaveItem,
  useSubmitItem,
} from '@/lib/api/admin-growth';

import { dt } from '../affiliates/format';
import { diffContent, fieldLabel } from './diff';
import { ContentForm, defaultContent, fieldsFor, revalidateShown, textFindingsByField, useTextFieldErrors, validateContent, type Content } from './forms';
import { tabOf } from './nav';
import { retireImpact } from './retire';
import {
  AnnouncementPreview,
  BannerPreview,
  CmsPreview,
  NotificationPreview,
  PromotionPreview,
  ReferralPreview,
} from './previews';
import { ChecksList, FindingsList, ItemStatePill, MarketingHeader, ReviewPill, StepFlow, Warn } from './shared';

/** The preview of a content object as players would see it. `linkedTerms` feeds the {key_terms_block} of a CMS page. */
export function Preview({ kind, content, linkedTerms }: { kind: MarketingKind; content: Content; linkedTerms: KeyTerms | null }) {
  const c = content as never;
  switch (kind) {
    case 'banner':
      return <BannerPreview c={c} />;
    case 'promotion':
      return <PromotionPreview c={c} />;
    case 'announcement':
      return <AnnouncementPreview c={c} />;
    case 'notification':
      return <NotificationPreview c={c} />;
    case 'referral_campaign':
      return <ReferralPreview c={c} />;
    case 'cms_page':
      return <CmsPreview c={c} linkedTerms={linkedTerms} />;
  }
}

/** Promotions a banner / page can link to (`PR-0001 · Weekly cashback`), read from the promotions list. */
function usePromotionOptions() {
  const q = useMarketingItems('promotion');
  return (q.data ?? []).filter((r) => r.state !== 'retired').map((r) => ({ value: r.ref, label: `${r.ref} · ${r.title} (${r.state.replace('_', ' ')})` }));
}

function changeNoteHelp(newVersion: boolean) {
  return newVersion ? 'Saving creates a NEW version; the version in force stays in force until the new one is approved.' : 'Saves your draft in place.';
}

// ── create ────────────────────────────────────────────────────────────────────────────────────

export function CreateItem({ kind }: { kind: MarketingKind }) {
  const router = useRouter();
  const tab = tabOf(kind);
  const promotions = usePromotionOptions();
  const [content, setContent] = React.useState<Content>(() => defaultContent(kind));
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [open, setOpen] = React.useState(false);
  const create = useCreateItem();
  const specs = fieldsFor(kind, content, { promotions });
  const text = useTextFieldErrors(kind, content);
  const changeContent = (next: Content) => {
    setContent(next);
    setErrors((shown) => revalidateShown(kind, next, shown));
  };
  const start = () => {
    const e = validateContent(kind, content);
    setErrors(e);
    if (Object.keys(e).length === 0) setOpen(true);
  };
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <MarketingHeader
        crumb={`New ${tab.noun}`}
        title={`New ${tab.noun}`}
        description="A new item starts as a draft. It is not visible to players until a second admin with the compliance review permission approves it."
      />
      <div className="grid gap-4 laptop:grid-cols-[1fr_380px]">
        <div className="flex min-w-0 flex-col gap-4">
          <Panel title="Content" demo>
            <ContentForm specs={specs} value={content} onChange={changeContent} errors={{ ...text.fromServer, ...text.live, ...errors }} />
            {Object.keys(errors).length > 0 ? <p role="alert" className="mt-3 text-body-s text-text-danger">Fix the highlighted fields — {Object.keys(errors).length} to go.</p> : null}
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="primary" onClick={start} className="max-tablet:min-h-11 max-tablet:flex-1">Create draft</Button>
              <Button variant="secondary" onClick={() => router.push(tab.href)} className="max-tablet:min-h-11 max-tablet:flex-1">Cancel</Button>
            </div>
          </Panel>
          <Panel title="Preview · player app" demo>
            <Preview kind={kind} content={content} linkedTerms={null} />
          </Panel>
        </div>
        <Panel title="What happens next" icon={ShieldCheck}>
          <ol className="flex flex-col gap-2 text-body-s text-text-secondary">
            <li>1. You save a draft (version 1) with a change note.</li>
            <li>2. You submit it. The automated checks run and are shown to the reviewer; the version becomes read-only.</li>
            <li>3. A different admin with the compliance review permission approves with a checklist, a reason and 2FA — or requests changes.</li>
            <li>4. Approved content goes live on its real schedule. Editing it later creates a new version that needs its own review.</li>
          </ol>
          <p className="mt-3 text-caption text-text-tertiary">Nothing here edits a balance, wagering progress, a ranking or a prize, creates a bonus, or messages a player who has not opted in.</p>
        </Panel>
      </div>
      <ReasonDialog
        open={open}
        onOpenChange={setOpen}
        title={`Create ${tab.noun} draft`}
        description="The change note is the first line of this item’s audit trail."
        mfa={false}
        confirmLabel="Create draft"
        reasonPlaceholder="What is this for? (for example: December cashback reminder)"
        onSubmit={async (v) => {
          // a refusal of the text itself (400) is also shown next to the field that holds it
          const res = await create.mutateAsync({ kind, content, reason: v.reason }).catch((err: unknown) => {
            text.remember(err, content);
            throw err;
          });
          toast({ type: 'success', title: `${res.ref} created`, description: 'Draft v1 saved.' });
          router.push(`/admin/marketing/items/${res.id}`);
        }}
      />
    </div>
  );
}

// ── versions, comments, audit ─────────────────────────────────────────────────────────────────

function Versions({ d }: { d: MarketingItemDetail }) {
  const [from, setFrom] = React.useState<number | null>(null);
  const latest = d.versions[0]!;
  const base = d.versions.find((v) => v.version === (from ?? d.liveVersion ?? latest.version - 1));
  const changes = base && base.version !== latest.version ? diffContent(base.content, latest.content) : [];
  return (
    <Panel title="Versions" icon={History} description="Immutable once submitted · editing creates the next version">
      <ul className="flex flex-col gap-2">
        {d.versions.map((v) => (
          <li key={v.version} className="flex items-start justify-between gap-2 text-body-s">
            <span className="flex flex-col">
              <span className="text-label-m text-text-primary">v{v.version} · {v.status.replace('_', ' ')}{v.version === d.liveVersion ? ' · in force' : ''}</span>
              <span className="text-caption text-text-tertiary">{v.author.name} · {dt(v.createdAt)}{v.decidedBy ? ` · ${v.decidedBy.name}` : ''}</span>
              <span className="text-caption text-text-secondary">{v.changeNote}</span>
            </span>
            {v.version !== latest.version ? (
              <Button variant="ghost" size="s" onClick={() => setFrom(v.version)} aria-label={`Compare v${v.version} with v${latest.version}`} className="max-tablet:min-h-11">
                <GitCompare aria-hidden />
                Compare
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {base && base.version !== latest.version ? (
        <div className="mt-3 flex flex-col gap-2">
          <p className="text-label-s text-text-tertiary">Changes since v{base.version} → v{latest.version} · {changes.length} field{changes.length === 1 ? '' : 's'}</p>
          {changes.length === 0 ? <p className="text-caption text-text-secondary">No copy changed.</p> : null}
          {changes.map((c) => (
            <div key={c.field} className="flex flex-col gap-1">
              <p className="text-caption text-text-tertiary">{fieldLabel(c.field)}</p>
              {c.before !== null ? <p className="rounded-sm bg-status-danger-tint px-2 py-1 text-body-s text-text-primary"><span aria-hidden className="mr-1.5 text-text-danger">−</span><span className="sr-only">Removed: </span>{c.before}</p> : null}
              {c.after !== null ? <p className="rounded-sm bg-status-success-tint px-2 py-1 text-body-s text-text-primary"><span aria-hidden className="mr-1.5 text-text-success">+</span><span className="sr-only">Added: </span>{c.after}</p> : null}
            </div>
          ))}
        </div>
      ) : null}
    </Panel>
  );
}

function Comments({ d }: { d: MarketingItemDetail }) {
  const [body, setBody] = React.useState('');
  const post = useCommentItem(d.id);
  const [err, setErr] = React.useState<string | null>(null);
  return (
    <Panel title="Comments" icon={MessageSquare} description="Between author and reviewer · append-only">
      {d.comments.length === 0 ? <p className="text-body-s text-text-secondary">No comments yet.</p> : null}
      <ul className="flex flex-col gap-3">
        {d.comments.map((c) => (
          <li key={c.id} className="rounded-md bg-bg-secondary p-3">
            <p className="text-caption text-text-tertiary">{c.author.name} · v{c.version} · {dt(c.createdAt)}</p>
            <p className="text-body-s text-text-primary">{c.body}</p>
          </li>
        ))}
      </ul>
      <form
        className="mt-3 flex flex-col gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          setErr(null);
          try {
            await post.mutateAsync({ version: d.latestVersion, body });
            setBody('');
          } catch (e) {
            setErr(
              writeOutcomeUnknown(e)
                ? 'We did not get an answer, so the comment may already be saved. Check the comments above before posting it again.'
                : 'The comment could not be saved. Nothing was changed — try again.',
            );
          }
        }}
      >
        <Field label="Add a comment" error={err ?? undefined} hideLabel>
          <Textarea rows={2} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Add a comment for the author or the reviewer" />
        </Field>
        <div><Button type="submit" variant="secondary" size="s" disabled={body.trim().length < 2} loading={post.isPending} className="max-tablet:min-h-11">Post comment</Button></div>
      </form>
    </Panel>
  );
}

function AuditTrail({ d }: { d: MarketingItemDetail }) {
  return (
    <Panel title="Audit trail" icon={ListChecks} description="Hash-chained · every step has a reason">
      <ol className="flex flex-col gap-2.5">
        {d.auditTrail.map((a) => (
          <li key={a.seq} className="flex flex-col gap-0.5 border-l-2 border-border-default pl-3">
            <p className="text-label-m text-text-primary">{a.action.replace('marketing.', '').replace(/_/g, ' ')}</p>
            <p className="text-caption text-text-secondary">{a.actor ?? 'System'}{a.reason ? ` — ${a.reason}` : ''}</p>
            <p className="font-mono text-mono-s text-text-tertiary">#{a.seq} · {dt(a.at)} · {a.hash.slice(0, 10)}…</p>
          </li>
        ))}
      </ol>
    </Panel>
  );
}

// ── review ────────────────────────────────────────────────────────────────────────────────────

function ReviewPanel({ d }: { d: MarketingItemDetail }) {
  const [ticked, setTicked] = React.useState<string[]>([]);
  const [dialog, setDialog] = React.useState<'approve' | 'changes' | null>(null);
  const review = useReviewItem(d.id);
  const all = REVIEW_CHECKLIST.every((c) => ticked.includes(c.key));
  const blocked = d.report.blocking > 0;
  const latest = d.versions[0]!;
  return (
    <Panel title="Compliance review" icon={ShieldCheck} description={`v${latest.version} submitted by ${latest.author.name}${latest.submittedAt ? ` · ${dt(latest.submittedAt)}` : ''}`}>
      <div className="flex flex-col gap-3">
        {latest.submitNote ? <p className="rounded-md bg-bg-secondary p-3 text-body-s text-text-secondary">“{latest.submitNote}”</p> : null}
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-label-m text-text-primary">Checklist (every item, to approve)</legend>
          {REVIEW_CHECKLIST.map((c) => (
            <CheckboxField key={c.key} label={c.label} checked={ticked.includes(c.key)} onCheckedChange={(v) => setTicked((t) => (v === true ? [...t, c.key] : t.filter((k) => k !== c.key)))} />
          ))}
        </fieldset>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => setDialog('approve')} disabled={!all || blocked} className="max-tablet:min-h-11 max-tablet:flex-1">Approve</Button>
          <Button variant="secondary" onClick={() => setDialog('changes')} className="max-tablet:min-h-11 max-tablet:flex-1">Request changes</Button>
        </div>
        <p className="text-caption text-text-tertiary">
          {blocked ? `Approve stays disabled while ${d.report.blocking} blocking finding${d.report.blocking === 1 ? ' is' : 's are'} open.` : !all ? 'Tick every checklist item to approve.' : 'Approval needs a reason and a fresh authenticator code, and is recorded in the audit log.'}
        </p>
      </div>
      <ReasonDialog
        open={dialog === 'approve'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Approve ${d.ref} v${latest.version}`}
        description="The approved version goes live on its real schedule. The author cannot approve their own work."
        mfa
        fourEyes="You are the second pair of eyes: the author of this version cannot approve it."
        confirmLabel="Approve"
        reasonPlaceholder="What did you check? Written to the audit log."
        onSubmit={async (v) => {
          const res = await review.mutateAsync({ version: latest.version, decision: 'approve', reason: v.reason, checklist: ticked, mfaCode: v.mfaCode! });
          toast({ type: 'success', title: `${d.ref} approved`, description: `Now ${res.state.replace('_', ' ')}.` });
        }}
      />
      <ReasonDialog
        open={dialog === 'changes'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Request changes · ${d.ref} v${latest.version}`}
        description="The author sees your reason, saves a new version and submits it again."
        mfa={false}
        confirmLabel="Request changes"
        reasonPlaceholder={d.report.blocking ? `${d.report.blocking} blocking finding${d.report.blocking === 1 ? '' : 's'}: say what must change` : 'Say what must change'}
        onSubmit={async (v) => {
          await review.mutateAsync({ version: latest.version, decision: 'request_changes', reason: v.reason, checklist: [] });
          toast({ type: 'success', title: 'Changes requested', description: 'Sent to the author.' });
        }}
      />
    </Panel>
  );
}

// ── the workspace ─────────────────────────────────────────────────────────────────────────────

export function ItemWorkspace({ id, embedded }: { id: string; embedded?: boolean }) {
  const query = useMarketingItem(id);
  return (
    <QueryView query={query} skeleton={<PageSkeleton tiles={0} rows={6} />}>
      {(d) => <WorkspaceBody key={d.id + d.latestVersion + d.review.status} d={d} embedded={embedded} />}
    </QueryView>
  );
}

function WorkspaceBody({ d, embedded }: { d: MarketingItemDetail; embedded?: boolean }) {
  const kind = d.kind;
  const tab = tabOf(kind);
  const latest = d.versions[0]!;
  const promotions = usePromotionOptions();
  const [content, setContent] = React.useState<Content>(latest.content);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [dialog, setDialog] = React.useState<'save' | 'submit' | 'retire' | null>(null);
  const save = useSaveItem(d.id);
  const submit = useSubmitItem(d.id);
  const retire = useRetireItem(d.id);
  const dirty = JSON.stringify(content) !== JSON.stringify(latest.content);
  const newVersion = latest.status !== 'draft';
  const specs = fieldsFor(kind, content, { promotions });
  const editable = d.you.canEdit;
  const title = marketingTitle(kind, content);
  const queryClient = useQueryClient();
  const text = useTextFieldErrors(kind, content);
  // the SERVER's blocking public_text findings of the saved version, next to the field that holds the text (until it is edited)
  const findings = React.useMemo(() => textFindingsByField(d.report.findings, latest.content, content), [d.report.findings, latest.content, content]);
  const changeContent = (next: Content) => {
    setContent(next);
    setErrors((shown) => revalidateShown(kind, next, shown));
  };
  const textBlocked = d.report.checks.some((c) => c.key === 'public_text' && c.state === 'fail');
  const textFindings = d.report.findings.filter((f) => f.check === 'public_text');

  const startSave = () => {
    const e = validateContent(kind, content);
    setErrors(e);
    if (Object.keys(e).length === 0) setDialog('save');
  };

  const header = embedded ? null : (
    <MarketingHeader
      crumb={`${d.ref}`}
      title={`${d.ref} · ${title}`}
      badges={<ItemStatePill state={d.state} />}
      description={
        <>
          {tab.label.replace(/s$/, '')} · version {latest.version}
          {d.liveVersion && d.liveVersion !== latest.version ? ` (v${d.liveVersion} stays in force until this one is approved)` : ''}. {d.review.status === 'changes_requested' ? 'Changes were requested: save a new version and submit it again.' : 'Every change needs a second admin’s approval before it reaches players.'}
        </>
      }
      actions={
        <>
          {d.you.canRetire ? (
            <Button variant="secondary" size="m" onClick={() => setDialog('retire')} leadingIcon={<Ban aria-hidden />} className="max-tablet:min-h-11">Retire</Button>
          ) : null}
          {d.you.canSubmit ? (
            <Button variant="primary" size="m" onClick={() => setDialog('submit')} leadingIcon={<Send aria-hidden />} disabled={dirty} title={dirty ? 'Save your changes first' : undefined} className="max-tablet:min-h-11">Submit for compliance review</Button>
          ) : null}
        </>
      }
    />
  );

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {header}
      {d.retired ? (
        <Alert type="info" title="Retired">This item was taken down by {d.retired.by ?? 'an admin'} on {dt(d.retired.at)}: “{d.retired.reason}”. It is no longer shown to players.</Alert>
      ) : null}
      <StepFlow state={d.state} review={d.review.status} earlierLive={d.liveVersion !== null && d.liveVersion !== d.latestVersion} />
      {d.review.status === 'changes_requested' && d.versions.find((v) => v.version === latest.version)?.decisionReason ? (
        <Warn>Changes requested by {latest.decidedBy?.name ?? 'the reviewer'}: {latest.decisionReason}</Warn>
      ) : null}
      <div className="grid gap-4 laptop:grid-cols-[1fr_380px]">
        <div className="flex min-w-0 flex-col gap-4">
          <Panel
            title={embedded ? `${d.ref} · ${title}` : 'Content'}
            demo
            description={editable ? changeNoteHelp(newVersion) : d.retired ? 'Retired items are read-only.' : latest.status === 'in_review' ? 'In review: the version is read-only until the reviewer decides.' : 'Your role cannot edit this item.'}
            actions={embedded ? <span className="inline-flex items-center gap-2"><ItemStatePill state={d.state} />{d.state === 'draft' || d.state === 'in_review' || d.state === 'changes_requested' ? null : <ReviewPill row={d} />}</span> : undefined}
          >
            <ContentForm specs={specs} value={content} onChange={changeContent} disabled={!editable} errors={{ ...text.fromServer, ...text.live, ...findings, ...errors }} />
            {editable ? (
              <div className="mt-4 flex flex-wrap gap-2">
                <Button variant="primary" onClick={startSave} disabled={!dirty} className="max-tablet:min-h-11 max-tablet:flex-1">{newVersion ? `Save as v${latest.version + 1}` : 'Save draft'}</Button>
                <Button variant="secondary" onClick={() => { setContent(latest.content); setErrors({}); }} disabled={!dirty} className="max-tablet:min-h-11 max-tablet:flex-1">Discard changes</Button>
                {embedded && d.you.canSubmit ? <Button variant="secondary" onClick={() => setDialog('submit')} disabled={dirty} leadingIcon={<Send aria-hidden />} className="max-tablet:min-h-11 max-tablet:flex-1">Submit for review</Button> : null}
              </div>
            ) : (
              <p className="mt-3 flex items-start gap-2 text-caption text-text-tertiary"><Lock aria-hidden className="mt-0.5 size-4 shrink-0" />{d.you.reviewBlockedReason ?? 'Read-only.'}</p>
            )}
          </Panel>
          <Panel title="Preview · player app" demo description={`Rendered from the ${dirty ? 'unsaved edits' : `saved v${latest.version}`}`}>
            <Preview kind={kind} content={content} linkedTerms={d.linkedPromotion?.keyTerms ?? null} />
            {d.linkedPromotion ? <p className="mt-3 text-caption text-text-tertiary">Linked promotion {d.linkedPromotion.ref} · {d.linkedPromotion.title} · {d.linkedPromotion.approved ? 'approved' : 'not approved yet — this blocks approval'}</p> : null}
          </Panel>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <Panel title="Automated checks" icon={ShieldCheck} description={dirty ? 'Of the saved version — save to re-run' : 'Run again on every read, and stored when the version is submitted'}>
            <ChecksList checks={d.report.checks} />
            {d.report.findings.length > 0 ? <div className="mt-4 border-t border-border-subtle pt-4"><FindingsList report={d.report} /></div> : null}
          </Panel>
          {d.you.canReview ? <ReviewPanel d={d} /> : d.you.reviewBlockedReason ? (
            <Panel title="Compliance review" icon={ShieldCheck}>
              <p className="flex items-start gap-2 text-body-s text-text-secondary"><Lock aria-hidden className="mt-0.5 size-4 shrink-0" />{d.you.reviewBlockedReason}</p>
            </Panel>
          ) : null}
          <Versions d={d} />
          <Comments d={d} />
          <AuditTrail d={d} />
        </div>
      </div>

      <ReasonDialog
        open={dialog === 'save'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={newVersion ? `Save as version ${latest.version + 1}` : 'Save draft'}
        description={changeNoteHelp(newVersion)}
        mfa={false}
        confirmLabel={newVersion ? 'Save new version' : 'Save draft'}
        reasonPlaceholder="What changed and why? (the change note)"
        onSubmit={async (v) => {
          const res = await save.mutateAsync({ content, baseVersion: latest.version, reason: v.reason }).catch((err: unknown) => {
            text.remember(err, content);
            throw err;
          });
          toast({ type: 'success', title: `${res.ref} v${res.version} saved`, description: res.newVersion ? 'A new draft version was created.' : 'Draft updated.' });
        }}
      />
      <ReasonDialog
        open={dialog === 'submit'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Submit ${d.ref} v${latest.version} for compliance review`}
        description={
          textBlocked
            ? 'This version holds text the server will not put into review: a link, contact detail, markup or a request for credentials. Edit the draft and save it first. If you send it anyway, the server decides and says why.'
            : d.report.blocking > 0
              ? `${d.report.blocking} blocking finding${d.report.blocking === 1 ? '' : 's'} will be shown to the reviewer and stop approval. Fix them first, or submit anyway to get the reviewer’s decision.`
              : 'The version becomes read-only. A different admin with the compliance review permission decides.'
        }
        summary={
          textBlocked ? (
            <ul data-testid="submit-text-findings" className="flex flex-col gap-1.5 text-body-s">
              {textFindings.map((f) => (
                <li key={f.n} className="flex flex-col">
                  <span className="text-label-m text-text-danger">{f.title}</span>
                  <span className="text-text-secondary">{f.detail}</span>
                </li>
              ))}
            </ul>
          ) : undefined
        }
        mfa={false}
        confirmLabel="Submit for review"
        reasonPlaceholder="Note to the reviewer: what changed, what to look at"
        onSubmit={async (v) => {
          // 400 PUBLIC_TEXT: the server refused the text. The dialog shows its sentence; the page reloads the findings it names.
          const res = await submit.mutateAsync({ version: latest.version, reason: v.reason }).catch(async (err: unknown) => {
            if (err instanceof ApiRequestError && err.details?.reason === 'PUBLIC_TEXT') await queryClient.invalidateQueries({ queryKey: growthKeys.all });
            throw err;
          });
          toast({ type: 'success', title: `${res.ref} submitted`, description: `${res.blocking} blocking · ${res.warnings} warning${res.warnings === 1 ? '' : 's'}` });
        }}
      />
      <RetireDialog d={d} open={dialog === 'retire'} onOpenChange={(o) => !o && setDialog(null)} onRetire={(reason) => retire.mutateAsync({ reason })} />
    </div>
  );
}

/**
 * Retire = take the item down for players. It needs a reason only (no second admin reviews it in this build), so the dialog says
 * WHAT is removed and WHO sees it now, and for a service / regulatory notice or a legal page asks for an explicit tick first
 * (never pre-ticked): those carry information players may rely on (verify3 truth#9).
 */
function RetireDialog({ d, open, onOpenChange, onRetire }: { d: MarketingItemDetail; open: boolean; onOpenChange: (o: boolean) => void; onRetire: (reason: string) => Promise<unknown> }) {
  const impact = retireImpact(d);
  const [ack, setAck] = React.useState(false);
  useResetOnOpen(open, () => setAck(false));
  const needsAck = impact.essential && impact.live;
  return (
    <ReasonDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Retire ${d.ref}`}
      description={`Takes this ${impact.what} down. The history stays and the audit log records your reason. Retiring needs your reason only — no second admin reviews it in this build.`}
      mfa={false}
      confirmLabel="Retire"
      confirmVariant="danger"
      reasonPlaceholder="Why is it taken down?"
      blockedBecause={needsAck && !ack ? 'Tick the box above to confirm you checked that players no longer need it.' : null}
      summary={
        <dl className="grid gap-1 text-body-s">
          <div className="flex flex-wrap gap-x-2"><dt className="text-text-tertiary">Removing</dt><dd className="text-text-primary">{d.title} · {impact.what}</dd></div>
          <div className="flex flex-wrap gap-x-2"><dt className="text-text-tertiary">Seen now by</dt><dd className="min-w-0 text-text-primary">{impact.who}</dd></div>
        </dl>
      }
      onSubmit={async (v) => {
        await onRetire(v.reason);
        toast({ type: 'success', title: `${d.ref} retired` });
      }}
    >
      {needsAck ? (
        <CheckboxField
          label="This notice or page is no longer needed"
          description="It is a service or regulatory notice, or a legal page: players lose it the moment you confirm."
          checked={ack}
          onCheckedChange={(c) => setAck(c === true)}
        />
      ) : null}
    </ReasonDialog>
  );
}

/** An item page: the empty state when nothing is selected. */
export function NoItemSelected({ kind }: { kind: MarketingKind }) {
  return <EmptyState type="no-data" title="Nothing selected" description={`Select a ${tabOf(kind).noun} from the list to edit it, or create a new one.`} />;
}
