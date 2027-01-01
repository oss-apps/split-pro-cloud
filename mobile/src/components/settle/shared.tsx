import { type Href } from 'expo-router';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet } from 'react-native';

import { toAmountText } from '~/utils/amountInput';
import { toFixedNumber } from '~/utils/numbers';

import { useCurrentUser } from '@/components/expense/useCurrentUser';
import { ModalHeader, Text, toast } from '@/components/ui';
import { useToastAfterClose } from '@/components/ui/useToastAfterClose';
import { api } from '@/lib/api';
import { parseMoneyInput } from '@/lib/money';
import { goBackOr } from '@/lib/navigation';
import { canReview, reviewPrompt } from '@/lib/storeReview';
import { getErrorMessage, runGuarded } from '@/lib/submitGuard';
import { useSubmitGuard } from '@/lib/useSubmitGuard';
import { layout, spacing } from '@/theme/tokens';

/** The amount field's text for a balance in cents, e.g. `1250` → `12.5`. */
export const toAmountInput = (cents: number) => toAmountText(toFixedNumber(Math.abs(cents)));

/**
 * Validates what was typed. `value` is in major units (e.g. 12.5): the expense mutations take
 * amounts like the web's forms do, and the server stores them as cents.
 */
export const readAmount = (text: string, currency?: string) => {
  const cents = parseMoneyInput(text, currency);
  return null === cents ? null : toFixedNumber(cents);
};

export interface SettleHeaderProps {
  /** The sheet's title for this step. */
  title: string;
  /** Goes to the previous step; without it the left button closes the sheet. */
  onBack?: () => void;
  /** Shows Save (✓) on the right: the amount step. */
  save?: { onPress: () => void; loading: boolean };
}

/**
 * The sheet's native header for the current step: Close or Back on the left, Save on the right,
 * like a system form sheet.
 */
export const SettleHeader: React.FC<SettleHeaderProps> = ({ title, onBack, save }) => {
  const { t } = useTranslation();

  return (
    <ModalHeader
      title={title}
      onBack={onBack}
      onCancel={() => goBackOr()}
      cancelLabel={t('balances.settle.close')}
      confirm={save ? { label: t('balances.settle.save'), ...save } : undefined}
    />
  );
};

/** "Balances changed…": shown above the choice that was dropped. */
export const Notice: React.FC<{ children: string }> = ({ children }) => (
  <Text variant="footnote" color="negative" style={styles.notice} accessibilityRole="alert">
    {children}
  </Text>
);

/**
 * Runs a settle-up save: `save` validates and records the payment, returning `false` when it
 * didn't (e.g. after an alert). Then balances refresh and the sheet closes. Guarded so a second
 * tap before the next render is ignored; any failure, from preparing the payment to closing,
 * shows the error and makes Save work again. `fallback` is shown instead when the sheet was opened
 * without anything to go back to (e.g. from a link).
 */
export const useSettleUpSave = (fallback: Href) => {
  const { t } = useTranslation();
  const userId = useCurrentUser()?.id;
  const utils = api.useUtils();
  const submitGuard = useSubmitGuard();
  const afterClose = useToastAfterClose();

  return (save: () => Promise<boolean>) =>
    void runGuarded(
      submitGuard,
      async () => {
        if (!(await save())) {
          return false;
        }

        utils.user.invalidate().catch(console.error);
        utils.group.invalidate().catch(console.error);
        // Plays the success haptic.
        const message = t('balances.settle.saved');
        afterClose(() => toast.success(message));
        goBackOr(fallback);
        if (canReview && userId) void reviewPrompt.record(userId, 'settle');
        return true;
      },
      (error) => toast.error(getErrorMessage(error, t('balances.settle.save_failed'))),
    );
};

const styles = StyleSheet.create({
  notice: {
    paddingHorizontal: layout.sectionMargin + layout.rowPadding,
    paddingBottom: spacing[2],
  },
});
