import type { Conversation } from '@/types/database';
import { isGreetingMessage } from '@/lib/utils';

/*
 * The inbox is filtered on two independent axes, the way agents think about
 * it: *whose* conversations (the view, chosen in the Inbox panel) and *which
 * state* they are in (the status menu above the list). The old single tab
 * strip mixed the two (Open, Waiting, Mine, Unassigned, Resolved, All); every
 * one of those is still reachable: Mine = Your inbox + Open, Resolved = All +
 * Resolved, and so on. Shared by the panel and the list so their counts and
 * the rows shown can never disagree.
 */

export type InboxView = 'mine' | 'waiting' | 'unassigned' | 'all';
export type InboxStatus = 'open' | 'resolved' | 'all';

export const INBOX_VIEWS: { id: InboxView; label: string; hint: string }[] = [
  { id: 'mine', label: 'Your inbox', hint: 'Assigned to you' },
  { id: 'waiting', label: 'Needs reply', hint: 'Customer is waiting on the team' },
  { id: 'unassigned', label: 'Unassigned', hint: 'No teammate yet' },
  { id: 'all', label: 'All', hint: 'Every conversation' },
];

export const INBOX_STATUSES: { id: InboxStatus; label: string }[] = [
  { id: 'open', label: 'Open' },
  { id: 'resolved', label: 'Resolved' },
  { id: 'all', label: 'All' },
];

export function isWaitingOnAgent(conv: Conversation): boolean {
  if (conv.status === 'closed' || conv.status === 'snoozed') return false;
  if ((conv.unread_count || 0) > 0) return true;
  // The customer actually wrote last: the team owes a reply.
  if (conv.last_message && conv.last_message.sender_type === 'visitor') return true;
  // Only a greeting (or nothing yet): we're waiting on the customer, not the agent.
  if (!conv.last_message || isGreetingMessage(conv.last_message)) return false;
  return false;
}

export function inView(conv: Conversation, view: InboxView, agentId?: string | null): boolean {
  const assignee = conv.assigned_agent_id || conv.agent_id;
  if (view === 'mine') return !!agentId && assignee === agentId;
  if (view === 'unassigned') return !assignee;
  if (view === 'waiting') return isWaitingOnAgent(conv);
  return true;
}

export function inStatus(conv: Conversation, status: InboxStatus): boolean {
  const closed = conv.status === 'closed';
  if (status === 'open') return !closed;
  if (status === 'resolved') return closed;
  return true;
}

/** Open conversations per view: the numbers beside the views in the Inbox panel. */
export function countOpenByView(
  conversations: Conversation[],
  agentId?: string | null
): Record<InboxView, number> {
  const counts: Record<InboxView, number> = { mine: 0, waiting: 0, unassigned: 0, all: 0 };
  for (const c of conversations) {
    if (c.status === 'closed') continue;
    for (const v of INBOX_VIEWS) if (inView(c, v.id, agentId)) counts[v.id]++;
  }
  return counts;
}

/** Conversations per status inside one view: the numbers in the status menu. */
export function countByStatus(
  conversations: Conversation[],
  view: InboxView,
  agentId?: string | null
): Record<InboxStatus, number> {
  const counts: Record<InboxStatus, number> = { open: 0, resolved: 0, all: 0 };
  for (const c of conversations) {
    if (!inView(c, view, agentId)) continue;
    counts.all++;
    if (c.status === 'closed') counts.resolved++;
    else counts.open++;
  }
  return counts;
}

/** Fired by the Inbox panel's Search row; the list focuses its search field. */
export const INBOX_SEARCH_EVENT = 'zentry:inbox-search';
