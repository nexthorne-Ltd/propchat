/// <reference types="node" />
import fs from 'node:fs';
import path from 'node:path';
import type { ConfigContext, ExpoConfig } from 'expo/config';

/*
 * app.json holds the settings; this only adds Firebase's google-services.json
 * when it is present. Android push (FCM) needs it, but a build without it
 * should still work for trying the app, just without notifications.
 * ZENTRY_APP_URL overrides the site the app opens (e.g. a staging host).
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  const googleServices = path.join(__dirname, 'google-services.json');
  const appUrl = process.env.ZENTRY_APP_URL || config.extra?.appUrl;
  return {
    ...(config as ExpoConfig),
    android: {
      ...config.android,
      ...(fs.existsSync(googleServices) ? { googleServicesFile: './google-services.json' } : {}),
    },
    extra: { ...config.extra, appUrl },
  };
};
