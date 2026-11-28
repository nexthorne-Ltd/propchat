/*
 * Contacts: every visitor who gave an email, from the pre-chat form or typed
 * in the chat (saved by the fn_capture_visitor_email trigger). Pure helpers
 * shared by the Contacts page and its tests; client-safe.
 */

export interface ContactRow {
  id: string;
  name: string | null;
  email: string;
  location: string | null;
  firstSeen: string | null;
  lastSeen: string | null;
  visits: number;
  conversations: number;
  lastConversationId: string | null;
}

/** Page size for the list and batch size for the export. */
export const CONTACTS_PAGE = 50;
export const CONTACTS_EXPORT_BATCH = 1000;

/*
 * The search goes into a PostgREST `or=(…)` filter, where commas and
 * parentheses are syntax and `%`/`_`/`*` are wildcards. Visitors control
 * names and agents type the query, so anything that could break out of the
 * filter is removed rather than escaped.
 */
export function contactSearchTerm(raw: string): string {
  return raw
    .replace(/[,()%_*\\:"']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

/** The `or` filter for a search, or null for no search. */
export function contactSearchFilter(raw: string): string | null {
  const q = contactSearchTerm(raw);
  if (!q) return null;
  return `name.ilike.%${q}%,email.ilike.%${q}%`;
}

/** A display name: the visitor's name, else the part of the email before @. */
export function contactName(row: Pick<ContactRow, 'name' | 'email'>): string {
  const name = row.name?.trim();
  if (name) return name;
  return row.email.split('@')[0] || row.email;
}

/*
 * A cell a spreadsheet would run as a formula (=, +, -, @, tab, CR) gets a
 * leading apostrophe. Names come from visitors, so an export must not turn
 * "=HYPERLINK(…)" into a live formula on the agent's machine.
 */
function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

const CSV_HEADERS = ['Name', 'Email', 'Location', 'First seen', 'Last seen', 'Visits', 'Conversations'];

/** RFC-4180 CSV (with a BOM so Excel keeps non-English names intact). */
export function contactsToCsv(rows: ContactRow[]): string {
  const lines = rows.map((r) =>
    [contactName(r), r.email, r.location, r.firstSeen, r.lastSeen, r.visits, r.conversations].map(csvCell).join(',')
  );
  return '﻿' + [CSV_HEADERS.map(csvCell).join(','), ...lines].join('\r\n');
}
