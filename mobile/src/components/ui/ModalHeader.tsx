import { Stack, useFocusEffect } from 'expo-router';
import React, { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { BackHandler, Platform } from 'react-native';

import { isLiquidGlassEra } from '@/theme/tokens';

import { type HeaderAction, HeaderActions } from './HeaderActions';
import { type IconName, icons } from './Icon';

/**
 * iOS 26 modals use glass ✕ and ✓ buttons, earlier iOS "Cancel" and a bold "Done" text button.
 * A Material full-screen dialog has ✕ and a text button ("Save").
 */
const cancelHasIcon = 'ios' !== Platform.OS || isLiquidGlassEra;
const confirmHasIcon = 'ios' === Platform.OS && isLiquidGlassEra;

export interface ModalHeaderProps {
  /** Sets the screen's title. Leave out when the layout sets it. */
  title?: string;
  /** Cancel (✕) on the left: closes the modal. */
  onCancel?: () => void;
  /** E.g. while saving. The screen has to stop swipes and Android's back button itself. */
  cancelDisabled?: boolean;
  /** Read out (and shown before iOS 26) instead of "Cancel", e.g. "Close" when nothing is lost. */
  cancelLabel?: string;
  /** Back (‹) on the left instead of Cancel, for a later step inside the modal. */
  onBack?: () => void;
  /** The confirm action on the right, filled with the tint. Its icon defaults to a checkmark. */
  confirm?: {
    label: string;
    icon?: IconName;
    onPress: () => void;
    disabled?: boolean;
    loading?: boolean;
  };
}

/**
 * The header of a modal form (add expense, new group, edit profile, settle up…): Cancel on the left
 * and the confirm action on the right, like Calendar's new event on iOS and a Material full-screen
 * dialog on Android.
 */
export const ModalHeader: React.FC<ModalHeaderProps> = ({
  title,
  onCancel,
  cancelDisabled,
  cancelLabel,
  onBack,
  confirm,
}) => {
  const { t } = useTranslation();

  // Android's back button goes to the previous step too, instead of closing the whole modal.
  useFocusEffect(
    useCallback(() => {
      if (!onBack || 'android' !== Platform.OS) {
        return;
      }

      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        onBack();
        return true;
      });
      return () => subscription.remove();
    }, [onBack]),
  );

  const left: HeaderAction | undefined = onBack
    ? { label: t('common.back'), icon: icons.chevronLeft, onPress: onBack }
    : onCancel
      ? {
          label: cancelLabel ?? t('common.cancel'),
          icon: cancelHasIcon ? icons.close : undefined,
          onPress: onCancel,
          disabled: cancelDisabled,
        }
      : undefined;

  return (
    <>
      {undefined !== title ? <Stack.Screen options={{ title }} /> : null}
      {left ? <HeaderActions placement="left" actions={[left]} /> : null}
      {confirm ? (
        <HeaderActions
          actions={[
            {
              ...confirm,
              icon: confirmHasIcon ? (confirm.icon ?? icons.check) : undefined,
              variant: 'prominent',
            },
          ]}
        />
      ) : null}
    </>
  );
};
