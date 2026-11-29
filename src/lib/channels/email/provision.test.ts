import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChannelConnection } from '@/types/database';

const state = vi.hoisted(() => ({
  connection: null as Partial<ChannelConnection> | null,
  saved: [] as Array<{ externalAccountId: string; settings: Record<string, unknown> }>,
  rpc: [] as string[],
}));

vi.mock('@/lib/supabase/service', () => ({
  hasServiceRole: () => true,
  serviceClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: { name: 'Lunar Funding', slug: 'lunar' }, error: null }) }),
      }),
    }),
    rpc: async (name: string) => {
      state.rpc.push(name);
      return { error: null };
    },
  }),
}));
vi.mock('@/lib/channels/crypto', () => ({ hasEncryptionKey: () => true }));
vi.mock('@/lib/channels/store', () => ({
  getConnection: async () => state.connection,
  saveConnection: async (p: { externalAccountId: string; settings: Record<string, unknown> }) => {
    state.saved.push(p);
    return p;
  },
}));

import { provisionSupportAddress } from './provision';

describe('every workspace gets its own email address', () => {
  beforeEach(() => {
    process.env.EMAIL_INBOUND_DOMAIN = 'in.example.test';
    state.connection = null;
    state.saved = [];
    state.rpc = [];
  });

  it('a new workspace gets <slug>-<random>@domain, switched on, with the email rules', async () => {
    const address = await provisionSupportAddress('ws-1', 'user-1');
    expect(address).toMatch(/^lunar-[0-9a-f]{12}@in\.example\.test$/);
    expect(state.saved[0].externalAccountId).toBe(address);
    expect(state.saved[0].settings).toMatchObject({ forwarding_address: address, from_name: 'Lunar Funding' });
    expect(state.rpc).toEqual(['fn_install_email_notification_rules']);
  });

  it('keeps an address already issued, and does nothing more', async () => {
    state.connection = { status: 'connected', external_account_id: 'lunar@in.example.test', settings: { forwarding_address: 'lunar@in.example.test' } };
    expect(await provisionSupportAddress('ws-1', 'user-1')).toBe('lunar@in.example.test');
    expect(state.saved).toEqual([]);
  });

  it('never switches back on a channel an owner switched off, unless asked to', async () => {
    state.connection = { status: 'disconnected', external_account_id: 'lunar@in.example.test', settings: { forwarding_address: 'lunar@in.example.test' } };
    expect(await provisionSupportAddress('ws-1', 'user-1')).toBeNull();
    expect(state.saved).toEqual([]);
    // Enable in Settings: the same address comes back.
    expect(await provisionSupportAddress('ws-1', 'user-1', { reenable: true })).toBe('lunar@in.example.test');
  });

  it('issues nothing when the server has no inbound domain', async () => {
    delete process.env.EMAIL_INBOUND_DOMAIN;
    expect(await provisionSupportAddress('ws-1', 'user-1')).toBeNull();
    expect(state.saved).toEqual([]);
  });
});
