/**
 * Sends push notifications to agents' devices (server only). Two kinds:
 *
 * - 'web': browsers and the installed PWA, through Web Push. Needs a VAPID key
 *   pair in the environment: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and
 *   VAPID_SUBJECT (a mailto: address or the app's https URL; Apple refuses
 *   pushes without a real one). Generate the pair once with
 *   `npx web-push generate-vapid-keys`. Changing it later invalidates every
 *   subscribed browser, which then has to turn notifications on again.
 * - 'expo': the Android app (mobile/), through Expo's push service, which
 *   forwards to Firebase Cloud Messaging. No server key is needed unless
 *   "enhanced push security" is on in the Expo project; then set
 *   EXPO_ACCESS_TOKEN.
 *
 * A device the push service says is gone (Web Push 404/410, Expo
 * DeviceNotRegistered) is deleted at once; one that keeps failing for other
 * reasons is deleted after MAX_FAILURES, so dead phones don't slow every send.
 */
import webpush from 'web-push';
import { serviceClient } from '@/lib/supabase/service';

const MAX_FAILURES = 5;
const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
/** Must match CHANNEL_ID in mobile/App.tsx: a missing channel hides the notification. */
export const ANDROID_CHANNEL_ID = 'messages';

export interface PushPayload {
  title: string;
  body: string;
  /** Path opened when the notification is tapped, e.g. /dashboard?conversation=… */
  url: string;
  /** Notifications with the same tag replace each other on the device. */
  tag?: string;
  conversationId?: string;
}

export interface PushResult {
  sent: number;
  failed: number;
  removed: number;
  skipped?: 'not_configured' | 'no_devices';
}

let vapidReady: boolean | null = null;

function vapidSubject(): string {
  const explicit = process.env.VAPID_SUBJECT?.trim();
  if (explicit) return explicit;
  const app = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (app && app.startsWith('https://')) return app;
  return 'mailto:notifications@zentry.app';
}

export function vapidPublicKey(): string | null {
  return process.env.VAPID_PUBLIC_KEY?.trim() || process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || null;
}

/** Whether browsers can be pushed to (the Android app needs no keys here). */
export function webPushConfigured(): boolean {
  if (vapidReady !== null) return vapidReady;
  const publicKey = vapidPublicKey();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) {
    vapidReady = false;
    return false;
  }
  try {
    webpush.setVapidDetails(vapidSubject(), publicKey, privateKey);
    vapidReady = true;
  } catch (err) {
    console.error('[Push] VAPID keys are invalid:', err);
    vapidReady = false;
  }
  return vapidReady;
}

export interface DeviceRow {
  id: string;
  agent_id?: string;
  kind: 'web' | 'expo';
  endpoint: string;
  p256dh: string | null;
  auth: string | null;
  failure_count: number;
}

type Outcome = 'sent' | 'gone' | 'failed';

async function sendWeb(row: DeviceRow, payload: PushPayload): Promise<Outcome> {
  if (!row.p256dh || !row.auth) return 'gone';
  // The conversation id without dashes is exactly 32 url-safe characters,
  // the most a topic may be: a newer push replaces one still waiting on a
  // device that was offline, instead of queueing ten.
  const topic = payload.conversationId?.replace(/-/g, '').slice(0, 32) || undefined;
  try {
    await webpush.sendNotification(
      { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
      JSON.stringify(payload),
      { TTL: 60 * 60, urgency: 'high', topic, timeout: 10_000 }
    );
    return 'sent';
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 404 || status === 410) return 'gone';
    console.error('[Push] Web push failed:', status ?? '', (err as Error).message);
    return 'failed';
  }
}

interface ExpoTicket {
  status: 'ok' | 'error';
  message?: string;
  details?: { error?: string };
}

/**
 * One request for all Android devices (Expo takes up to 100 messages per call).
 *
 * No tag here on purpose: on Android a tag replaces the conversation's last
 * notification, so a customer's five lines showed as one and agents thought
 * the others never came. Each message is its own notification, like a
 * messaging app; Android groups them under the app by itself.
 */
