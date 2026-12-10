/**
 * Who gets a phone/browser notification, decided from plain data so it can be
 * tested without a database. The sender (notify.ts) loads the rows and sends.
 *
 * Every customer message notifies, like a messaging app, including the ones
 * the bot is answering: agents asked to see each line as it arrives rather
 * than only the hand-off. Each conversation is one notification on the
 * device (same tag), so a burst of lines updates it instead of piling up.
 */
import type { ChannelPrefs } from '@/lib/settings/validation';

export type PushEvent = 'new_conversation' | 'customer_reply' | 'handover';

export interface PushMember {
  id: string;
  is_active: boolean;
  /** The member's "In-app & phone" column from Settings → Notifications. */
  prefs: ChannelPrefs;
}

export interface PushDecision {
  event: PushEvent;
  ids: string[];
}

function wanting(members: PushMember[], event: PushEvent): string[] {
  return members.filter((m) => m.is_active && m.prefs[event] !== false).map((m) => m.id);
}

/**
 * A customer wrote.
 *
 * - First message of a conversation: everyone who wants new conversations.
 * - Assigned to an active member: that member only.
 * - Otherwise (unassigned, or the assignee was deactivated): everyone who
 *   wants customer replies, so a waiting customer is never nobody's.
 */
export function decideVisitorMessagePush(input: {
  isFirstVisitorMessage: boolean;
  assigneeId: string | null;
  members: PushMember[];
}): PushDecision {
  const { members } = input;
  if (input.isFirstVisitorMessage) {
    return { event: 'new_conversation', ids: wanting(members, 'new_conversation') };
  }
  const assignee = input.assigneeId ? members.find((m) => m.id === input.assigneeId && m.is_active) : undefined;
  if (assignee) {
    return { event: 'customer_reply', ids: assignee.prefs.customer_reply === false ? [] : [assignee.id] };
  }
  return { event: 'customer_reply', ids: wanting(members, 'customer_reply') };
}

/** The bot handed over: the assignee if there is an active one, else everyone who wants it. */
export function handoverPushRecipients(members: PushMember[], assigneeId: string | null): string[] {
  const assignee = assigneeId ? members.find((m) => m.id === assigneeId && m.is_active) : undefined;
  if (assignee) return assignee.prefs.handover === false ? [] : [assignee.id];
  return wanting(members, 'handover');
}

/** One line for the notification body: whitespace collapsed, cut at a word. */
export function notificationPreview(text: string | null | undefined, hasAttachment = false, max = 160): string {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return hasAttachment ? 'Sent an attachment' : 'New message';
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
