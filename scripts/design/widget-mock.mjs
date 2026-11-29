// A fake backend for trying the built widget locally (guided questions,
// pre-chat form, sending) without touching any Supabase project.
//
//   node scripts/design/widget-mock.mjs   then open http://localhost:4789
//
// State lives in memory: restart it for a fresh visitor. /__calls lists
// the RPCs and bot requests the widget made.
import http from 'node:http';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PORT = 4789;
const WS = '11111111-2222-4333-8444-555555555555';
let conv = null;
// ?mode=dark on the page URL: the next config load uses that colour mode.
let mode = '';
// ?bots=Rowan,Sara: bot names for Settings → Bot names & avatars.
let bots = [];
const convs = [];
const messages = [];
const calls = [];
const now = () => new Date().toISOString();
const msg = (o) => { const m = { id: crypto.randomUUID(), conversation_id: conv?.id, created_at: now(), delivered_at: null, read_at: null, reply_to_message_id: null, attachment_url: null, ...o }; messages.push(m); return m; };
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  let body = '';
  for await (const c of req) body += c;
  const args = body ? (() => { try { return JSON.parse(body); } catch { return {}; } })() : {};
  const send = (s, b, type = 'application/json') => { res.writeHead(s, { 'Content-Type': type, 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }); res.end(type === 'application/json' ? JSON.stringify(b ?? null) : b); };
  if (req.method === 'OPTIONS') return send(204, null);
  if (url.pathname === '/') {
    mode = url.searchParams.get('mode') || '';
    bots = (url.searchParams.get('bots') || '').split(',').filter(Boolean).map((name, i) => ({ id: 'b' + i, name, avatar_url: null }));
  }
  if (url.pathname === '/') return send(200, `<!doctype html><html><body style="font-family:sans-serif;background:#f4f4f5"><h1>Guided flow check</h1><script src="/widget.js" data-workspace-id="${WS}" data-supabase-url="http://localhost:${PORT}" data-supabase-key="mock" data-api-url="http://localhost:${PORT}" data-position="${url.searchParams.get('pos') === 'right' ? 'bottom-right' : 'bottom-left'}"></script></body></html>`, 'text/html');
  if (url.pathname === '/widget.js') return send(200, fs.readFileSync(`${ROOT}/public/widget.js`, 'utf8'), 'text/javascript');
  if (url.pathname === '/__calls') return send(200, { calls, messages });
  if (url.pathname === '/api/ai/auto-respond') {
    calls.push({ autoRespond: args });
    // Stands in for the real bot: shows what it would be asked.
    const asked = messages.find((m) => m.id === args.message_id);
    // A request for a person hands over after a short wait, so the
    // "Connecting you to an agent" loader can be seen.
    if (asked && /real agent|human|person/i.test(asked.content || '')) {
      await new Promise((r) => setTimeout(r, 2500));
      if (!messages.some((m) => m.reply_to_message_id === asked.id)) {
        msg({ sender_type: 'ai', reply_to_message_id: asked.id, content: "We've passed this to our team.", metadata: { system_event: 'handover' } });
      }
      return send(200, { replied: true });
    }
    if (asked && !messages.some((m) => m.reply_to_message_id === asked.id)) {
      const g = asked.metadata?.guided;
      const path = g ? g.path.map((p) => p.a).join(' › ') : null;
      msg({
        sender_type: 'ai',
        reply_to_message_id: asked.id,
        content: path
          ? `(Demo bot) I would answer using the chosen path: ${path}`
          : `(Demo bot) I would answer: "${asked.content}"`,
        metadata: {},
      });
    }
    return send(200, { replied: true });
  }
  // A small help centre, so Home and Help have something to show.
  if (url.pathname === '/rest/v1/help_sections') {
    return send(200, [
      { id: 's1', name: 'Trading Rules', description: null, icon: '📄', order_index: 0, slug: 'rules' },
      { id: 's2', name: 'Challenge Requirements', description: null, icon: '⚠️', order_index: 1, slug: 'challenge' },
      { id: 's3', name: 'Withdrawals', description: null, icon: '💸', order_index: 2, slug: 'withdrawals' },
    ]);
  }
  if (url.pathname === '/rest/v1/articles') {
    const art = (id, title, section_id, n) => ({ id, title, slug: id, summary: '', content: 'Demo article text.', category: null, section_id, order_index: n, section: null });
    return send(200, [
      art('a1', 'Daily and maximum drawdown limits', 's1', 0),
      art('a2', 'News trading and weekend holding', 's1', 1),
      art('a3', 'Profit targets for each phase', 's2', 0),
      art('a4', 'Minimum trading days', 's2', 1),
      art('a5', 'How and when payouts are made', 's3', 0),
    ]);
  }
  if (url.pathname === '/api/widget/opening') { calls.push({ opening: args }); return send(200, {}); }
  const fn = url.pathname.replace('/rest/v1/rpc/', '');
  if (url.pathname.startsWith('/rest/v1/rpc/')) calls.push({ fn });
  switch (fn) {
    case 'fn_get_workspace_config': return send(200, { id: WS, name: 'Demo Firm', brand_color: '#2563eb', navbar_trigger_config: { ...(mode ? { widget_color_mode: mode } : {}), bot_personas: bots } });
    case 'fn_widget_session': return send(200, { token: 't', topic: 'zv-mock', conversation: conv });
    case 'fn_widget_start_conversation': conv = { id: crypto.randomUUID(), status: 'open', created_at: now(), updated_at: now() }; convs.unshift(conv); return send(200, conv);
    case 'fn_widget_welcome': return send(200, messages.some((m) => m.conversation_id === conv?.id) ? null : msg({ sender_type: 'agent', content: args.p_content, metadata: { is_welcome: true } }));
    case 'fn_widget_messages': return send(200, { conversation: { status: 'open' }, messages: messages.filter((m) => m.conversation_id === args.p_conversation_id) });
    case 'fn_widget_conversations': return send(200, convs.map((c) => ({ ...c, unread_count: 0, last_message: messages.filter((m) => m.conversation_id === c.id).at(-1) || null })));
    case 'mock_close': if (conv) conv.status = 'closed'; return send(200, null);
    case 'fn_widget_guided_answer': return send(200, msg({ sender_type: 'visitor', content: args.p_content, metadata: { guided: args.p_guided } }));
    case 'fn_widget_send_message': return send(200, msg({ sender_type: 'visitor', content: args.p_content, metadata: {} }));
  }
  if (fn.startsWith('fn_')) return send(200, null);
  send(404, {});
}).listen(PORT, () => console.log('mock on', PORT));
