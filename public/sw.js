// Zen-try Progressive Web App Service Worker (v3.0.0)
const CACHE_NAME = 'zen-try-pwa-v3';

const STATIC_ASSETS = [
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
  '/apple-touch-icon.png',
  '/favicon.png',
  '/manifest.webmanifest',
];

// 1. Install Event: Cache icons and static metadata
self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS).catch((err) => {
        console.debug('[Zen-try SW] Pre-cache non-fatal warning:', err);
      });
    })
  );
});

// 2. Activate Event: Wipe all old caches and claim clients immediately
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => {
        return Promise.all(
          keys.map((key) => {
            if (key !== CACHE_NAME) {
              return caches.delete(key);
            }
          })
        );
      })
      .then(() => self.clients.claim())
  );
});

// 3. Message Event: Allow manual skip waiting from client
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// 4. Fetch Event:
// CRITICAL: NEVER intercept 'navigate' requests! Let the browser handle page navigations,
// cookies, auth redirects, and streaming server responses directly without trapping the user
// in fake offline/reload loops.
self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Let browser natively handle all page navigations
  if (request.mode === 'navigate') {
    return;
  }

  const url = new URL(request.url);

  // Bypass non-GET, internal HMR, Supabase APIs, Cloudinary, and Next.js APIs
  if (
    request.method !== 'GET' ||
    !url.protocol.startsWith('http') ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/_next/webpack-hmr') ||
    url.hostname.includes('supabase.co') ||
    url.hostname.includes('cloudinary.com')
  ) {
    return;
  }

  // Static assets (images, icons, fonts) -> Stale-while-revalidate
  if (
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.jpg') ||
    url.pathname.endsWith('.svg') ||
    url.pathname.endsWith('.ico') ||
    url.pathname.endsWith('.woff2')
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const fetchPromise = fetch(request)
          .then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              const resClone = networkResponse.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, resClone));
            }
            return networkResponse;
          })
          .catch(() => cached);
        return cached || fetchPromise;
      })
    );
    return;
  }

  // Pass through everything else
  return;
});

// 5. Push Notification Handler
// Payload from src/lib/push/send.ts: { title, body, url, tag, conversationId }.
// One notification per conversation (same tag), alerting again on each new
// message, so a customer typing five lines is one entry, not five.
self.addEventListener('push', (event) => {
  let data = { title: 'Zen-try', body: 'New message', url: '/dashboard' };
  try {
    if (event.data) data = Object.assign(data, event.data.json());
  } catch (e) {
    if (event.data) data.body = event.data.text();
  }

  const options = {
    body: data.body || 'New message',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    vibrate: [100, 50, 100],
    tag: data.tag || undefined,
    renotify: Boolean(data.tag),
    timestamp: Date.now(),
    data: {
      url: data.url || '/dashboard',
      conversationId: data.conversationId || null,
    },
  };

  event.waitUntil(self.registration.showNotification(data.title || 'Zen-try', options));
});

// 6. Notification Click Handler: open the conversation. An open dashboard is
// focused and asked to open it in place; otherwise a window opens on the
// conversation's link.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const info = event.notification.data || {};
  const targetUrl = new URL(info.url || '/dashboard', self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clientList) => {
      for (const client of clientList) {
        if (new URL(client.url).pathname.startsWith('/dashboard') && 'focus' in client) {
          await client.focus();
          if (info.conversationId) {
            client.postMessage({ type: 'OPEN_CONVERSATION', conversationId: info.conversationId });
          }
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
