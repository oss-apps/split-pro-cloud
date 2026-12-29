import { Stack, useRoute } from 'expo-router';
import { useNavigationState } from 'expo-router/react-navigation';
import React, { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';

import { goBackOr } from '@/lib/navigation';
import { isOverSheet } from '@/lib/sheets';

import { HeaderActions } from './HeaderActions';
import { icons } from './Icon';

/**
 * Whether iOS shows this screen without a back button: it opened over a sheet (from a link or a
 * notification), so UIKit presents it as another sheet, with a navigation bar of its own.
 */
export const useIsOverSheet = () => {
  const { key } = useRoute();
  return useNavigationState((state) => 'ios' === Platform.OS && isOverSheet(state.routes, key));
};

/**
 * The missing back button, which returns to the sheet with what was entered there. Android has its
 * own back button in this case.
 *
 * Memoized because it's in the stack's `screenLayout`, which renders again whenever a screen's
 * options change: setting them here on each of those renders would never end.
 */
export const OverSheetBack: React.FC = memo(() => {
  const { t } = useTranslation();

  if (!useIsOverSheet()) {
    return null;
  }

  return (
    <>
      {/* Joining a group hides the header; it holds the button. */}
      <Stack.Screen options={{ headerShown: true }} />
      <HeaderActions
        placement="left"
        actions={[{ label: t('common.back'), icon: icons.chevronLeft, onPress: () => goBackOr() }]}
      />
    </>
  );
});
OverSheetBack.displayName = 'OverSheetBack';
