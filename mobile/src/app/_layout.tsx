import { savedLanguageLoaded, useFollowPhoneLanguage } from '@/i18n';

import { SplashScreen, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useState } from 'react';
import { LogBox, Platform, StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { Toaster } from '@/components/ui';
import { ApiProvider } from '@/providers/ApiProvider';
import { ExpenseShortcuts } from '@/providers/ExpenseShortcuts';
import { useSaveLinkWhileSignedOut } from '@/providers/usePendingLink';
import { useAuthStore } from '@/store/authStore';
import { useNavigationTheme } from '@/theme/navigation';
import { colors } from '@/theme/tokens';

void SplashScreen.preventAutoHideAsync();

// React Native's own dev warning when a native-driven animation (pull to refresh, the large title)
// ends with no JS listener. Nothing to fix in the app.
LogBox.ignoreLogs(['Sending `onAnimatedValueUpdate` with no listeners registered']);

const RootLayout = () => {
  const navigationTheme = useNavigationTheme();
  const status = useAuthStore((state) => state.status);
  const hydrate = useAuthStore((state) => state.hydrate);
  // The saved language is read from SecureStore, so English (or the phone's) doesn't flash first
  const [languageLoaded, setLanguageLoaded] = useState(false);
  const isReady = 'loading' !== status && languageLoaded;

  useSaveLinkWhileSignedOut();
  useFollowPhoneLanguage();

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    void savedLanguageLoaded.finally(() => setLanguageLoaded(true));
  }, []);

  useEffect(() => {
    if (isReady) {
      void SplashScreen.hideAsync();
    }
  }, [isReady]);

  if (!isReady) {
    return null;
  }

  const isSignedIn = 'signedIn' === status;

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <ThemeProvider value={navigationTheme}>
          <ApiProvider>
            <StatusBar style="auto" />
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: colors.background },
              }}
            >
              <Stack.Screen name="index" />
              <Stack.Protected guard={isSignedIn}>
                <Stack.Screen name="(app)" />
              </Stack.Protected>
              <Stack.Protected guard={!isSignedIn}>
                <Stack.Screen name="(auth)" />
              </Stack.Protected>
            </Stack>
            {'web' !== Platform.OS && <ExpenseShortcuts />}
            <Toaster />
          </ApiProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});

export default RootLayout;
