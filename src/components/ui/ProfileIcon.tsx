import React from 'react';
import { Bot, User } from 'lucide-react';
import { cn } from '@/lib/utils';

/*
 * The quiet stand-in for a customer (or the bot) in the inbox: a grey circle
 * with a person or bot glyph, the same for everyone. Coloured letter avatars
 * per visitor made the list and the thread look busy, and a customer's
 * initial tells an agent nothing the name beside it doesn't. Avatar stays for
 * teammates, where telling people apart at a glance matters.
 */

const SIZES = {
  xs: { box: 'w-6 h-6', glyph: 'w-3.5 h-3.5', dot: 'w-2 h-2' },
  sm: { box: 'w-8 h-8', glyph: 'w-[18px] h-[18px]', dot: 'w-2.5 h-2.5' },
  md: { box: 'w-10 h-10', glyph: 'w-5 h-5', dot: 'w-3 h-3' },
  lg: { box: 'w-14 h-14', glyph: 'w-7 h-7', dot: 'w-3.5 h-3.5' },
} as const;

export function ProfileIcon({
  size = 'sm',
  kind = 'person',
  online,
  label,
  className,
}: {
  size?: keyof typeof SIZES;
  /** 'bot' draws a bot glyph for the assistant's own messages. */
  kind?: 'person' | 'bot';
  online?: boolean;
  /** Spoken name; omit when the name is already written beside the icon. */
  label?: string;
  className?: string;
}) {
  const s = SIZES[size];
  const Glyph = kind === 'bot' ? Bot : User;
  return (
    <span
      className={cn('relative shrink-0 inline-flex', s.box, className)}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <span className="w-full h-full rounded-full bg-surface-3 text-ink-3 border border-line flex items-center justify-center">
        <Glyph className={s.glyph} strokeWidth={1.8} />
      </span>
      {online && (
        <span
          title="Active now"
          className={cn('absolute -bottom-0.5 -right-0.5 rounded-full ring-2 ring-surface bg-success', s.dot)}
        />
      )}
    </span>
  );
}
