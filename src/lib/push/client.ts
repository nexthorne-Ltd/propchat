/**
 * Browser side of push notifications. Two paths:
 *
 * - Web Push: asks for permission, subscribes this browser with the server's
 *   VAPID key and hands the subscription to the server. Works in Chrome, Edge
 *   and Firefox on Android and desktop, and in Safari on iPhone/iPad from iOS
 *   16.4 only inside the app added to the Home Screen.
 * - The Android app (mobile/): the dashboard runs in a WebView, which has no
 *   Web Push. The app puts its Expo push token on window.__ZENTRY_NATIVE__
 *   (and fires 'zentry-native-push' when it changes); this page saves it for
 *   the signed-in agent. "Turn on" asks the app to request permission.
 *
 * Browser only; import from client components.
 */
import {
  getPushConfigAction,
  removePushSubscriptionAction,
  saveNativePushTokenAction,
  savePushSubscriptionAction,
} from '@/app/actions/push';

export type PushSupport =
  | 'supported'
  /** Inside the Zentry Android app: native notifications. */
  | 'native'
  | 'unsupported'
  /** iPhone/iPad in a Safari tab: add to Home Screen first. */
  | 'ios_needs_install'
  /** The development server removes the service worker (see PwaRegistrar). */
  | 'development';

export interface NativeBridgeState {
  platform: string;
  pushToken: string | null;
  permission: 'granted' | 'denied' | 'undetermined';
  error: string | null;
}

declare global {
  interface Window {
    __ZENTRY_NATIVE__?: NativeBridgeState;
    ReactNativeWebView?: { postMessage: (message: string) => void };
  }
  interface WindowEventMap {
    'zentry-native-push': CustomEvent<NativeBridgeState>;
    'zentry-open-conversation': CustomEvent<string>;
  }
}

/** Set when the agent turned notifications off inside the app, so a reload doesn't re-save the token. */
const NATIVE_OFF_KEY = 'zentry-native-push-off';

export function isNativeApp(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(window.ReactNativeWebView || window.__ZENTRY_NATIVE__ || /ZentryApp\//.test(navigator.userAgent || ''));
}

export function nativeState(): NativeBridgeState | null {
  return typeof window === 'undefined' ? null : window.__ZENTRY_NATIVE__ ?? null;
}

function nativeTurnedOff(): boolean {
  try {
    return localStorage.getItem(NATIVE_OFF_KEY) === '1';
  } catch {
    return false;
  }
}

function setNativeTurnedOff(off: boolean) {
  try {
    if (off) localStorage.setItem(NATIVE_OFF_KEY, '1');
    else localStorage.removeItem(NATIVE_OFF_KEY);
  } catch {
    // Not remembered: a reload turns the app's notifications back on.
  }
}

/** Whether this device gets notifications right now (both paths). */
export async function pushIsOn(): Promise<boolean> {
  if (isNativeApp()) {
    const s = nativeState();
    return Boolean(s?.pushToken && s.permission === 'granted' && !nativeTurnedOff());
  }
  return Boolean(await currentPushSubscription().catch(() => null));
}

export function pushSupport(): PushSupport {
  if (typeof window === 'undefined') return 'unsupported';
  if (isNativeApp()) return 'native';
  const ua = navigator.userAgent || '';
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (isIOS && !standalone) return 'ios_needs_install';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  if (process.env.NODE_ENV !== 'production') return 'development';
  return 'supported';
}

/** "Blocked" in the sense that only the system settings can change it. */
export function pushBlocked(): boolean {
  if (isNativeApp()) return nativeState()?.permission === 'denied';
  return typeof Notification !== 'undefined' && Notification.permission === 'denied';
}

function keyToBytes(base64Url: string): Uint8Array<ArrayBuffer> {
  const padded = (base64Url + '='.repeat((4 - (base64Url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function sameKey(sub: PushSubscription, key: Uint8Array): boolean {
  const current = sub.options?.applicationServerKey;
  if (!current) return true;
  const a = new Uint8Array(current);
  return a.length === key.length && a.every((b, i) => b === key[i]);
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration('/');
  if (!existing) await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
  return navigator.serviceWorker.ready;
}

export async function currentPushSubscription(): Promise<PushSubscription | null> {
  if (pushSupport() !== 'supported') return null;
  const reg = await navigator.serviceWorker.getRegistration('/');
  return (await reg?.pushManager.getSubscription()) ?? null;
}

function toInput(sub: PushSubscription) {
  const json = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  return { endpoint: json.endpoint || sub.endpoint, keys: { p256dh: json.keys?.p256dh || '', auth: json.keys?.auth || '' } };
}

/** Asks the app for permission and waits for its answer (the app may show the system prompt). */
function requestNativePush(): Promise<NativeBridgeState> {
  return new Promise((resolve, reject) => {
    if (!window.ReactNativeWebView) return reject(new Error('Update the Zentry app to turn on notifications.'));
    const timer = window.setTimeout(() => {
      window.removeEventListener('zentry-native-push', onState);
      reject(new Error('The app did not answer. Close and reopen Zentry, then try again.'));
    }, 60_000);
    function onState(e: CustomEvent<NativeBridgeState>) {
      window.clearTimeout(timer);
      window.removeEventListener('zentry-native-push', onState);
      resolve(e.detail);
    }
    window.addEventListener('zentry-native-push', onState);
    window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'REQUEST_PUSH' }));
  });
}

async function enableNativePush(workspaceId: string): Promise<void> {
  const state = await requestNativePush();
  if (state.permission === 'denied') {
    throw new Error('Notifications are off for Zentry. Turn them on in Android Settings → Apps → Zentry → Notifications.');
  }
  if (!state.pushToken) throw new Error(state.error || 'This phone did not give a notification token.');
  const res = await saveNativePushTokenAction(workspaceId, state.pushToken, state.platform);
  if (!res.success) throw new Error(res.error);
  setNativeTurnedOff(false);
}

/** Turns notifications on for this device. Throws a readable Error on refusal. */
export async function enablePush(workspaceId: string): Promise<void> {
  const support = pushSupport();
  if (support === 'native') return enableNativePush(workspaceId);
  if (support === 'ios_needs_install') throw new Error('On iPhone, add Zentry to your Home Screen and open it from there first.');
  if (support === 'development') throw new Error('Notifications work on the deployed app, not on the development server.');
  if (support !== 'supported') throw new Error('This browser cannot receive notifications.');

  const { publicKey } = await getPushConfigAction(workspaceId);
  if (!publicKey) throw new Error('Browser push is not set up on this server yet (VAPID keys are missing).');

  const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Notifications are blocked. Allow them for this site in your browser or phone settings, then try again.');
  }

  const reg = await registration();
  const key = keyToBytes(publicKey);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub, key)) {
    await sub.unsubscribe().catch(() => undefined);
    sub = null;
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });

  const res = await savePushSubscriptionAction(workspaceId, toInput(sub), navigator.userAgent);
  if (!res.success) throw new Error(res.error);
}

