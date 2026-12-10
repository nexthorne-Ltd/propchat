/**
 * Zentry for Android: the agent dashboard (the website) in a WebView, plus
 * native push notifications. A WebView cannot receive Web Push, so the app
 * gets an Expo push token instead and hands it to the dashboard page, which
 * saves it for the signed-in agent through a server action (the agent's own
 * cookie session, so the token is tied to the right person). The server then
 * sends new chats and customer replies through Expo's push service.
 *
 * Bridge with the page:
 *   app → page: window.__ZENTRY_NATIVE__ = { platform, pushToken, permission }
 *               and a 'zentry-native-push' event whenever it changes;
 *               'zentry-open-conversation' event when a notification is tapped.
 *   page → app: ReactNativeWebView.postMessage('{"type":"REQUEST_PUSH"}')
 *               when the agent presses "Turn on notifications".
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Linking, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';

const APP_URL = String(Constants.expoConfig?.extra?.appUrl || 'https://www.zen-try.site').replace(/\/+$/, '');
// The site answers on both the bare domain and www (one redirects to the
// other), so both stay inside the app.
const APP_HOST = new URL(APP_URL).host.replace(/^www\./, '');
const START_URL = `${APP_URL}/dashboard`;

// react-native-webview's default type parameter (P = undefined) turns its props
// into never under TypeScript 6; fixing it to object keeps the real props.
const SiteView = WebView as typeof WebView<object>;
type SiteViewHandle = WebView<object>;
/** Must match channelId in src/lib/push/send.ts on the server. */
const CHANNEL_ID = 'messages';

type Permission = 'granted' | 'denied' | 'undetermined';
interface NativeState {
  platform: string;
  pushToken: string | null;
  permission: Permission;
  error: string | null;
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

async function ensureChannel() {
  if (Platform.OS !== 'android') return;
  // Before any token request: on Android 13+ the permission prompt needs a channel.
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Customer messages',
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 200, 100, 200],
    sound: 'default',
    lightColor: '#6366F1',
  });
}

/** Asks for permission only when `ask` is true; otherwise reads what was granted before. */
async function pushState(ask: boolean): Promise<NativeState> {
  const base: NativeState = { platform: Platform.OS, pushToken: null, permission: 'undetermined', error: null };
  try {
    await ensureChannel();
    if (!Device.isDevice) return { ...base, error: 'Notifications need a real phone, not an emulator.' };
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted' && ask) status = (await Notifications.requestPermissionsAsync()).status;
    const permission: Permission = status === 'granted' ? 'granted' : status === 'denied' ? 'denied' : 'undetermined';
    if (permission !== 'granted') return { ...base, permission };
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (!projectId) return { ...base, permission, error: 'The app was built without an EAS project id.' };
    const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
    return { ...base, permission, pushToken: token };
  } catch (err) {
    console.warn('[Zentry app] Push setup failed:', err);
    return { ...base, error: 'Could not set up notifications on this phone.' };
  }
}

function publishScript(state: NativeState): string {
  const json = JSON.stringify(state);
  return `(function(){window.__ZENTRY_NATIVE__=${json};window.dispatchEvent(new CustomEvent('zentry-native-push',{detail:${json}}));})();true;`;
}

function isAppUrl(url: string): boolean {
  try {
    return new URL(url).host.replace(/^www\./, '') === APP_HOST;
  } catch {
    return false;
  }
}

export default function Root() {
  return (
    <SafeAreaProvider>
      <ZentryApp />
    </SafeAreaProvider>
  );
}

