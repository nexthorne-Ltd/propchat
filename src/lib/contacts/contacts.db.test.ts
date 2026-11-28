/**
 * fn_capture_visitor_email (20261129090000_capture_visitor_email.sql): an
 * email a visitor types in the chat is saved on the visitor, so they show up
 * in Contacts, without ever overwriting the pre-chat form's answer.
 *
 * Run with `npm run test:db`.
 */
import { describe, expect, it } from 'vitest';
import { agentSays, createVisitor, createWorkspace, hasDatabase, startChat, useTestDatabase, visitorSays } from '@/test/db';

describe.skipIf(!hasDatabase)('contacts: email typed in the chat (database)', () => {
  const { db } = useTestDatabase();

  const emailOf = async (visitorId: string) =>
    (await db().one<{ email: string | null }>('SELECT email FROM visitors WHERE id = $1', [visitorId])).email;

  it('saves the first address the visitor types when they have none', async () => {
    const ws = await createWorkspace(db());
    await db().q('UPDATE visitors SET email = NULL WHERE id = $1', [ws.visitorId]);
    const { conversationId } = await startChat(db(), ws, 'Hi, my payout is late');
    expect(await emailOf(ws.visitorId)).toBeNull();

    await visitorSays(db(), conversationId, 'My email is Ali.Khan@Gmail.com, please check');
    expect(await emailOf(ws.visitorId)).toBe('ali.khan@gmail.com');

    // A later address doesn't replace it.
    await visitorSays(db(), conversationId, 'or try other@example.com');
    expect(await emailOf(ws.visitorId)).toBe('ali.khan@gmail.com');
  });

  it("never overwrites the pre-chat form's email", async () => {
    const ws = await createWorkspace(db());
    const before = await emailOf(ws.visitorId);
    const { conversationId } = await startChat(db(), ws, 'Hello');
    await visitorSays(db(), conversationId, 'send it to someone.else@example.com');
    expect(await emailOf(ws.visitorId)).toBe(before);
  });

  it("ignores addresses the team writes, including internal notes", async () => {
    const ws = await createWorkspace(db());
    await db().q("UPDATE visitors SET email = '' WHERE id = $1", [ws.visitorId]);
    const { conversationId } = await startChat(db(), ws, 'Hello');
    await agentSays(db(), conversationId, ws.agentId, 'Write to support@firm.example for refunds');
    await agentSays(db(), conversationId, ws.agentId, 'their old address was x@y.example', true);
    expect(await emailOf(ws.visitorId)).toBe('');
  });

  type Contact = { email: string; name: string | null; conversations: number; total: number };

  it('lists one contact per email, newest name first, with their conversations added up', async () => {
    const ws = await createWorkspace(db());
    const phone = await createVisitor(db(), ws.id, 'Ali (phone)', 'Ali@Gmail.com');
    const laptop = await createVisitor(db(), ws.id, 'Ali Khan', 'ali@gmail.com');
    await db().q("UPDATE visitors SET last_seen = now() - interval '1 day' WHERE id = $1", [phone]);
    await db().q("UPDATE visitors SET last_seen = now() WHERE id = $1", [laptop]);
    await startChat(db(), ws, 'from the phone', phone);
    await startChat(db(), ws, 'from the laptop', laptop);

    const rows = await db().as<Contact>({ kind: 'user', id: ws.agentId }, 'SELECT * FROM fn_workspace_contacts($1, $2)', [ws.id, 'ali']);
    expect(rows).toHaveLength(1);
    expect(rows[0].email).toBe('ali@gmail.com');
    expect(rows[0].name).toBe('Ali Khan');
    expect(Number(rows[0].conversations)).toBe(2);
    expect(Number(rows[0].total)).toBe(1);
  });

  it("shows nothing of another workspace's contacts, and nothing to the widget", async () => {
    const ws = await createWorkspace(db());
    const other = await createWorkspace(db());
    const rows = await db().as<Contact>({ kind: 'user', id: other.agentId }, 'SELECT * FROM fn_workspace_contacts($1)', [ws.id]);
    expect(rows).toHaveLength(0);
    expect(await db().rejects({ kind: 'anon' }, 'SELECT * FROM fn_workspace_contacts($1)', [ws.id])).toMatch(/permission denied/);
  });
});