export async function disablePush(workspaceId: string): Promise<void> {
  if (isNativeApp()) {
    const token = nativeState()?.pushToken;
    setNativeTurnedOff(true);
    if (!token) return;
    const res = await removePushSubscriptionAction(workspaceId, token);
    if (!res.success) throw new Error(res.error);
    return;
  }
  const sub = await currentPushSubscription();
  if (!sub) return;
  const endpoint = sub.endpoint;
  await sub.unsubscribe().catch(() => undefined);
  const res = await removePushSubscriptionAction(workspaceId, endpoint);
  if (!res.success) throw new Error(res.error);
}

/**
 * On every dashboard load: if this device already gets notifications, tell
 * the server again. Push services rotate endpoints and tokens now and then,
 * and a shared device should follow whoever is signed in now. In the app the
 * token can arrive after the page loads, so this keeps listening; call the
 * returned function to stop. Silent on failure.
 */
export function keepPushSubscriptionFresh(workspaceId: string): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const saveNative = (s: NativeBridgeState | null) => {
    if (!s?.pushToken || s.permission !== 'granted' || nativeTurnedOff()) return;
    void saveNativePushTokenAction(workspaceId, s.pushToken, s.platform).catch((err) =>
      console.warn('[Push] Could not refresh the app token:', err)
    );
  };
  if (isNativeApp()) {
    saveNative(nativeState());
    const onState = (e: CustomEvent<NativeBridgeState>) => saveNative(e.detail);
    window.addEventListener('zentry-native-push', onState);
    return () => window.removeEventListener('zentry-native-push', onState);
  }
  void (async () => {
    try {
      if (pushSupport() !== 'supported' || Notification.permission !== 'granted') return;
      const sub = await currentPushSubscription();
      if (sub) await savePushSubscriptionAction(workspaceId, toInput(sub), navigator.userAgent);
    } catch (err) {
      console.warn('[Push] Could not refresh this device:', err);
    }
  })();
  return () => undefined;
}
