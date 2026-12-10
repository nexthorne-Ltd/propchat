# Zentry Android app (Expo)

The agent dashboard (`https://www.zen-try.site/dashboard`) in a WebView, with native
push notifications for new chats and customer replies. The website is
unchanged and keeps working on its own; this app is a second way in.

## How notifications reach the phone

1. On launch the app creates the `messages` notification channel and, once
   the agent allows notifications, gets an **Expo push token**.
2. The app puts the token on `window.__ZENTRY_NATIVE__` in the page. The
   dashboard (`src/lib/push/client.ts`) saves it for the signed-in agent with
   `saveNativePushTokenAction` → `agent_push_subscriptions` (`kind = 'expo'`).
3. A customer message fires `trg_request_agent_push` in the database →
   `/api/push/dispatch` → `src/lib/push/send.ts`, which sends through
   `https://exp.host/--/api/v2/push/send` (Expo → Firebase → phone).
4. Tapping a notification opens that conversation in the app.

"Turn on notifications" in the inbox banner or in Settings → Notifications
asks the app for permission (Android 13+ shows the system prompt).

## One-time setup

You need an Expo account (free) and a Firebase project (free).

1. **Install and log in**
   ```powershell
   cd mobile
   npm install
   npx eas-cli@latest login
   npx eas-cli@latest init
   ```
   `init` creates the EAS project. If it can't write the id itself (this app
   uses `app.config.ts`), add it to `app.json` under `expo.extra.eas.projectId`.

2. **Firebase (Android push)**
   - console.firebase.google.com → create a project → add an **Android app**
     with package name `com.zentry.app`.
   - Download `google-services.json` into this folder (`mobile/`). It may be
     committed; `app.config.ts` picks it up automatically.
   - Project settings → Service accounts → **Generate new private key**.
     Upload that JSON to Expo (never commit it):
     ```powershell
     npx eas-cli@latest credentials
     ```
     Android → production → Google Service Account → FCM V1 → upload.

3. **Server**: apply the migration `20261210090000_agent_push_notifications.sql`
   and make sure the Vault secrets `zentry_app_url` and `zentry_cron_secret`
   exist. If enhanced push security is on in the Expo project, set
   `EXPO_ACCESS_TOKEN` in Vercel.

## Build the APK

```powershell
npm run build:apk
```

EAS builds in the cloud (about 10–20 minutes) and prints a link to download
the `.apk`. The first build asks to create an Android signing key: let EAS
generate and keep it. For the Play Store use `npm run build:playstore` (an
`.aab`).

Bump `expo.version` and `expo.android.versionCode` in `app.json` for every
new release.

## Notes

- **Google sign-in does not work inside the app** (Google blocks sign-in from
  WebViews). Agents sign in with email and password in the app.
- Links to other sites open in the phone's browser; only the Zentry site stays
  in the app. Point the app elsewhere (e.g. staging) with
  `ZENTRY_APP_URL=https://staging.example.com npm run build:apk`.
- Push does not work in Expo Go. Test on a real phone with the built APK.
- `android/` is generated at build time (Continuous Native Generation); don't
  create or edit it by hand.
