'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, Loader2, MessageSquare, Search, Users, X } from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cn, formatTimeAgo } from '@/lib/utils';
import { parseLocation } from '@/lib/visitor-meta';
import { errorMessage } from '@/lib/errors/user-error';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState, SkeletonBlock } from '@/components/ui/States';
import { Table } from '@/components/ui/Table';
import {
  CONTACTS_EXPORT_BATCH,
  CONTACTS_PAGE,
  contactName,
  contactSearchFilter,
  contactSearchTerm,
  contactsToCsv,
  type ContactRow,
} from '@/lib/contacts/contacts';

/*
 * Contacts: every visitor of this workspace who gave an email, on the pre-chat
 * form or typed in the chat (the database saves the latter, see
 * 20261129090000_capture_visitor_email.sql). Reads go through the agent's own
 * session, so RLS keeps them to this workspace; the workspace filter is there
 * as well so the query never depends on RLS alone.
 */

interface ContactsViewProps {
  supabase: SupabaseClient;
  workspaceId: string;
  /** Opens a conversation in the inbox (loads it if it isn't in the list). */
  onOpenConversation: (conversationId: string) => void;
}

type VisitorRow = {
  id: string;
  name: string | null;
  email: string | null;
  location: string | null;
  ip_location_city: string | null;
  ip_location_country: string | null;
  first_seen: string | null;
  last_seen: string | null;
  visit_count: number | null;
};

function baseQuery(supabase: SupabaseClient, workspaceId: string, search: string) {
  let q = supabase
    .from('visitors')
    .select('id, name, email, location, ip_location_city, ip_location_country, first_seen, last_seen, visit_count', {
      count: 'exact',
    })
    .eq('workspace_id', workspaceId)
    .not('email', 'is', null)
    .neq('email', '');
  const filter = contactSearchFilter(search);
  if (filter) q = q.or(filter);
  return q.order('last_seen', { ascending: false, nullsFirst: false });
}

/** Conversation count and newest conversation per visitor, for one page of contacts. */
async function withConversations(supabase: SupabaseClient, workspaceId: string, visitors: VisitorRow[]): Promise<ContactRow[]> {
  const ids = visitors.map((v) => v.id);
  const byVisitor = new Map<string, { count: number; latest: string | null; at: string }>();
  if (ids.length) {
    const { data, error } = await supabase
      .from('conversations')
      .select('id, visitor_id, updated_at')
      .eq('workspace_id', workspaceId)
      .in('visitor_id', ids);
    if (error) throw error;
    for (const c of (data || []) as { id: string; visitor_id: string; updated_at: string }[]) {
      const cur = byVisitor.get(c.visitor_id);
      if (!cur) byVisitor.set(c.visitor_id, { count: 1, latest: c.id, at: c.updated_at });
      else {
        cur.count++;
        if (c.updated_at > cur.at) {
          cur.latest = c.id;
          cur.at = c.updated_at;
        }
      }
    }
  }
  return visitors.map((v) => {
    const place = parseLocation(v.location, v.ip_location_city, v.ip_location_country);
    const conv = byVisitor.get(v.id);
    return {
      id: v.id,
      name: v.name,
      email: (v.email || '').trim(),
      location: place.label,
      firstSeen: v.first_seen,
      lastSeen: v.last_seen,
      visits: v.visit_count || 0,
      conversations: conv?.count || 0,
      lastConversationId: conv?.latest || null,
    };
  });
}

type ContactRpcRow = {
  email: string;
  name: string | null;
  location: string | null;
  city: string | null;
  country: string | null;
  first_seen: string | null;
  last_seen: string | null;
  visits: number | null;
  conversations: number | null;
  last_conversation_id: string | null;
  total: number | null;
};

/** PostgREST's answer when fn_workspace_contacts isn't in the database yet. */
function isMissingFunction(err: { code?: string; message?: string } | null) {
  return !!err && (err.code === 'PGRST202' || err.code === '42883' || /fn_workspace_contacts/.test(err.message || ''));
}

/*
 * One page of contacts. fn_workspace_contacts (one row per email, counts in
 * the same query) is the normal path; until its migration is applied the page
 * falls back to reading visitors directly, one row per visitor.
 */
