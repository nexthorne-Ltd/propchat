import { describe, expect, it } from 'vitest';
import { DEFAULT_NOTIFICATION_PREFS } from '@/lib/settings/validation';
import { decideVisitorMessagePush, handoverPushRecipients, notificationPreview, type PushMember } from './recipients';

const member = (id: string, overrides: Partial<PushMember> & { off?: (keyof PushMember['prefs'])[] } = {}): PushMember => {
  const prefs = { ...DEFAULT_NOTIFICATION_PREFS.in_app };
  for (const k of overrides.off || []) prefs[k] = false;
  return { id, is_active: overrides.is_active ?? true, prefs };
};

describe('decideVisitorMessagePush', () => {
  const team = [member('a'), member('b', { off: ['new_conversation'] }), member('c', { is_active: false })];

  it('tells everyone who wants it about a new conversation, even while the bot answers', () => {
    expect(
      decideVisitorMessagePush({ isFirstVisitorMessage: true, botAnswering: true, assigneeId: null, members: team })
    ).toEqual({ event: 'new_conversation', ids: ['a'] });
  });

  it('stays quiet while the bot is answering a running conversation', () => {
    expect(decideVisitorMessagePush({ isFirstVisitorMessage: false, botAnswering: true, assigneeId: 'a', members: team })).toBeNull();
  });

  it('tells only the assignee once a person handles it', () => {
    expect(
      decideVisitorMessagePush({ isFirstVisitorMessage: false, botAnswering: false, assigneeId: 'b', members: team })
    ).toEqual({ event: 'customer_reply', ids: ['b'] });
  });

  it('respects an assignee who turned customer replies off', () => {
    const quiet = [member('a', { off: ['customer_reply'] }), member('b')];
    expect(
      decideVisitorMessagePush({ isFirstVisitorMessage: false, botAnswering: false, assigneeId: 'a', members: quiet })?.ids
    ).toEqual([]);
  });

  it('tells every active member when nobody (active) is assigned', () => {
    expect(
      decideVisitorMessagePush({ isFirstVisitorMessage: false, botAnswering: false, assigneeId: 'c', members: team })?.ids
    ).toEqual(['a', 'b']);
  });
});

describe('handoverPushRecipients', () => {
  it('prefers the active assignee, otherwise everyone who wants handovers', () => {
    const team = [member('a'), member('b', { off: ['handover'] }), member('c')];
    expect(handoverPushRecipients(team, 'c')).toEqual(['c']);
    expect(handoverPushRecipients(team, null)).toEqual(['a', 'c']);
  });
});

describe('notificationPreview', () => {
  it('collapses whitespace and cuts long text at a word', () => {
    expect(notificationPreview('  hi\n\nthere ')).toBe('hi there');
    const long = notificationPreview('word '.repeat(80), false, 40);
    expect(long.endsWith('…')).toBe(true);
    expect(long.length).toBeLessThanOrEqual(41);
  });

  it('describes an attachment without text', () => {
    expect(notificationPreview('', true)).toBe('Sent an attachment');
    expect(notificationPreview(null)).toBe('New message');
  });
});
