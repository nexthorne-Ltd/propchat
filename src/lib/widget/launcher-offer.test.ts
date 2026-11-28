import { describe, expect, it } from 'vitest';
import { normalizeLauncherOffer, offerIsLive, offerKey } from './launcher-offer';

describe('launcher offer', () => {
  it('cleans text and keeps a valid https link', () => {
    const o = normalizeLauncherOffer({
      enabled: true,
      badge: '  BOGO ',
      title: 'Buy 1,   Get 2 Accounts',
      coupon: 'UP TO 75% OFF',
      cta_label: '',
      url: 'https://firm.example/offers?c=BOGO',
    });
    expect(o).toEqual({
      enabled: true,
      badge: 'BOGO',
      title: 'Buy 1, Get 2 Accounts',
      coupon: 'UP TO 75% OFF',
      cta_label: 'Claim now',
      url: 'https://firm.example/offers?c=BOGO',
    });
    expect(offerIsLive(o)).toBe(true);
  });

  it('refuses links that are not plain https', () => {
    for (const url of ['javascript:alert(1)', 'http://firm.example', 'data:text/html,x', 'https://a.example/"><script>']) {
      expect(normalizeLauncherOffer({ url }).url).toBe('');
    }
  });

  it('is not shown when off, or without a headline or a link', () => {
    expect(offerIsLive(normalizeLauncherOffer({ enabled: false, title: 'x', url: 'https://a.example' }))).toBe(false);
    expect(offerIsLive(normalizeLauncherOffer({ enabled: true, title: '', url: 'https://a.example' }))).toBe(false);
    expect(offerIsLive(normalizeLauncherOffer({ enabled: true, title: 'x', url: '' }))).toBe(false);
    expect(offerIsLive(normalizeLauncherOffer(null))).toBe(false);
  });

  it('limits lengths', () => {
    const o = normalizeLauncherOffer({ badge: 'X'.repeat(50), title: 'T'.repeat(200), coupon: 'C'.repeat(99) });
    expect(o.badge).toHaveLength(16);
    expect(o.title).toHaveLength(60);
    expect(o.coupon).toHaveLength(28);
  });

  it('gives a new key when the offer changes, so a closed banner can come back for a new offer', () => {
    const a = normalizeLauncherOffer({ title: 'Buy 1, Get 2', url: 'https://a.example' });
    const b = normalizeLauncherOffer({ title: 'Buy 1, Get 3', url: 'https://a.example' });
    expect(offerKey(a)).toBe(offerKey({ ...a }));
    expect(offerKey(a)).not.toBe(offerKey(b));
  });
});