async function fetchContacts(
  supabase: SupabaseClient,
  workspaceId: string,
  search: string,
  offset: number,
  limit: number
): Promise<{ rows: ContactRow[]; total: number }> {
  const { data, error } = await supabase.rpc('fn_workspace_contacts', {
    p_workspace_id: workspaceId,
    p_search: contactSearchTerm(search) || null,
    p_limit: limit,
    p_offset: offset,
  });
  if (!error) {
    const list = (data || []) as ContactRpcRow[];
    return {
      total: Number(list[0]?.total ?? (offset > 0 ? offset : 0)),
      rows: list.map((r) => ({
        id: r.email,
        name: r.name,
        email: r.email,
        location: parseLocation(r.location, r.city, r.country).label,
        firstSeen: r.first_seen,
        lastSeen: r.last_seen,
        visits: Number(r.visits || 0),
        conversations: Number(r.conversations || 0),
        lastConversationId: r.last_conversation_id,
      })),
    };
  }
  if (!isMissingFunction(error)) throw error;

  const { data: visitors, error: qErr, count } = await baseQuery(supabase, workspaceId, search).range(offset, offset + limit - 1);
  if (qErr) throw qErr;
  const batch = (visitors || []) as VisitorRow[];
  const rows: ContactRow[] = [];
  // Conversation lookups in chunks: a long id list doesn't fit in one URL.
  for (let i = 0; i < batch.length; i += 100) {
    rows.push(...(await withConversations(supabase, workspaceId, batch.slice(i, i + 100))));
  }
  return { rows, total: count ?? 0 };
}

function CopyEmail({ email }: { email: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(email);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        } catch (err) {
          console.error('[Contacts Copy Error]:', err);
        }
      }}
      aria-label={copied ? 'Email copied' : `Copy ${email}`}
      title={copied ? 'Copied' : 'Copy email'}
      className="w-7 h-7 rounded-sm inline-flex items-center justify-center text-ink-3 hover:text-ink hover:bg-surface-3 transition-colors shrink-0"
    >
      {copied ? <Check className="w-3.5 h-3.5 text-success" /> : <Copy className="w-3.5 h-3.5" />}
    </button>
  );
}

