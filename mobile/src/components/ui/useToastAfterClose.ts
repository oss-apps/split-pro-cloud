import { type NativeStackNavigationProp, useNavigation } from 'expo-router';
import { useCallback } from 'react';
import { Platform } from 'react-native';

import { getToastCount } from './Toast';

/** Shows the toast anyway if the screen never reports the end of its closing animation. */
const FALLBACK_MS = 1000;

/**
 * For a toast that goes with closing the current screen ("Expense added", then back to the list).
 * Android shows it once the screen has finished closing. A toast appearing while a modal animates
 * away makes React Native resend the modal's header props, and react-native-screens then re-adds the
 * header's buttons to a toolbar that, mid-animation, still holds them: "The specified child already
 * has a parent", and the app goes blank. iOS shows it at once.
 *
 * @example
 * const afterClose = useToastAfterClose();
 * afterClose(() => toast.success(t('expense.added')));
 * router.back();
 */
export const useToastAfterClose = () => {
  const navigation = useNavigation<NativeStackNavigationProp<Record<string, object | undefined>>>();

  return useCallback(
    (show: () => void) => {
      if ('android' !== Platform.OS) {
        show();
        return;
      }

      let shown = false;
      // A toast shown meanwhile (e.g. another request's error) is newer: don't cover it.
      const count = getToastCount();
      const showOnce = () => {
        if (shown) {
          return;
        }
        shown = true;
        unsubscribe();
        if (count === getToastCount()) {
          show();
        }
      };
      const unsubscribe = navigation.addListener('transitionEnd', (event) => {
        if (event.data.closing) {
          showOnce();
        }
      });
      // Not cleared on unmount: the screen may be gone before the toast is due.
      setTimeout(showOnce, FALLBACK_MS);
    },
    [navigation],
  );
};
