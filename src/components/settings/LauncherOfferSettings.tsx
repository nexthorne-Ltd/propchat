'use client';

import React, { useMemo, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { Field, Input } from '@/components/ui/Input';
import { useToast } from '@/components/ui/Toast';
import type { Workspace } from '@/types/database';
import { SaveBar, SettingsCard, useReportDirty } from './parts';
import { updateLauncherOfferAction } from '@/app/actions/admin';
import { errorMessage } from '@/lib/errors/user-error';
import { DEFAULT_BRAND_COLOR } from '@/lib/brand';
import {
  LAUNCHER_OFFER_LIMITS,
  isOfferUrl,
  normalizeLauncherOffer,
  offerIsLive,
  type LauncherOffer,
} from '@/lib/widget/launcher-offer';

/**
 * Settings → Chat widget → Offer banner: a promotion shown above the chat
 * launcher on the customer's site ("BOGO · Buy 1, Get 2 Accounts · UP TO 75%
 * OFF · Claim now"). It takes the widget's brand colours; the coupon pill is
 * red. The rules (https links only, lengths) are in lib/widget/launcher-offer.
 */
export function LauncherOfferSettings({
  workspace,
  onWorkspaceUpdated,
}: {
  workspace: Workspace;
  onWorkspaceUpdated?: (w: Workspace) => void;
}) {
  const toast = useToast();
  const config = workspace.navbar_trigger_config as { launcher_offer?: unknown; widget_secondary_color?: string } | null;
  const saved = useMemo(() => normalizeLauncherOffer(config?.launcher_offer), [config?.launcher_offer]);
  const [offer, setOffer] = useState<LauncherOffer>(saved);
  // The link as typed: kept apart so a half-typed address isn't wiped.
  const [url, setUrl] = useState(saved.url);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const draft: LauncherOffer = { ...offer, url: url.trim() };
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  useReportDirty(dirty);

  const urlError = url.trim() && !isOfferUrl(url.trim()) ? 'Use a full https:// link, for example https://yourfirm.com/offers' : null;

  const edit = (p: Partial<LauncherOffer>) => {
    setOffer((o) => ({ ...o, ...p }));
    setJustSaved(false);
    setError(null);
  };

  async function save() {
    if (urlError) {
      setError(urlError);
      return;
    }
    if (draft.enabled && !draft.title.trim()) {
      setError('Add a headline for the offer.');
      return;
    }
    if (draft.enabled && !draft.url) {
      setError('Add the Claim link.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await updateLauncherOfferAction(workspace.id, draft);
      onWorkspaceUpdated?.(res.workspace);
      setOffer(res.offer);
      setUrl(res.offer.url);
      setJustSaved(true);
      toast.success(res.offer.enabled ? 'Offer saved. Visitors see it on their next page load.' : 'Offer saved and switched off.');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  const brand = workspace.brand_color || DEFAULT_BRAND_COLOR;
  const brand2 = config?.widget_secondary_color || brand;

  return (
    <div className="space-y-6">
      <SettingsCard
        title="Offer banner"
        description="A promotion shown above the chat button on your website, in your widget's colours. Visitors can close it; a new offer shows again."
      >
        <div className="flex items-center justify-between gap-4 rounded-lg border border-line p-3">
          <div>
            <div className="text-ui font-medium text-ink">Show the offer</div>
            <p className="text-xs text-ink-3">Only shown with a headline and a Claim link.</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={offer.enabled}
            aria-label="Show the offer banner"
            onClick={() => edit({ enabled: !offer.enabled })}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${offer.enabled ? 'bg-accent border-accent' : 'bg-surface-3 border-line'}`}
          >
            <span
              className={`inline-block h-4 w-4 rounded-full bg-surface shadow transition-transform ${offer.enabled ? 'translate-x-6' : 'translate-x-1'}`}
            />
          </button>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 mt-4">
          <Field label="Label" hint="Small pill before the headline. Optional.">
            <Input value={offer.badge} maxLength={LAUNCHER_OFFER_LIMITS.badge} placeholder="BOGO" onChange={(e) => edit({ badge: e.target.value })} />
          </Field>
          <Field label="Headline">
            <Input
              value={offer.title}
              maxLength={LAUNCHER_OFFER_LIMITS.title}
              placeholder="Buy 1, Get 2 Accounts"
              onChange={(e) => edit({ title: e.target.value })}
            />
          </Field>
          <Field label="Coupon code or discount" hint="Shown in red. Optional.">
            <Input
              value={offer.coupon}
              maxLength={LAUNCHER_OFFER_LIMITS.coupon}
              placeholder="UP TO 75% OFF"
              onChange={(e) => edit({ coupon: e.target.value })}
            />
          </Field>
          <Field label="Button text">
            <Input
              value={offer.cta_label}
              maxLength={LAUNCHER_OFFER_LIMITS.cta}
              placeholder="Claim now"
              onChange={(e) => edit({ cta_label: e.target.value })}
            />
          </Field>
          <Field label="Claim link" hint="Opens in a new tab." error={urlError} className="sm:col-span-2">
            <Input
              type="url"
              inputMode="url"
              value={url}
              maxLength={LAUNCHER_OFFER_LIMITS.url}
              placeholder="https://yourfirm.com/offers"
              onChange={(e) => {
                setUrl(e.target.value);
                setJustSaved(false);
                setError(null);
              }}
            />
          </Field>
        </div>
      </SettingsCard>

      <SettingsCard title="Preview" description={offerIsLive(draft) ? 'How it looks above the chat button.' : 'Switch it on and add a headline and a link to show it.'}>
        <div className="rounded-lg bg-invert p-6 flex justify-center">
          {/* Brand colours are the customer's content, as in the widget itself. */}
          <div
            className="w-full max-w-[340px] rounded-2xl px-4 py-3.5 border border-invert-2 shadow-lg"
            style={{ background: `linear-gradient(135deg, ${brand}, ${brand2})`, opacity: offerIsLive(draft) ? 1 : 0.55 }}
          >
            <div className="flex items-center gap-2 min-w-0">
              {offer.badge && (
                <span className="shrink-0 rounded-full bg-surface text-ink px-2.5 py-0.5 text-xs font-extrabold uppercase tracking-wide">
                  {offer.badge}
                </span>
              )}
              <span className="text-md font-semibold text-invert-ink truncate">{offer.title || 'Your headline'}</span>
            </div>
            <div className="mt-2.5 flex items-center justify-between gap-2">
              {offer.coupon ? (
                <span className="rounded-full bg-danger text-ink-inv px-2.5 py-0.5 text-xs font-extrabold uppercase tracking-wide">
                  {offer.coupon}
                </span>
              ) : (
                <span />
              )}
              <span className="inline-flex items-center gap-1 text-sm font-semibold text-invert-ink">
                {offer.cta_label || 'Claim now'}
                <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
              </span>
            </div>
          </div>
        </div>
      </SettingsCard>

      <SaveBar
        dirty={dirty}
        saving={saving}
        saved={justSaved && !dirty}
        error={error}
        onSave={() => void save()}
        onDiscard={() => {
          setOffer(saved);
          setUrl(saved.url);
          setError(null);
        }}
      />
    </div>
  );
}
