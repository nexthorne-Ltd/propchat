/**
 * Who gets a phone/browser notification, decided from plain data so it can be
 * tested without a database. The sender (notify.ts) loads the rows and sends.
 *
 * The rules aim at "tell me when a person is needed", not "tell me about every
 * line": while the bot is still answering a conversation its later messages
 * are the bot's job, and the team hears about it again when the bot hands
 * over (handoverPushRecipients). A new conversation is always worth a look.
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
 * A customer wrote. Returns null when nobody should be disturbed.
 *
 * - First message of a conversation: everyone who wants new conversations.
 * - The bot is answering: nobody (the handover alert covers the hand-off).
 * - Assigned to an active member: that member only.
 * - Otherwise (unassigned, or the assignee was deactivated): everyone who
 *   wants customer replies, so a waiting customer is never nobody's.
 */
export function decideVisitorMessagePush(input: {
  isFirstVisitorMessage: boolean;
  botAnswering: boolean;
  assigneeId: string | null;
  members: PushMember[];
}): PushDecision | null {
  const { members } = input;
  if (input.isFirstVisitorMessage) {
    return { event: 'new_conversation', ids: wanting(members, 'new_conversation') };
  }
  if (input.botAnswering) return null;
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
