'use client';

import React from 'react';
import {
  BarChart2,
  Bell,
  BookOpen,
  Hand,
  HelpCircle,
  Inbox,
  Keyboard,
  MessagesSquare,
  Radio,
  Settings,
  Smartphone,
  Sparkles,
  Search,
  Ticket,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { Agent, AgentStatus, Workspace } from '@/types/database';
import { openCommandPalette } from './DashboardCommandPalette';
import { sound } from '@/lib/sound';
import { requestNotificationPermission, cn } from '@/lib/utils';
import { Avatar } from '@/components/ui/Avatar';
import { Menu } from '@/components/ui/Menu';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { Tooltip } from '@/components/ui/Tooltip';

export type View = 'inbox' | 'contacts' | 'handovers' | 'tickets' | 'team' | 'visitors' | 'reports' | 'helpdesk' | 'settings' | 'unanswered';

interface SidebarProps {
  currentAgent: Agent | null;
  workspace: Workspace | null;
  activeView: View;
  onSelectView: (view: View) => void;
  counts: {
    open: number;
    liveVisitors: number;
    articles?: number;
    unanswered?: number;
    /** Conversations the bot handed over that no person has answered yet. */
    handovers?: number;
    /** Unread team-chat messages; mentions and direct messages make it urgent. */
    teamUnread?: number;
    teamUrgent?: boolean;
  };
  onUpdateAgentStatus: (status: AgentStatus) => void;
  onLogout: () => void;
  onOpenShortcuts?: () => void;
  onOpenMobileInstall?: () => void;
  hasVisitors?: boolean;
}

type Tone = 'accent' | 'warn' | 'neutral' | 'success';

/* The rail is too narrow for a count beside the label, so counts sit on the
   icon's corner. Accent marks unread work, warn marks people waiting on a
   person, success marks live visitors, neutral is just a total. The ring in
   the rail's own colour keeps the bubble legible where it overlaps the icon. */
const BUBBLE: Record<Tone, string> = {
  accent: 'bg-accent text-accent-ink',
  warn: 'bg-warn text-ink-inv',
  success: 'bg-success text-ink-inv',
  neutral: 'bg-surface-3 text-ink-2',
};

const STATUS_TINT: Record<AgentStatus, string> = {
  online: 'var(--ds-success)',
  away: 'var(--ds-warn)',
  offline: 'var(--ds-line-3)',
};

function shortCount(n: number) {
  return n > 99 ? '99+' : String(n);
}

/** One square, icon-only control in the rail, with its name as a tooltip
    and as the accessible label (the count is spoken too). */
function RailButton({
  label,
  Icon,
  active,
  onClick,
  count,
  tone = 'neutral',
  countLabel,
}: {
  label: string;
  Icon: typeof Inbox;
  active?: boolean;
  onClick: () => void;
  count?: number;
  tone?: Tone;
  countLabel?: string;
}) {
  const spoken = count ? `${label}, ${countLabel || `${count}`}` : label;
  return (
    <Tooltip content={label} side="right">
      <button
        type="button"
        onClick={onClick}
        aria-label={spoken}
        aria-current={active ? 'page' : undefined}
        className={cn(
          'relative w-10 h-10 rounded-md flex items-center justify-center transition-colors duration-150',
          active
            ? 'bg-surface text-ink shadow-xs border border-line'
            : 'text-ink-3 hover:text-ink hover:bg-surface/70 border border-transparent'
        )}
      >
        <Icon className="w-5 h-5" strokeWidth={active ? 2.2 : 1.9} aria-hidden="true" />
        {count ? (
          <span
            aria-hidden="true"
            className={cn(
              'absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full text-2xs font-bold tabular-nums flex items-center justify-center ring-2 ring-shell',
              BUBBLE[tone]
            )}
          >
            {shortCount(count)}
          </span>
        ) : null}
      </button>
    </Tooltip>
  );
}

export function Sidebar({
  currentAgent,
  workspace,
  activeView,
  onSelectView,
  counts,
  onUpdateAgentStatus,
  onLogout,
  onOpenShortcuts,
  onOpenMobileInstall,
  hasVisitors = false,
}: SidebarProps) {
  const soundActive = React.useSyncExternalStore(
    sound.subscribe,
    sound.isEnabled,
    sound.isEnabledServer
  );

  const toggleSound = () => {
    if (sound.toggleSound()) sound.playSentMessage();
  };

  const enableNotifications = async () => {
    const granted = await requestNotificationPermission();
    if (granted) sound.playIncomingMessage();
  };

  const nav: {
    view: View;
    label: string;
    Icon: typeof Inbox;
    count?: number;
    tone?: Tone;
    countLabel?: string;
  }[] = [
    { view: 'inbox', label: 'Inbox', Icon: Inbox, count: counts.open, tone: 'accent', countLabel: `${counts.open} open` },
    { view: 'contacts', label: 'Contacts', Icon: Users },
    {
      view: 'handovers',
      label: 'Handovers',
      Icon: Hand,
      count: counts.handovers,
      tone: 'warn',
      countLabel: `${counts.handovers} waiting for a person`,
    },
    { view: 'tickets', label: 'Tickets', Icon: Ticket },
    {
      view: 'team',
      label: 'Team chat',
      Icon: MessagesSquare,
      count: counts.teamUnread,
      tone: counts.teamUrgent ? 'accent' : 'neutral',
      countLabel: `${counts.teamUnread} unread`,
    },
    {
      view: 'visitors',
      label: 'Live visitors',
      Icon: Radio,
      count: counts.liveVisitors,
      tone: 'success',
      countLabel: `${counts.liveVisitors} visitors on your site now`,
    },
    // Every member sees Analytics; /api/reports only needs the 'view' capability.
    { view: 'reports', label: 'Analytics', Icon: BarChart2 },
    { view: 'helpdesk', label: 'Help desk', Icon: BookOpen },
    {
      view: 'unanswered',
      label: 'Unanswered',
      Icon: HelpCircle,
      count: counts.unanswered,
      countLabel: `${counts.unanswered} questions the bot could not answer`,
    },
  ];

  const agentDisplayName = (() => {
    if (currentAgent?.name && currentAgent.name !== workspace?.name) {
      return currentAgent.name;
    }
    if (currentAgent?.email) {
      const namePart = currentAgent.email.split('@')[0];
      return namePart.charAt(0).toUpperCase() + namePart.slice(1);
    }
    return 'Support Agent';
  })();

  const agentRoleLabel =
    currentAgent?.role === 'owner' ? 'Owner' : currentAgent?.role === 'admin' ? 'Admin' : 'Support Agent';
  const agentStatus = (currentAgent?.status || 'online') as AgentStatus;

  const quickButton =
    'w-8 h-8 rounded-sm inline-flex items-center justify-center text-ink-3 hover:text-ink hover:bg-surface-3 transition-colors';

  return (
    <aside className="w-[64px] shrink-0 h-full flex flex-col items-center bg-shell select-none relative z-10 py-3 gap-1">
      {/* Workspace mark */}
      <Tooltip content={`${workspace?.name || 'Zen-try'}${hasVisitors ? ' · widget is live' : ''}`} side="right">
        <span tabIndex={0} className="relative mb-2 rounded-md" aria-label={workspace?.name || 'Workspace'}>
          <Avatar
            name={workspace?.name || 'Z'}
            seed={workspace?.id || 'zen-try'}
            color={workspace?.brand_color || undefined}
            size="md"
            className="rounded-md [&>div]:rounded-md"
          />
          {hasVisitors && (
            <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-success ring-2 ring-shell" aria-hidden="true" />
          )}
        </span>
      </Tooltip>

      <nav className="flex flex-col items-center gap-1 flex-1 min-h-0 overflow-y-auto overflow-x-visible py-1 px-2 scrollbar-none" aria-label="Main">
        {nav.map(({ view, label, Icon, count, tone, countLabel }) => (
          <RailButton
            key={view}
            label={label}
            Icon={Icon}
            active={activeView === view}
            onClick={() => onSelectView(view)}
            count={count && count > 0 ? count : undefined}
            tone={tone}
            countLabel={countLabel}
          />
        ))}
      </nav>

      <div className="flex flex-col items-center gap-1 px-2 pt-2">
        <RailButton label="Search (Ctrl K)" Icon={Search} onClick={openCommandPalette} />
        {/* The demo page talks to this workspace's own inbox and bot, so the
            team can try the widget without installing it anywhere. A link, so
            it can open in a new tab. */}
        {workspace?.id && (
          <Tooltip content="Test chat (opens a demo site)" side="right">
            <a
              href={`/demo.html?workspaceId=${encodeURIComponent(workspace.id)}&name=${encodeURIComponent(workspace.name || '')}`}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Test chat (opens in a new tab)"
              className="w-10 h-10 rounded-md flex items-center justify-center text-ink-3 hover:text-ink hover:bg-surface/70 transition-colors"
            >
              <Sparkles className="w-5 h-5" strokeWidth={1.9} aria-hidden="true" />
            </a>
          </Tooltip>
        )}
        <RailButton
          label="Settings"
          Icon={Settings}
          active={activeView === 'settings'}
          onClick={() => onSelectView('settings')}
        />

        <div className="mt-1">
          <Menu<AgentStatus | 'logout'>
            value={agentStatus}
            side="top"
            align="start"
            label={`${agentDisplayName}: status and preferences`}
            menuClassName="min-w-[248px]"
            options={[
              { value: 'online', label: 'Online', dot: STATUS_TINT.online, description: 'Receiving live chats' },
              { value: 'away', label: 'Away', dot: STATUS_TINT.away, description: 'Paused assignments' },
              { value: 'offline', label: 'Offline', dot: STATUS_TINT.offline, description: 'Hidden from visitors' },
              { value: 'logout', label: 'Log out', danger: true },
            ]}
            footer={
              <div className="pt-2 mt-1.5 border-t border-line px-2 pb-1 space-y-2">
                <div className="flex items-center gap-2.5 py-1">
                  <Avatar name={agentDisplayName} seed={currentAgent?.id || 'agent'} size="sm" />
                  <div className="min-w-0">
                    <div className="text-ui font-semibold text-ink truncate">{agentDisplayName}</div>
                    <div className="text-2xs text-ink-3 truncate">
                      {agentRoleLabel}
                      {workspace?.name ? ` · ${workspace.name}` : ''}
                    </div>
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-ink-3">Appearance</span>
                  <ThemeToggle className="scale-90 origin-right" />
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={toggleSound}
                    title={soundActive ? 'Sound alerts on' : 'Sound alerts off'}
                    aria-label={soundActive ? 'Mute sound alerts' : 'Turn on sound alerts'}
                    aria-pressed={soundActive}
                    className={cn(quickButton, soundActive && 'text-accent')}
                  >
                    {soundActive ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={enableNotifications}
                    title="Turn on browser notifications"
                    aria-label="Turn on browser notifications"
                    className={quickButton}
                  >
                    <Bell className="w-4 h-4" />
                  </button>
                  {onOpenShortcuts && (
                    <button
                      type="button"
                      onClick={onOpenShortcuts}
                      title="Keyboard shortcuts (?)"
                      aria-label="Keyboard shortcuts"
                      className={quickButton}
                    >
                      <Keyboard className="w-4 h-4" />
                    </button>
                  )}
                  {onOpenMobileInstall && (
                    <button
                      type="button"
                      onClick={onOpenMobileInstall}
                      title="Add Zentry to your phone"
                      aria-label="Add Zentry to your phone"
                      className={quickButton}
                    >
                      <Smartphone className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            }
            onChange={(v) => {
              if (v === 'logout') onLogout();
              else onUpdateAgentStatus(v as AgentStatus);
            }}
            trigger={({ open }) => (
              <span
                className={cn(
                  'relative flex items-center justify-center w-10 h-10 rounded-full transition-colors cursor-pointer',
                  open ? 'bg-surface-3' : 'hover:bg-surface/70'
                )}
                title={`${agentDisplayName} (${agentRoleLabel}), ${agentStatus}: change status or theme`}
              >
                <Avatar name={agentDisplayName} seed={currentAgent?.id || 'agent'} size="sm" />
                <span
                  className="absolute bottom-0.5 right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-shell"
                  style={{ background: STATUS_TINT[agentStatus] }}
                  aria-hidden="true"
                />
              </span>
            )}
          />
        </div>
      </div>
    </aside>
  );
}
