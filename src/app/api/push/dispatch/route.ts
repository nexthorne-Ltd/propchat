import { NextResponse } from 'next/server';
import { hasServiceRole } from '@/lib/supabase/service';
import { pushForVisitorMessage } from '@/lib/push/notify';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Sends the phone/browser notifications for one customer message. Called by
 * the database (trg_request_agent_push, through pg_net) with the cron secret,
 * never by a browser: who is told, and what, is decided here from the
 * message id alone, so a caller cannot choose recipients or text.
 */
export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!hasServiceRole()) {
    return NextResponse.json({ error: 'SUPABASE_SERVICE_ROLE_KEY is not set' }, { status: 500 });
  }

  let messageId: unknown;
  try {
    messageId = ((await request.json()) as { message_id?: unknown })?.message_id;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  if (typeof messageId !== 'string' || !UUID.test(messageId)) {
    return NextResponse.json({ error: 'message_id is required' }, { status: 400 });
  }

  const result = await pushForVisitorMessage(messageId);
  return NextResponse.json(result);
}
