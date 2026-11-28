/**
 * The bot's names and faces (Settings → Chat widget → Bot names & avatars).
 * A workspace can list several; each visitor gets one of them, picked from
 * their visitor id (the widget passes it to personaFor), so a visitor sees
 * the same bot on every chat and reload, with nothing stored.
 *
 * Stored in workspaces.navbar_trigger_config.bot_personas, which the widget
 * already loads with its public config: only names and image URLs, nothing
 * secret. Shared by the widget and the settings screen; no imports, no I/O.
 */

export interface BotPersona {
  id: string;
  name: string;
  /** https image URL, or null for the name's initial. */
  avatar_url: string | null;
}

export const BOT_PERSONA_LIMITS = { count: 10, name: 40, url: 1000 } as const;

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Drops malformed entries (it comes from JSON) and anything that is not an https image URL. */
export function normalizeBotPersonas(raw: unknown): BotPersona[] {
  if (!Array.isArray(raw)) return [];
  const out: BotPersona[] = [];
  const ids = new Set<string>();
  for (const item of raw) {
    const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const name = clean(r.name, BOT_PERSONA_LIMITS.name);
    if (!name) continue;
    let id = clean(r.id, 40) || `bot${out.length + 1}`;
    while (ids.has(id)) id = `${id}x`;
    ids.add(id);
    const url = clean(r.avatar_url, BOT_PERSONA_LIMITS.url);
    out.push({ id, name, avatar_url: /^https:\/\/[^\s"'<>]+$/i.test(url) ? url : null });
    if (out.length >= BOT_PERSONA_LIMITS.count) break;
  }
  return out;
}

/**
 * The bot for one visitor: the same answer for the same id, spread
 * evenly over the list. Null when the workspace set none (the widget then
 * uses its brand avatar and title, as before).
 */
export function personaFor(personas: BotPersona[], key: string | null | undefined): BotPersona | null {
  if (!personas.length) return null;
  if (!key) return personas[0];
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return personas[(h >>> 0) % personas.length];
}

/** "R" for Rowan: the fallback face. */
export function personaInitial(p: Pick<BotPersona, 'name'>): string {
  return (p.name.trim().charAt(0) || 'B').toUpperCase();
}
