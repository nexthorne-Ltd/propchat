'use client';

import React, { useEffect, useState } from 'react';
import { BellRing, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { errorMessage } from '@/lib/errors/user-error';
import {
  currentPushSubscription,
  enablePush,
  keepPushSubscriptionFresh,
  nativeState,
  pushSupport,
  type NativeBridgeState,
} from '@/lib/push/client';

const DISMISS_KEY = 'zentry-push-banner-dismissed';

function dismissedBefore(): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Asks once, at the top of the inbox, to turn on notifications for this
 * device. Shown only where notifications can actually arrive and nobody has
 * been asked yet: a browser whose permission is still "default", or the
 * Android app before its first permission prompt. Also keeps an existing
 * subscription or app token saved for the signed-in agent
 * (keepPushSubscriptionFresh).
 */
export function PushPromptBanner({ workspaceId, className }: { workspaceId: string; className?: string }) {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => keepPushSubscriptionFresh(workspaceId), [workspaceId]);

  useEffect(() => {
    let live = true;
    const support = pushSupport();
    if (support === 'native') {
      // The app reports its permission after the page loads, and again later.
      const decide = (s: NativeBridgeState | null) => {
        if (live) setShow(Boolean(s && s.permission === 'undetermined' && !dismissedBefore()));
      };
      const onState = (e: CustomEvent<NativeBridgeState>) => decide(e.detail);
      window.addEventListener('zentry-native-push', onState);
      void Promise.resolve().then(() => decide(nativeState()));
      return () => {
        live = false;
        window.removeEventListener('zentry-native-push', onState);
      };
    }
    (async () => {
      if (support !== 'supported' || Notification.permission !== 'default' || dismissedBefore()) return;
      const sub = await currentPushSubscription().catch(() => null);
      if (live && !sub) setShow(true);
    })();
    return () => {
      live = false;
    };
  }, [workspaceId]);

  if (!show) return null;

  const dismiss = () => {
    setShow(false);
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // Not remembered; it comes back next time.
    }
  };

  const turnOn = async () => {
    setBusy(true);
    setError(null);
    try {
      await enablePush(workspaceId);
      setShow(false);
    } catch (e) {
      setError(errorMessage(e) || 'Could not turn notifications on.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={cn('bg-accent-soft border border-accent/25 rounded-xl px-2.5 py-1.5 text-ink animate-fade-in', className)}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <div className="w-6 h-6 rounded-lg bg-accent text-accent-ink flex items-center justify-center shrink-0">
            <BellRing className="w-3.5 h-3.5" aria-hidden />
          </div>
          <span className="text-xs font-semibold truncate">Get message notifications on this device</span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button type="button" onClick={turnOn} disabled={busy} className="btn btn-xs btn-primary">
            {busy ? 'Turning on…' : 'Turn on'}
          </button>
          <button
            type="button"
            onClick={dismiss}
            className="w-6 h-6 rounded-md flex items-center justify-center text-ink-3 hover:text-ink hover:bg-surface-2"
            aria-label="Dismiss"
          >
            <X className="w-3.5 h-3.5" aria-hidden />
          </button>
        </div>
      </div>
      {error && (
        <p role="alert" className="mt-1 text-2xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
