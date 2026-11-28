'use client';

import React from 'react';
import { Clock, Hand, Plus, Search, Settings2, Ticket, UserX, Users } from 'lucide-react';
import type { Agent } from '@/types/database';
import { cn } from '@/lib/utils';
import { Avatar } from '@/components/ui/Avatar';
import { Tooltip } from '@/components/ui/Tooltip';
import { INBOX_VIEWS, type InboxView } from '@/lib/inbox-views';

/*
 * The Inbox panel: the column between the icon rail and the conversation
 * list. It chooses *whose* conversations the list shows; the status menu at
 * the top of the list chooses open/resolved. Shown from 1280px, where three
 * panels fit beside the thread; below that the list's own title menu offers
 * the same views.
 */

interface InboxViewsPanelProps {
  currentAgent: Agent | null;
  view: InboxView;
  onSelectView: (view: InboxView) => void;
  counts: Record<InboxView, number>;
  handovers?: number;
  onOpenHandovers: () => void;
  onOpenTickets: () => void;
  onSearch: () => void;
  onNewChat?: () => void;
  onManage?: () => void;
}

const VIEW_ICON: Record<Exclude<InboxView, 'mine'>, typeof Users> = {
  waiting: Clock,
  unassigned: UserX,
  all: Users,
};

const ROW =
  'w-full h-10 px-3 rounded-md flex items-center gap-3 text-sm font-medium transition-colors duration-150';

export function InboxViewsPanel({
  currentAgent,
  view,
  onSelectView,
  counts,
  handovers = 0,
  onOpenHandovers,
  onOpenTickets,
  onSearch,
  onNewChat,
  onManage,
}: InboxViewsPanelProps) {
  return (
    <section aria-label="Inbox views" className="h-full flex flex-col min-h-0">
      <header className="h-16 px-5 flex items-center justify-between gap-2 shrink-0">
        <h1 className="text-2xl font-bold tracking-tight text-ink">Inbox</h1>
        {onNewChat && (
          <Tooltip content="Start a test chat" side="bottom">
            <button
              type="button"
              onClick={onNewChat}
              aria-label="Start a test chat"
              className="w-9 h-9 rounded-full flex items-center justify-center text-ink-2 hover:text-ink hover:bg-surface-3 transition-colors"
            >
              <Plus className="w-5 h-5" aria-hidden="true" />
            </button>
          </Tooltip>
        )}
      </header>

      <nav className="flex-1 min-h-0 overflow-y-auto px-3 pb-3 space-y-0.5 scrollbar-thin" aria-label="Inbox views">
        <button
          type="button"
          onClick={onSearch}
          className={cn(ROW, 'text-ink-2 hover:bg-surface-2 hover:text-ink mb-2')}
        >
          <Search className="w-[18px] h-[18px] text-ink-3 shrink-0" aria-hidden="true" />
          <span className="flex-1 text-left">Search</span>
          <kbd className="kbd">/</kbd>
        </button>

        {INBOX_VIEWS.map((v) => {
          const active = view === v.id;
          const count = counts[v.id];
          const Icon = v.id === 'mine' ? null : VIEW_ICON[v.id];
          return (
            <button
              key={v.id}
              type="button"
              onClick={() => onSelectView(v.id)}
              aria-current={active ? 'true' : undefined}
              title={v.hint}
              className={cn(
                ROW,
                active
                  ? 'bg-surface text-ink font-semibold shadow-xs border border-line'
                  : 'text-ink-2 hover:bg-surface-2 hover:text-ink border border-transparent'
              )}
            >
              {Icon ? (
                <Icon className={cn('w-[18px] h-[18px] shrink-0', active ? 'text-ink' : 'text-ink-3')} aria-hidden="true" />
              ) : (
                <Avatar
                  name={currentAgent?.name || currentAgent?.email || 'You'}
                  seed={currentAgent?.id || 'agent'}
                  size="xs"
                  className="w-[18px] h-[18px] text-2xs"
                />
              )}
              <span className="flex-1 text-left truncate">{v.label}</span>
              <span className={cn('text-ui tabular-nums', active ? 'text-ink' : 'text-ink-3')}>
                {count}
                <span className="sr-only"> open</span>
              </span>
            </button>
          );
        })}

        <div className="eyebrow px-3 pt-5 pb-1.5">Shortcuts</div>
        <button
          type="button"
          onClick={onOpenHandovers}
          className={cn(ROW, 'text-ink-2 hover:bg-surface-2 hover:text-ink')}
        >
          <Hand className="w-[18px] h-[18px] text-ink-3 shrink-0" aria-hidden="true" />
          <span className="flex-1 text-left truncate">Handovers</span>
          {handovers > 0 && (
            <span className="pill pill-warn tabular-nums">
              {handovers > 99 ? '99+' : handovers}
              <span className="sr-only"> waiting for a person</span>
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={onOpenTickets}
          className={cn(ROW, 'text-ink-2 hover:bg-surface-2 hover:text-ink')}
        >
          <Ticket className="w-[18px] h-[18px] text-ink-3 shrink-0" aria-hidden="true" />
          <span className="flex-1 text-left truncate">Tickets</span>
        </button>
      </nav>

      {onManage && (
        <footer className="px-3 py-3 border-t border-line shrink-0">
          <button
            type="button"
            onClick={onManage}
            className={cn(ROW, 'text-ink-2 hover:bg-surface-2 hover:text-ink')}
          >
            <Settings2 className="w-[18px] h-[18px] text-ink-3 shrink-0" aria-hidden="true" />
            <span className="flex-1 text-left">Manage inbox</span>
          </button>
        </footer>
      )}
    </section>
  );
}