function ZentryApp() {
  const webRef = useRef<SiteViewHandle>(null);
  const [state, setState] = useState<NativeState>({ platform: Platform.OS, pushToken: null, permission: 'undetermined', error: null });
  const stateRef = useRef(state);
  const [canGoBack, setCanGoBack] = useState(false);
  const [failed, setFailed] = useState(false);
  const [sourceUrl, setSourceUrl] = useState(START_URL);
  const lastResponse = Notifications.useLastNotificationResponse();
  const handledResponse = useRef<string | null>(null);

  const publish = useCallback((next: NativeState) => {
    stateRef.current = next;
    setState(next);
    webRef.current?.injectJavaScript(publishScript(next));
  }, []);

  // On launch: use what was granted before, without prompting.
  useEffect(() => {
    void pushState(false).then(publish);
  }, [publish]);

  // A tapped notification (also the one that launched the app).
  useEffect(() => {
    if (!lastResponse || lastResponse.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    const id = lastResponse.notification.request.identifier;
    if (handledResponse.current === id) return;
    handledResponse.current = id;
    const data = (lastResponse.notification.request.content.data || {}) as { url?: unknown; conversationId?: unknown };
    const conversationId = typeof data.conversationId === 'string' ? data.conversationId : null;
    const path = typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/dashboard';
    const target = `${APP_URL}${path}`;
    if (!webRef.current) {
      setSourceUrl(target);
      return;
    }
    const idJson = JSON.stringify(conversationId);
    const urlJson = JSON.stringify(target);
    webRef.current.injectJavaScript(
      `(function(){var id=${idJson};if(id&&window.__ZENTRY_DASHBOARD_READY__){window.dispatchEvent(new CustomEvent('zentry-open-conversation',{detail:id}));}else{window.location.href=${urlJson};}})();true;`
    );
  }, [lastResponse]);

  // Android back button goes back in the page first.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBack && webRef.current) {
        webRef.current.goBack();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [canGoBack]);

  const onMessage = useCallback(
    (event: WebViewMessageEvent) => {
      let msg: { type?: string } | null = null;
      try {
        msg = JSON.parse(event.nativeEvent.data);
      } catch {
        return;
      }
      if (msg?.type === 'REQUEST_PUSH') {
        void pushState(true).then((next) => {
          publish(next);
          if (next.permission === 'denied') {
            // Android won't ask twice; the setting lives in the system now.
            void Linking.openSettings();
          }
        });
      }
    },
    [publish]
  );

  // Only the Zentry site stays in the app; any other link opens in the browser.
  const onShouldStart = useCallback((req: WebViewNavigation) => {
    if (req.url.startsWith('about:') || req.url.startsWith('blob:') || req.url.startsWith('data:')) return true;
    if (isAppUrl(req.url)) return true;
    void Linking.openURL(req.url).catch(() => undefined);
    return false;
  }, []);

  if (failed) {
    return (
      <SafeAreaView style={styles.center}>
        <StatusBar style="light" />
        <Text style={styles.title}>Can&apos;t reach Zentry</Text>
        <Text style={styles.body}>Check your internet connection and try again.</Text>
        <TouchableOpacity
          style={styles.button}
          onPress={() => {
            setFailed(false);
            webRef.current?.reload();
          }}
        >
          <Text style={styles.buttonText}>Try again</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <StatusBar style="light" />
      <SiteView
        ref={webRef}
        source={{ uri: sourceUrl }}
        style={styles.root}
        applicationNameForUserAgent="ZentryApp/1.0"
        injectedJavaScriptBeforeContentLoaded={publishScript(stateRef.current)}
        onLoadEnd={() => webRef.current?.injectJavaScript(publishScript(stateRef.current))}
        onMessage={onMessage}
        onShouldStartLoadWithRequest={onShouldStart}
        onNavigationStateChange={(nav: WebViewNavigation) => setCanGoBack(nav.canGoBack)}
        onError={() => setFailed(true)}
        startInLoadingState
        renderLoading={() => (
          <View style={styles.loading}>
            <ActivityIndicator color="#ffffff" size="large" />
          </View>
        )}
        sharedCookiesEnabled
        thirdPartyCookiesEnabled
        domStorageEnabled
        javaScriptEnabled
        allowFileAccess
        mediaPlaybackRequiresUserAction={false}
        setSupportMultipleWindows={false}
        pullToRefreshEnabled
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#08080a' },
  loading: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: '#08080a' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: '#08080a' },
  title: { color: '#ffffff', fontSize: 18, fontWeight: '600', marginBottom: 8 },
  body: { color: '#a1a1aa', fontSize: 14, textAlign: 'center', marginBottom: 20 },
  button: { backgroundColor: '#6366F1', paddingHorizontal: 20, paddingVertical: 12, borderRadius: 10 },
  buttonText: { color: '#ffffff', fontWeight: '600' },
});
