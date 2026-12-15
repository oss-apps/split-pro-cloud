import { type ConfigContext, type ExpoConfig } from 'expo/config';
import {
  AndroidConfig,
  type ConfigPlugin,
  withAndroidColors,
  withAndroidColorsNight,
  withAndroidStyles,
} from 'expo/config-plugins';

/**
 * Native colors, from the theme's palette (src/theme/palette.ts: SIGNAL, SURFACES.background,
 * BRAND). The config can't import it, so palette.test.ts checks these stay the same.
 */
export const NATIVE_COLORS = {
  /** The signal orange, behind the adaptive icon's mark (assets: scripts/brand-assets.sh). */
  iconBackground: '#ff602a',
  /** The page grays, behind the splash screen's mark. */
  splashBackground: { light: '#e9ebea', dark: '#242626' },
  /** The tint, for Android's accent and primary color. */
  tint: { light: '#ad3b0d', dark: '#ff8762' },
};

const ICON_BACKGROUND = NATIVE_COLORS.iconBackground;
const SPLASH_BACKGROUND = NATIVE_COLORS.splashBackground;
const BRAND = NATIVE_COLORS.tint;

/**
 * Android's native accent (`colorAccent`): what system dialogs (Alert.alert) draw their buttons in,
 * otherwise AppCompat's teal. The theme's tint, the brighter one at night.
 */
const withBrandAndroidAccent: ConfigPlugin = (config) => {
  const accent = (value: string) => (colors: AndroidConfig.Resources.ResourceXML) =>
    AndroidConfig.Colors.assignColorValue(colors, { name: 'colorAccent', value });

  const withDay = withAndroidColors(config, (mod) => {
    mod.modResults = accent(BRAND.light)(mod.modResults);
    return mod;
  });
  const withNight = withAndroidColorsNight(withDay, (mod) => {
    mod.modResults = accent(BRAND.dark)(mod.modResults);
    return mod;
  });

  return withAndroidStyles(withNight, (mod) => {
    mod.modResults = AndroidConfig.Styles.assignStylesValue(mod.modResults, {
      add: true,
      parent: AndroidConfig.Styles.getAppThemeGroup(),
      name: 'colorAccent',
      value: '@color/colorAccent',
    });
    return mod;
  });
};

// @koushikdotdev/splitpro on expo.dev. Push tokens and EAS builds are tied to it.
const EAS_PROJECT_ID = '82694b46-ca71-4652-a8cf-2674a5ced9e4';

// The release workflow sets APP_VERSION from the release tag (see RELEASING.md).
const APP_VERSION = process.env.APP_VERSION || '1.0.0';

const appConfig = ({ config }: ConfigContext): ExpoConfig => ({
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
  // Android's colorPrimary (recents, some system widgets): the theme's tint.
  primaryColor: BRAND.light,
  icon: './assets/icon.png',
  // Follows the system appearance; colors come from semantic tokens (src/theme/tokens.ts).
  userInterfaceStyle: 'automatic',
  ios: {
    bundleIdentifier: 'app.splitpro',
    // iOS 18+ home screens: the mark alone in dark and tinted modes.
    icon: {
      light: './assets/icon.png',
      dark: './assets/icon-dark.png',
      tinted: './assets/icon-tinted.png',
    },
    supportsTablet: true,
    usesAppleSignIn: true,
    entitlements: {
      'com.apple.developer.devicecheck.appattest-environment':
        'development' === process.env.NODE_ENV && !process.env.EAS_BUILD_PROFILE
          ? 'development'
          : 'production',
    },
    // Only standard HTTPS, which is exempt from export compliance paperwork.
    infoPlist: { ITSAppUsesNonExemptEncryption: false },
    associatedDomains: ['applinks:splitpro.app'],
  },
  android: {
    package: 'app.splitpro',
    googleServicesFile: process.env.GOOGLE_SERVICES_JSON ?? undefined,
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-icon.png',
      monochromeImage: './assets/adaptive-icon-monochrome.png',
      backgroundColor: ICON_BACKGROUND,
    },
    intentFilters: [
      {
        action: 'VIEW',
        autoVerify: true,
        category: ['BROWSABLE', 'DEFAULT'],
        data: [{ scheme: 'https', host: 'splitpro.app', pathPrefix: '/join-group' }],
      },
    ],
  },
  plugins: [
    'expo-router',
    ['expo-quick-actions', { androidIcons: { quick_add: './assets/quick-add.png' } }],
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
      { icon: './assets/notification-icon.png', color: ICON_BACKGROUND, defaultChannel: 'default' },
    ],
    [
      'expo-splash-screen',
      {
        image: './assets/splash-icon.png',
        imageWidth: 160,
        backgroundColor: SPLASH_BACKGROUND.light,
        dark: { image: './assets/splash-icon-dark.png', backgroundColor: SPLASH_BACKGROUND.dark },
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

export default (context: ConfigContext): ExpoConfig => withBrandAndroidAccent(appConfig(context));
