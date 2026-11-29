import { type ConfigContext, type ExpoConfig } from 'expo/config';

/** The brand's dark navy, behind the adaptive icon. */
const ICON_BACKGROUND = '#030711';

// @koushikdotdev/splitpro on expo.dev. Push tokens and EAS builds are tied to it.
const EAS_PROJECT_ID = '82694b46-ca71-4652-a8cf-2674a5ced9e4';

// The release workflow sets APP_VERSION from the release tag (see RELEASING.md).
const APP_VERSION = process.env.APP_VERSION || '1.0.0';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'SplitPro',
  slug: 'splitpro',
  owner: 'koushikdotdev',
  scheme: 'splitpro',
  version: APP_VERSION,
  // Over-the-air JS updates from Expo Update (see RELEASING.md). The fingerprint policy hashes the
  // native code and config, so an update only reaches binaries built from the same native code.
  // The default check on launch downloads in the background and applies on the next launch.
  runtimeVersion: { policy: 'fingerprint' },
  updates: {
    url: `https://u.expo.dev/${EAS_PROJECT_ID}`,
  },
  orientation: 'portrait',
  icon: './assets/icon.png',
  // Follows the system appearance; colors come from semantic tokens (src/theme/tokens.ts).
  userInterfaceStyle: 'automatic',
  ios: {
    bundleIdentifier: 'app.splitpro',
    supportsTablet: true,
    usesAppleSignIn: true,
    // Only standard HTTPS, which is exempt from export compliance paperwork.
    infoPlist: { ITSAppUsesNonExemptEncryption: false },
    // TODO: enable universal links once https://splitpro.app/.well-known/apple-app-site-association
    // is served: associatedDomains: ['applinks:splitpro.app'],
  },
  android: {
    package: 'app.splitpro',
    googleServicesFile: process.env.GOOGLE_SERVICES_JSON ?? undefined,
    adaptiveIcon: {
      foregroundImage: './assets/icon.png',
      backgroundColor: ICON_BACKGROUND,
    },
    // TODO: add App Links once https://splitpro.app/.well-known/assetlinks.json is served:
    // intentFilters: [{ action: 'VIEW', autoVerify: true, category: ['BROWSABLE', 'DEFAULT'],
    //   data: [{ scheme: 'https', host: 'splitpro.app' }] }],
  },
  plugins: [
    'expo-router',
    'expo-status-bar',
    // No biometrics, so no Face ID usage text.
    ['expo-secure-store', { faceIDPermission: false }],
    'expo-localization',
    'expo-font',
    'expo-image',
    'expo-apple-authentication',
    'expo-web-browser',
    [
      'expo-image-picker',
      {
        photosPermission: 'SplitPro uses your photos to attach receipts to expenses.',
        cameraPermission: 'SplitPro uses the camera to take photos of receipts.',
        // Photos only, never video.
        microphonePermission: false,
      },
    ],
    [
      'expo-notifications',
      { icon: './assets/notification-icon.png', color: '#06b6d4', defaultChannel: 'default' },
    ],
    [
      'expo-splash-screen',
      {
        image: './assets/splash-icon.png',
        imageWidth: 160,
        backgroundColor: '#ffffff',
        dark: { backgroundColor: '#000000' },
      },
    ],
  ],
  extra: {
    ...config.extra,
    eas: { ...config.extra?.eas, projectId: EAS_PROJECT_ID },
  },
  experiments: {
    typedRoutes: true,
  },
});
