import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * The Android app's devices go through Expo's push API. Supabase and fetch are
 * mocked: no database, no network.
 */
const rows = [
  { id: 'd1', kind: 'expo', endpoint: 'ExponentPushToken[aaa]', p256dh: null, auth: null, failure_count: 0 },
  { id: 'd2', kind: 'expo', endpoint: 'ExponentPushToken[bbb]', p256dh: null, auth: null, failure_count: 0 },
  { id: 'd3', kind: 'web', endpoint: 'https://push.example/x', p256dh: 'k', auth: 'a', failure_count: 0 },
];
const deleted: string[] = [];
const updated: { id: string; patch: Record<string, unknown> }[] = [];

vi.mock('@/lib/supabase/service', () => ({
  serviceClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ in: async () => ({ data: rows, error: null }) }) }),
      update: (patch: Record<string, unknown>) => ({
        eq: async (_col: string, id: string) => {
          updated.push({ id, patch });
          return { error: null };
        },
      }),
      delete: () => ({
        eq: async (_col: string, id: string) => {
          deleted.push(id);
          return { error: null };
        },
      }),
    }),
  }),
}));

describe('pushToAgents with app devices', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    deleted.length = 0;
    updated.length = 0;
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          data: [
            { status: 'ok', id: 'r1' },
            { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } },
          ],
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('sends to Expo on the messages channel and deletes an unregistered phone', async () => {
    const { pushToAgents } = await import('./send');
    const result = await pushToAgents('ws', ['agent'], {
      title: 'Sara',
      body: 'Hello',
      url: '/dashboard?conversation=c1',
      tag: 'conversation-c1',
      conversationId: 'c1',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://exp.host/--/api/v2/push/send');
    const sent = JSON.parse(String(init.body));
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatchObject({
      to: 'ExponentPushToken[aaa]',
      channelId: 'messages',
      priority: 'high',
      data: { url: '/dashboard?conversation=c1', conversationId: 'c1' },
    });
    // Every message is its own notification on the phone: a tag would replace the last one.
    expect(sent[0].tag).toBeUndefined();
    expect(sent[0].collapseId).toBeUndefined();

    // Without VAPID keys the browser device is skipped, not counted.
    expect(result).toEqual({ sent: 1, failed: 0, removed: 1 });
    expect(deleted).toEqual(['d2']);
    expect(updated.map((u) => u.id)).toEqual(['d1']);
  });
});
