import { randomBytes } from 'node:crypto';
import { hasServiceRole, serviceClient } from '@/lib/supabase/service';
import { hasEncryptionKey } from '@/lib/channels/crypto';
import { getConnection, saveConnection } from '@/lib/channels/store';
import { forwardingAddressFor } from './addresses';
import { emailConfig } from './config';
import { getEmailProvider } from './providers';
import type { EmailSettings } from './runtime';

/**
 * Every workspace gets its own email address the moment it exists, like
 * Intercom's `…@<workspace>.intercom-mail.com`: mail sent to it, or forwarded
 * to it from the workspace's own support mailbox, lands in the inbox as a
 * ticket, and the agent's replies go back by email. Before this, the address
 * existed only after an owner found Settings → Channels → Email and pressed
 * Enable, so most workspaces never had one.
 *
 * Server only (service role). Returns the address, or null when the server
 * cannot issue one (no EMAIL_INBOUND_DOMAIN, service role or encryption key)
 * or, unless `reenable` is set, when an owner switched the channel off: an
 * automatic call never turns a channel back on that someone turned off.
 * An address once issued is kept for good, even if the slug changes later,
 * because customers forward to it.
 */
export async function provisionSupportAddress(
  workspaceId: string,
  userId: string,
  opts: { reenable?: boolean } = {}
): Promise<string | null> {
  const cfg = emailConfig();
  if (!cfg.inboundDomain || !hasServiceRole() || !hasEncryptionKey()) return null;

  const existing = await getConnection(workspaceId, 'email');
  const previous = (existing?.settings || {}) as EmailSettings;
  const current = previous.forwarding_address || existing?.external_account_id || null;
  if (existing && existing.status !== 'disconnected' && current) return current;
  if (existing && existing.status === 'disconnected' && !opts.reenable) return null;

  const sb = serviceClient();
  const { data: ws, error: wsError } = await sb.from('workspaces').select('name, slug').eq('id', workspaceId).maybeSingle();
  if (wsError) {
    console.error('[Email Address] could not read the workspace:', wsError.message);
    return null;
  }
  const address =
    current || forwardingAddressFor(ws?.slug || `ws-${workspaceId.slice(0, 8)}`, cfg.inboundDomain, randomBytes(6).toString('hex'));
  if (!address) return null;

  await saveConnection({
    workspaceId,
    channel: 'email',
    userId,
    setupMethod: 'manual',
    externalAccountId: address,
    externalBusinessId: null,
    displayName: address,
    settings: { ...previous, forwarding_address: address, from_name: previous.from_name ?? ws?.name ?? '' },
    credentials: { provider: getEmailProvider().id },
  });
  const { error } = await sb.rpc('fn_install_email_notification_rules', { p_workspace_id: workspaceId });
  if (error) console.error('[Email Address] could not add notification rules:', error.message);
  return address;
}
