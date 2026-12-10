'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { BellRing, BellOff, Send } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors/user-error';
import { disablePush, enablePush, pushBlocked, pushIsOn, pushSupport, type PushSupport } from '@/lib/push/client';
import { sendTestPushAction } from '@/app/actions/push';
import { SettingsCard } from './parts';

type Status = 'loading' | 'on' | 'off' | 'blocked';

/**
 * "This device": turns phone/browser notifications on or off for the device
 * the agent is using right now. Which events notify is the "In-app & phone"
 * column of the preferences table.
 */
export function PushNotificationsCard({ workspaceId }: { workspaceId: string }) {
  const toast = useToast();
  const [support, setSupport] = useState<PushSupport | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const [busy, setBusy] = useState<'toggle' | 'test' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const s = pushSupport();
    let next: Status = 'off';
    if (s === 'supported' || s === 'native') {
      if (pushBlocked()) next = 'blocked';
      else next = (await pushIsOn()) ? 'on' : 'off';
    }
    setSupport(s);
    setStatus(next);
  }, []);

  useEffect(() => {
    // After the first paint: the browser APIs it reads don't exist on the server.
    void Promise.resolve().then(refresh);
    // In the Android app the permission and token arrive from the app later.
    const onNative = () => void refresh();
    window.addEventListener('zentry-native-push', onNative);
    return () => window.removeEventListener('zentry-native-push', onNative);
  }, [refresh]);

  async function toggle() {
    setBusy('toggle');
    setError(null);
    try {
      if (status === 'on') {
        await disablePush(workspaceId);
        toast.success('Notifications turned off for this device.');
      } else {
        await enablePush(workspaceId);
        toast.success('Notifications are on for this device.');
      }
    } catch (e) {
      setError(errorMessage(e) || 'Something went wrong. Try again.');
    } finally {
      setBusy(null);
      await refresh();
    }
  }

  async function test() {
    setBusy('test');
    setError(null);
    try {
      const res = await sendTestPushAction(workspaceId);
      if (!res.success) setError(res.error);
      else toast.success('Test sent. It should appear in a few seconds.');
    } catch (e) {
      setError(errorMessage(e) || 'Could not send the test.');
    } finally {
      setBusy(null);
    }
  }

  const hint =
    support === 'ios_needs_install'
      ? 'On iPhone and iPad, notifications work only in the installed app: tap Share, then "Add to Home Screen", open Zentry from your Home Screen and turn them on there.'
      : support === 'development'
        ? 'Notifications work on the deployed app. The development server turns the service worker off.'
        : support === 'unsupported'
          ? 'This browser cannot receive notifications. Use Chrome, Edge, Firefox or the installed app.'
          : status === 'blocked' && support === 'native'
            ? 'Notifications are off for the Zentry app. "Turn on" opens Android Settings: allow notifications there, then come back.'
            : status === 'blocked'
              ? 'Notifications are blocked for this site. Allow them in your browser or phone settings, then reload.'
              : null;

  return (
    <SettingsCard
      title="Phone & browser notifications"
      description="Get new chats and customer replies on this device even when Zentry is closed. Turn it on separately on each phone or computer you use."
    >
      <div className="flex flex-wrap items-center gap-3">
        {status === 'loading' ? (
          <div className="skeleton h-9 w-48 rounded-md" aria-label="Checking this device" />
        ) : (
          <>
            <Badge tone={status === 'on' ? 'success' : status === 'blocked' ? 'danger' : 'neutral'}>
              {status === 'on' ? 'On for this device' : status === 'blocked' ? 'Blocked' : 'Off for this device'}
            </Badge>
            {(support === 'native' || (support === 'supported' && status !== 'blocked')) && (
              <Button variant={status === 'on' ? 'secondary' : 'primary'} size="sm" loading={busy === 'toggle'} disabled={busy !== null} onClick={toggle}>
                {status === 'on' ? <BellOff className="w-4 h-4" aria-hidden /> : <BellRing className="w-4 h-4" aria-hidden />}
                {status === 'on' ? 'Turn off' : 'Turn on notifications'}
              </Button>
            )}
            {status === 'on' && (
              <Button variant="ghost" size="sm" loading={busy === 'test'} disabled={busy !== null} onClick={test}>
                <Send className="w-4 h-4" aria-hidden />
                Send a test
              </Button>
            )}
          </>
        )}
      </div>
      {hint && <p className="mt-3 text-xs text-ink-3">{hint}</p>}
      {error && (
        <p role="alert" className="mt-3 text-xs text-danger">
          {error}
        </p>
      )}
    </SettingsCard>
  );
}
