/**
 * The offer banner the widget shows above its launcher (Settings → Chat
 * widget → Offer banner): a small pill ("BOGO"), a headline ("Buy 1, Get 2
 * Accounts"), a red coupon/discount pill ("UP TO 75% OFF" or a code) and a
 * "Claim now" link. It uses the widget's own brand colours.
 *
 * Stored in workspaces.navbar_trigger_config.launcher_offer, which the widget
 * already loads with its public config: nothing secret. Shared by the widget
 * and the settings screen; no imports, no I/O.
 */

export interface LauncherOffer {
  enabled: boolean;
  /** Short pill before the headline, e.g. "BOGO". Optional. */
  badge: string;
  /** The headline. Required for the banner to show. */
  title: string;
  /** Red pill: a coupon code or a discount, e.g. "UP TO 75% OFF". Optional. */
  coupon: string;
  /** The link's words, e.g. "Claim now". */
  cta_label: string;
  /** https link the banner opens in a new tab. Required for the banner to show. */
  url: string;
}

export const LAUNCHER_OFFER_LIMITS = { badge: 16, title: 60, coupon: 28, cta: 24, url: 1000 } as const;

export const DEFAULT_LAUNCHER_OFFER: LauncherOffer = {
  enabled: false,
  badge: '',
  title: '',
  coupon: '',
  cta_label: 'Claim now',
  url: '',
};

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Only plain https links: the banner is an <a href>, so no javascript: or data: URLs. */
export function isOfferUrl(url: string): boolean {
  return /^https:\/\/[^\s"'<>]+$/i.test(url);
}

/** Cleans what came from JSON (or a form) into a valid offer. */
export function normalizeLauncherOffer(raw: unknown): LauncherOffer {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const url = clean(r.url, LAUNCHER_OFFER_LIMITS.url);
  return {
    enabled: r.enabled === true,
    badge: clean(r.badge, LAUNCHER_OFFER_LIMITS.badge),
    title: clean(r.title, LAUNCHER_OFFER_LIMITS.title),
    coupon: clean(r.coupon, LAUNCHER_OFFER_LIMITS.coupon),
    cta_label: clean(r.cta_label, LAUNCHER_OFFER_LIMITS.cta) || DEFAULT_LAUNCHER_OFFER.cta_label,
    url: isOfferUrl(url) ? url : '',
  };
}

/** Whether the widget should show it: switched on, with a headline and a link. */
export function offerIsLive(offer: LauncherOffer): boolean {
  return offer.enabled && Boolean(offer.title) && Boolean(offer.url);
}

/**
 * A key that changes whenever the offer's wording or link does, so a visitor
 * who closed one offer still sees the next one.
 */
export function offerKey(offer: LauncherOffer): string {
  const s = `${offer.badge}|${offer.title}|${offer.coupon}|${offer.url}`;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}