export function ContactsView({ supabase, workspaceId, onOpenConversation }: ContactsViewProps) {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<ContactRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const requestRef = useRef(0);

  // Typing settles for a moment before it queries.
  useEffect(() => {
    const t = window.setTimeout(() => setSearch(query), 250);
    return () => window.clearTimeout(t);
  }, [query]);

  const load = useCallback(
    async (offset: number) => {
      const request = ++requestRef.current;
      if (offset === 0) setLoading(true);
      else setLoadingMore(true);
      setError(null);
      try {
        const { rows: page, total: count } = await fetchContacts(supabase, workspaceId, search, offset, CONTACTS_PAGE);
        if (request !== requestRef.current) return;
        setRows((prev) => (offset === 0 ? page : [...prev, ...page]));
        setTotal(count);
      } catch (err) {
        console.error('[Contacts Load Error]:', err);
        if (request === requestRef.current) setError(errorMessage(err, 'Could not load contacts.'));
      } finally {
        if (request === requestRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [supabase, workspaceId, search]
  );

  useEffect(() => {
    // Data fetching on mount and when the search changes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(0);
  }, [load]);

  const exportCsv = async () => {
    setExporting(true);
    setExportError(null);
    try {
      const all: ContactRow[] = [];
      for (let offset = 0; ; offset += CONTACTS_EXPORT_BATCH) {
        const { rows: batch } = await fetchContacts(supabase, workspaceId, search, offset, CONTACTS_EXPORT_BATCH);
        all.push(...batch);
        if (batch.length < CONTACTS_EXPORT_BATCH) break;
      }
      const blob = new Blob([contactsToCsv(all)], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `contacts_${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error('[Contacts Export Error]:', err);
      setExportError(errorMessage(err, 'Could not export contacts.'));
    } finally {
      setExporting(false);
    }
  };

  const openButton = (r: ContactRow) =>
    r.lastConversationId ? (
      <Button size="sm" variant="secondary" onClick={() => onOpenConversation(r.lastConversationId!)} className="gap-1.5">
        <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
        Open chat
      </Button>
    ) : (
      <span className="text-xs text-ink-3">No chat</span>
    );

  return (
    <section aria-label="Contacts" className="flex-1 min-w-0 h-full flex flex-col bg-panel">
      <header className="px-4 md:px-6 pt-5 pb-4 flex flex-wrap items-center gap-3 border-b border-line shrink-0">
        <div className="min-w-0 mr-auto">
          <h1 className="text-2xl font-bold tracking-tight text-ink">Contacts</h1>
          <p className="text-sm text-ink-3 mt-0.5">
            People who gave their email in the chat or on the pre-chat form.
            {!loading && !error && <span className="tabular-nums"> {total.toLocaleString()} in total.</span>}
          </p>
        </div>
        <div className="relative w-full sm:w-72 order-last sm:order-none">
          <Search className="w-4 h-4 text-ink-3 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
          <input
            type="search"
            aria-label="Search contacts by name or email"
            placeholder="Search name or email"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="input input-sm h-10 md:h-9 pl-9 pr-9 rounded-full bg-surface text-base md:text-ui w-full"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full flex items-center justify-center text-ink-3 hover:text-ink hover:bg-surface-3"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <Button variant="secondary" size="sm" onClick={exportCsv} loading={exporting} disabled={loading || total === 0} className="gap-1.5">
          {!exporting && <Download className="w-3.5 h-3.5" aria-hidden="true" />}
          Export CSV
        </Button>
      </header>

      {exportError && (
        <div role="alert" className="mx-4 md:mx-6 mt-3 flex items-center gap-2 px-3 py-2 rounded-lg border border-danger-line bg-danger-soft text-xs text-danger">
          <span className="flex-1">{exportError}</span>
          <button type="button" className="btn btn-xs btn-secondary" onClick={exportCsv}>
            Try again
          </button>
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto pb-16 md:pb-0">
        {loading ? (
          <div className="p-4 md:p-6 space-y-3" aria-label="Loading contacts" role="status">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3">
                <SkeletonBlock className="w-8 h-8 rounded-full" />
                <SkeletonBlock className="h-4 w-40" />
                <SkeletonBlock className="h-4 w-56 hidden sm:block" />
                <SkeletonBlock className="h-4 w-24 ml-auto" />
              </div>
            ))}
          </div>
        ) : error ? (
          <ErrorState title="Couldn't load contacts" message={error} onRetry={() => void load(0)} className="mt-10" />
        ) : rows.length === 0 ? (
          search ? (
            <EmptyState
              type="no-search-results"
              title="No matching contacts"
              description={`Nobody's name or email matches "${search}".`}
              actionLabel="Clear search"
              onAction={() => setQuery('')}
              className="mt-10"
            />
          ) : (
            <EmptyState
              type="custom"
              icon={<Users className="w-12 h-12 text-ink-3" strokeWidth={1.5} aria-hidden="true" />}
              title="No contacts yet"
              description="When a visitor fills in the pre-chat form or types their email in the chat, they're saved here automatically."
              className="mt-10"
            />
          )
        ) : (
          <>
            {/* Phones: one card per contact. */}
            <ul className="md:hidden divide-y divide-line">
              {rows.map((r) => (
                <li key={r.id} className="px-4 py-3 flex items-center gap-3">
                  <Avatar name={contactName(r)} seed={r.id} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-ink truncate">{contactName(r)}</div>
                    <a href={`mailto:${r.email}`} className="text-xs text-accent truncate block">
                      {r.email}
                    </a>
                    <div className="text-2xs text-ink-3 truncate">
                      {[r.location, r.lastSeen ? `seen ${formatTimeAgo(r.lastSeen)}` : null].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  {openButton(r)}
                </li>
              ))}
            </ul>

            {/* Wider screens: a table. */}
            <div className="hidden md:block px-6 py-4">
              <div className="rounded-lg border border-line bg-surface overflow-hidden">
                <Table label="Contacts">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Email</th>
                      <th>Location</th>
                      <th>Last seen</th>
                      <th className="text-right">Chats</th>
                      <th>
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <span className="flex items-center gap-2.5 min-w-0">
                            <Avatar name={contactName(r)} seed={r.id} size="xs" />
                            <span className="font-medium text-ink truncate max-w-[200px]">{contactName(r)}</span>
                          </span>
                        </td>
                        <td>
                          <span className="flex items-center gap-1 min-w-0">
                            <a href={`mailto:${r.email}`} className="text-accent hover:underline truncate max-w-[260px]">
                              {r.email}
                            </a>
                            <CopyEmail email={r.email} />
                          </span>
                        </td>
                        <td className="text-ink-2 whitespace-nowrap">{r.location || <span className="text-ink-3">Unknown</span>}</td>
                        <td className="text-ink-2 whitespace-nowrap">
                          {r.lastSeen ? formatTimeAgo(r.lastSeen) : <span className="text-ink-3">Never</span>}
                        </td>
                        <td className="text-right tabular-nums text-ink-2">{r.conversations}</td>
                        <td className="text-right">{openButton(r)}</td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </div>
            </div>

            {rows.length < total && (
              <div className="flex justify-center py-4">
                <Button variant="secondary" size="sm" onClick={() => void load(rows.length)} disabled={loadingMore} className="gap-1.5">
                  {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                  Show more ({(total - rows.length).toLocaleString()} left)
                </Button>
              </div>
            )}
          </>
        )}
      </div>
      <span className={cn('sr-only')} aria-live="polite">
        {!loading && !error ? `${total} contacts` : ''}
      </span>
    </section>
  );
}