async function sendExpo(rows: DeviceRow[], payload: PushPayload): Promise<Outcome[]> {
  const outcomes: Outcome[] = [];
  for (let i = 0; i < rows.length; i += 100) {
    const batch = rows.slice(i, i + 100);
    const messages = batch.map((row) => ({
      to: row.endpoint,
      title: payload.title,
      body: payload.body,
      data: { url: payload.url, conversationId: payload.conversationId ?? null },
      sound: 'default',
      priority: 'high',
      channelId: ANDROID_CHANNEL_ID,
      ttl: 60 * 60,
    }));
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
      const token = process.env.EXPO_ACCESS_TOKEN?.trim();
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(EXPO_PUSH_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify(messages),
        signal: AbortSignal.timeout(10_000),
      });
      const json = (await res.json().catch(() => null)) as { data?: ExpoTicket[] } | null;
      if (!res.ok || !Array.isArray(json?.data)) {
        console.error('[Push] Expo push request failed:', res.status);
        outcomes.push(...batch.map((): Outcome => 'failed'));
        continue;
      }
      batch.forEach((_, j) => {
        const ticket = json.data![j];
        if (ticket?.status === 'ok') outcomes.push('sent');
        else if (ticket?.details?.error === 'DeviceNotRegistered') outcomes.push('gone');
        else {
          console.error('[Push] Expo refused a message:', ticket?.details?.error || ticket?.message);
          outcomes.push('failed');
        }
      });
    } catch (err) {
      console.error('[Push] Expo push crashed:', err);
      outcomes.push(...batch.map((): Outcome => 'failed'));
    }
  }
  return outcomes;
}

/**
 * Sends one notification to every device of the given agents in the workspace.
 * Never throws: a push problem must not affect the chat.
 */
export async function pushToAgents(workspaceId: string, agentIds: string[], payload: PushPayload): Promise<PushResult> {
  const result: PushResult = { sent: 0, failed: 0, removed: 0 };
  if (!agentIds.length) return { ...result, skipped: 'no_devices' };
  try {
    const supabase = serviceClient();
    const { data, error } = await supabase
      .from('agent_push_subscriptions')
      .select(DEVICE_COLUMNS)
      .eq('workspace_id', workspaceId)
      .in('agent_id', agentIds);
    if (error) {
      console.error('[Push] Could not load devices:', error.message);
      return result;
    }
    return await pushToDevices((data as DeviceRow[] | null) || [], payload);
  } catch (err) {
    console.error('[Push] Send crashed:', err);
    return result;
  }
}

/** The columns pushToDevices needs, for callers that load the rows themselves. */
export const DEVICE_COLUMNS = 'id, agent_id, kind, endpoint, p256dh, auth, failure_count';

/**
 * Sends to device rows already loaded (saves a round trip on the path that
 * runs for every customer message). Never throws.
 */
export async function pushToDevices(rows: DeviceRow[], payload: PushPayload): Promise<PushResult> {
  const result: PushResult = { sent: 0, failed: 0, removed: 0 };
  if (!rows.length) return { ...result, skipped: 'no_devices' };
  try {
    const supabase = serviceClient();
    const webOn = webPushConfigured();
    const web = webOn ? rows.filter((r) => r.kind !== 'expo') : [];
    const expo = rows.filter((r) => r.kind === 'expo');
    if (!web.length && !expo.length) return { ...result, skipped: 'not_configured' };

    const [webOutcomes, expoOutcomes] = await Promise.all([
      Promise.all(web.map((row) => sendWeb(row, payload))),
      expo.length ? sendExpo(expo, payload) : Promise.resolve([] as Outcome[]),
    ]);
    const pairs: [DeviceRow, Outcome][] = [
      ...web.map((row, i): [DeviceRow, Outcome] => [row, webOutcomes[i]]),
      ...expo.map((row, i): [DeviceRow, Outcome] => [row, expoOutcomes[i] ?? 'failed']),
    ];

    await Promise.all(
      pairs.map(async ([row, outcome]) => {
        if (outcome === 'sent') {
          result.sent += 1;
          const { error: okError } = await supabase
            .from('agent_push_subscriptions')
            .update({ last_success_at: new Date().toISOString(), failure_count: 0 })
            .eq('id', row.id);
          if (okError) console.error('[Push] Could not record a delivery:', okError.message);
        } else if (outcome === 'gone' || row.failure_count + 1 >= MAX_FAILURES) {
          result.removed += 1;
          const { error: delError } = await supabase.from('agent_push_subscriptions').delete().eq('id', row.id);
          if (delError) console.error('[Push] Could not remove a dead device:', delError.message);
        } else {
          result.failed += 1;
          const { error: failError } = await supabase
            .from('agent_push_subscriptions')
            .update({ failure_count: row.failure_count + 1 })
            .eq('id', row.id);
          if (failError) console.error('[Push] Could not record a failure:', failError.message);
        }
      })
    );
    return result;
  } catch (err) {
    console.error('[Push] Send crashed:', err);
    return result;
  }
}
