import { AppleAuthenticationButtonStyle } from 'expo-apple-authentication';
import { useColorScheme } from 'react-native';

/** Google's sign-in button colors (developers.google.com/identity/branding-guidelines). */
const GOOGLE_BUTTON = {
  light: { background: '#ffffff', border: '#747775', text: '#1f1f1f' },
  dark: { background: '#131314', border: '#8e918f', text: '#e3e3e3' },
} as const;

export const googleMark = {
  red: '#EA4335',
  blue: '#4285F4',
  yellow: '#FBBC05',
  green: '#34A853',
} as const;

/** Provider-mandated exceptions to the app palette. */
export const useSignInTheme = () => {
  const dark = 'dark' === useColorScheme();
  return {
    google: GOOGLE_BUTTON[dark ? 'dark' : 'light'],
    appleStyle: dark ? AppleAuthenticationButtonStyle.WHITE : AppleAuthenticationButtonStyle.BLACK,
  };
};
