'use server';

/**
 * Phone and browser notifications (Web Push) for the signed-in agent's own
 * devices. Any member may manage their own devices ('view'); rows are written
 * through the cookie session, so RLS keeps everyone to their own.
 */
import { getWorkspaceAccess } from '@/lib/team/access';
import { userError } from '@/lib/errors/user-error';
import { pushToAgents, vapidPublicKey, webPushConfigured } from '@/lib/push/send';

export interface PushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** The public key the browser subscribes with; null when push isn't set up on this server. */
export async function getPushConfigAction(workspaceId: string) {
  await getWorkspaceAccess(workspaceId, 'view');
  return { publicKey: webPushConfigured() ? vapidPublicKey() : null };
}

function validSubscription(sub: PushSubscriptionInput | null | undefined): sub is PushSubscriptionInput {
  return Boolean(
    sub &&
      typeof sub.endpoint === 'string' &&
      sub.endpoint.startsWith('https://') &&
      sub.endpoint.length <= 2048 &&
      typeof sub.keys?.p256dh === 'string' &&
      sub.keys.p256dh.length <= 200 &&
      typeof sub.keys?.auth === 'string' &&
      sub.keys.auth.length <= 100
  );
}

export async function savePushSubscriptionAction(
  workspaceId: string,
  subscription: PushSubscriptionInput,
  userAgent?: string | null
) {
  const { supabase } = await getWorkspaceAccess(workspaceId, 'view');
  if (!validSubscription(subscription)) throw userError('This browser gave an invalid notification address.');
  const { error } = await supabase.rpc('fn_save_push_subscription', {
    p_workspace_id: workspaceId,
    p_endpoint: subscription.endpoint,
    p_p256dh: subscription.keys.p256dh,
    p_auth: subscription.keys.auth,
    p_user_agent: (userAgent || '').slice(0, 300) || null,
  });
  if (error) {
    console.error('[Push Error] Saving a device:', error);
    return { success: false as const, error: 'Could not turn notifications on for this device.' };
  }
  return { success: true as const };
}

export async function removePushSubscriptionAction(workspaceId: string, endpoint: string) {
  const { supabase, user } = await getWorkspaceAccess(workspaceId, 'view');
  if (typeof endpoint !== 'string' || !endpoint) return { success: true as const };
  const { error } = await supabase
    .from('agent_push_subscriptions')
    .delete()
    .eq('agent_id', user.id)
    .eq('endpoint', endpoint);
  if (error) {
    console.error('[Push Error] Removing a device:', error);
    return { success: false as const, error: 'Could not turn notifications off for this device.' };
  }
  return { success: true as const };
}

const EXPO_TOKEN = /^Expo(nent)?PushToken\[[^\]]+\]$/;

/**
 * The Android app (mobile/) hands its Expo push token to the dashboard page,
 * which saves it here under the signed-in agent's own session.
 */
export async function saveNativePushTokenAction(workspaceId: string, token: string, platform?: string | null) {
  const { supabase } = await getWorkspaceAccess(workspaceId, 'view');
  if (typeof token !== 'string' || token.length > 200 || !EXPO_TOKEN.test(token)) {
    throw userError('The app gave an invalid notification token.');
  }
  const { error } = await supabase.rpc('fn_save_push_subscription', {
    p_workspace_id: workspaceId,
    p_endpoint: token,
    p_p256dh: null,
    p_auth: null,
    p_user_agent: `Zentry app (${String(platform || 'android').slice(0, 20)})`,
    p_kind: 'expo',
  });
  if (error) {
    console.error('[Push Error] Saving the app token:', error);
    return { success: false as const, error: 'Could not turn notifications on for this phone.' };
  }
  return { success: true as const };
}

/** How many of my devices get notifications in this workspace. */
export async function countMyPushDevicesAction(workspaceId: string) {
  const { supabase, user } = await getWorkspaceAccess(workspaceId, 'view');
  const { count, error } = await supabase
    .from('agent_push_subscriptions')
    .select('id', { count: 'exact', head: true })
    .eq('workspace_id', workspaceId)
    .eq('agent_id', user.id);
  if (error) {
    console.error('[Push Error] Counting devices:', error);
    return { success: false as const, error: error.message };
  }
  return { success: true as const, count: count ?? 0 };
}

/** Sends a test notification to all of my devices. */
export async function sendTestPushAction(workspaceId: string) {
  const { user } = await getWorkspaceAccess(workspaceId, 'view');
  const result = await pushToAgents(workspaceId, [user.id], {
    title: 'Notifications are on',
    body: 'You will hear about new chats and customer replies here.',
    url: '/dashboard',
    tag: 'zentry-test',
  });
  if (result.skipped === 'not_configured') {
    return { success: false as const, error: 'Browser push is not set up on this server (VAPID keys are missing).' };
  }
  if (result.skipped === 'no_devices' || result.sent + result.failed + result.removed === 0) {
    return { success: false as const, error: 'No device of yours has notifications turned on.' };
  }
  if (!result.sent) return { success: false as const, error: 'The push service refused the test. Turn notifications off and on again.' };
  return { success: true as const, sent: result.sent };
}
