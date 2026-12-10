'use client';

import { useSelectedLayoutSegment } from 'next/navigation';
import { useEffect } from 'react';
import { WidgetLoader } from './WidgetLoader';

/**
 * Zen-try official live support workspace ID.
 * Workspace: "Zen-try" (owner: zentry385@gmail.com)
 */
export const ZENTRY_WORKSPACE_ID = 'b2d91676-2e98-46b7-8543-6e0711c78c44';

const EXCLUDED_SEGMENTS = new Set(['widget', 'dashboard', 'admin', 'help', 'csat']);

/**
 * Embeds Zen-try Live Chat Support widget on public visitor pages.
 *
 * Route exclusions:
 * - /widget: Avoid nested widget recursion.
 * - /dashboard: Avoid overlaying agent workspace controls.
 * - /admin: Avoid overlaying super admin panel.
 * - /help: Customer help centers render their own workspace-specific HelpWidget.
 * - /csat: Customer satisfaction feedback page.
 *
 * The check reads the matched route, not the URL. On a customer's own domain
 * (or <slug> subdomain) src/proxy.ts rewrites "/" to /help/<id>, but the
 * browser's path stays "/", so a pathname check loaded our support chat on top
 * of the customer's own widget. Must be rendered directly in the root layout.
 */
export function ZenTryChatSupport() {
  const segment = useSelectedLayoutSegment();
  const isExcluded = segment !== null && EXCLUDED_SEGMENTS.has(segment);

  useEffect(() => {
    const root = document.getElementById('zentry-widget-root');
    if (!root) return;
    // Nothing of ours on this page: the widget here is the customer's own.
    if (segment === 'help' && !window.__zentryLoaderInjected) return;

    if (isExcluded) {
      root.style.display = 'none';
      try {
        const api =
          (window as any).Zentry ||
          (window as any)['Zen-try'] ||
          (window as any).Chatify;
        if (api && typeof api.close === 'function' && typeof api.isOpen === 'function' && api.isOpen()) {
          api.close();
        }
      } catch {}
    } else {
      root.style.display = '';
    }
  }, [isExcluded, segment]);

  if (isExcluded) {
    return null;
  }

  return (
    <WidgetLoader
      workspaceId={ZENTRY_WORKSPACE_ID}
      src="/widget.js"
    />
  );
}
