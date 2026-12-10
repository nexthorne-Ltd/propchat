/**
 * Turns chat events into push notifications on agents' phones and browsers.
 * Called by /api/push/dispatch (the database asks for every customer message)
 * and next to the handover email. Never throws.
 *
 * The customer-message path runs for every line a customer types, so it
 * keeps database round trips to three before sending (message with its
 * conversation; devices and the earlier-message count together; members and
 * preferences together) and sends to the device rows it already loaded.
 */
import { serviceClient } from '@/lib/supabase/service';
import { normalizeNotificationPrefs } from '@/lib/settings/validation';
import {
  decideVisitorMessagePush,
  handoverPushRecipients,
  notificationPreview,
  type PushMember,
} from './recipients';
import { DEVICE_COLUMNS, pushToDevices, type DeviceRow, type PushResult } from './send';

type Visitor = { name?: string | null; email?: string | null } | null;
type Conv = {
  id: string;
  workspace_id: string | null;
  assigned_agent_id: string | null;
  visitor: Visitor | Visitor[];
};

function visitorLabel(visitor: Visitor | Visitor[] | undefined): string {
  const v = (Array.isArray(visitor) ? visitor[0] : visitor) ?? null;
  return v?.name?.trim() || v?.email?.trim() || 'A customer';
}

function loadDevices(workspaceId: string) {
  return serviceClient().from('agent_push_subscriptions').select(DEVICE_COLUMNS).eq('workspace_id', workspaceId);
}

/** Active members among the device owners, with their "App & phone" preferences. */
async function membersFor(workspaceId: string, devices: DeviceRow[]): Promise<PushMember[]> {
  const ids = [...new Set(devices.map((d) => d.agent_id).filter((id): id is string => Boolean(id)))];
  if (!ids.length) return [];
  const supabase = serviceClient();
  const [{ data: agents }, { data: prefs }] = await Promise.all([
    supabase.from('agents').select('id, is_active, workspace_id').in('id', ids),
    supabase
      .from('agent_notification_preferences')
      .select('agent_id, in_app')
      .eq('workspace_id', workspaceId)
      .in('agent_id', ids),
  ]);
  const prefsBy = new Map(
    ((prefs as { agent_id: string; in_app: unknown }[] | null) || []).map((p) => [
      p.agent_id,
      normalizeNotificationPrefs({ in_app: p.in_app }).in_app,
    ])
  );
  return ((agents as { id: string; is_active: boolean | null; workspace_id: string | null }[] | null) || [])
    // A device row outlives a move to another workspace; only current members count.
    .filter((a) => a.workspace_id === workspaceId)
    .map((a) => ({
      id: a.id,
      is_active: a.is_active !== false,
      prefs: prefsBy.get(a.id) ?? normalizeNotificationPrefs(null).in_app,
    }));
}

export async function pushForVisitorMessage(messageId: string): Promise<PushResult & { event?: string }> {
  const none: PushResult = { sent: 0, failed: 0, removed: 0 };
  try {
    const supabase = serviceClient();
    const { data: msg } = await supabase
      .from('messages')
      .select(
        'id, conversation_id, content, attachment_url, sender_type, is_internal, created_at, conversation:conversations(id, workspace_id, assigned_agent_id, visitor:visitors(name, email))'
      )
      .eq('id', messageId)
      .maybeSingle();
    if (!msg || msg.sender_type !== 'visitor' || msg.is_internal) return none;
    const conv = (Array.isArray(msg.conversation) ? msg.conversation[0] : msg.conversation) as Conv | null;
    if (!conv?.workspace_id) return none;
    const workspaceId = conv.workspace_id;

    const [{ data: deviceData }, { count: earlier }] = await Promise.all([
      loadDevices(workspaceId),
      supabase
        .from('messages')
        .select('id', { count: 'exact', head: true })
        .eq('conversation_id', msg.conversation_id)
        .eq('sender_type', 'visitor')
        .lt('created_at', msg.created_at as string),
    ]);
    const devices = (deviceData as DeviceRow[] | null) || [];
    if (!devices.length) return { ...none, skipped: 'no_devices' };

    const members = await membersFor(workspaceId, devices);
    const decision = decideVisitorMessagePush({
      isFirstVisitorMessage: (earlier ?? 0) === 0,
      assigneeId: conv.assigned_agent_id ?? null,
      members,
    });
    if (!decision.ids.length) return none;
    const chosen = new Set(decision.ids);

    const name = visitorLabel(conv.visitor);
    const result = await pushToDevices(
      devices.filter((d) => d.agent_id && chosen.has(d.agent_id)),
      {
        title: decision.event === 'new_conversation' ? `New chat: ${name}` : name,
        body: notificationPreview(msg.content as string | null, Boolean(msg.attachment_url)),
        url: `/dashboard?conversation=${conv.id}`,
        tag: `conversation-${conv.id}`,
        conversationId: conv.id,
      }
    );
    return { ...result, event: decision.event };
  } catch (err) {
    console.error('[Push] Visitor message alert crashed:', err);
    return none;
  }
}

/** The bot handed a conversation to the team. */
export async function pushForHandover(input: {
  workspaceId: string;
  conversationId: string;
  preview?: string | null;
}): Promise<PushResult> {
  const none: PushResult = { sent: 0, failed: 0, removed: 0 };
  try {
    const supabase = serviceClient();
    const [{ data: conv }, { data: deviceData }] = await Promise.all([
      supabase
        .from('conversations')
        .select('id, workspace_id, assigned_agent_id, visitor:visitors(name, email)')
        .eq('id', input.conversationId)
        .maybeSingle(),
      loadDevices(input.workspaceId),
    ]);
    // Both ids come from callers: the conversation must belong to the workspace.
    if (!conv || conv.workspace_id !== input.workspaceId) return none;
    const devices = (deviceData as DeviceRow[] | null) || [];
    if (!devices.length) return { ...none, skipped: 'no_devices' };
    const members = await membersFor(input.workspaceId, devices);
    const ids = handoverPushRecipients(members, (conv.assigned_agent_id as string | null) ?? null);
    if (!ids.length) return none;
    const chosen = new Set(ids);
    return pushToDevices(devices.filter((d) => d.agent_id && chosen.has(d.agent_id)), {
      title: `${visitorLabel(conv.visitor as Visitor | Visitor[])} needs a person`,
      body: notificationPreview(input.preview),
      url: `/dashboard?conversation=${conv.id}`,
      tag: `conversation-${conv.id}`,
      conversationId: conv.id as string,
    });
  } catch (err) {
    console.error('[Push] Handover alert crashed:', err);
    return none;
  }
}
