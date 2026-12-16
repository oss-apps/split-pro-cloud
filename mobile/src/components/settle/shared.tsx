import { type Href } from 'expo-router';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet } from 'react-native';

import { toFixedNumber } from '~/utils/numbers';
import { type PaidReceipt } from '~/utils/explanation';
import { PaidStamp } from './PaidStamp';

import { ModalHeader, Text, toast } from '@/components/ui';
import { api } from '@/lib/api';
import { parseMoneyInput } from '@/lib/money';
import { goBackOr } from '@/lib/navigation';
import { getErrorMessage, runGuarded } from '@/lib/submitGuard';
import { useSubmitGuard } from '@/lib/useSubmitGuard';
import { layout, spacing } from '@/theme/tokens';

/** The amount field's text for a balance in cents, e.g. `1250` → `12.5`. */
export const toAmountInput = (cents: number) => toFixedNumber(Math.abs(cents)).toString();

/**
 * Validates what was typed. `value` is in major units (e.g. 12.5): the expense mutations take
 * amounts like the web's forms do, and the server stores them as cents.
 */
export const readAmount = (text: string) => {
  const cents = parseMoneyInput(text);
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
 * Keep the saved payment independent of live balances, which may disappear on refresh.
 * The submit guard stays held through confirmation.
 */
export const useSettleUpSave = (fallback: Href) => {
  const { t } = useTranslation();
  const utils = api.useUtils();
  const submitGuard = useSubmitGuard();

  const [receipt, setReceipt] = useState<PaidReceipt>();
  const runSave = (save: () => Promise<PaidReceipt | false>) =>
    void runGuarded(
      submitGuard,
      async () => {
        const payment = await save();
        if (!payment) {
          return false;
        }

        setReceipt(payment);
        utils.user.invalidate().catch(console.error);
        utils.group.invalidate().catch(console.error);
        return true;
      },
      (error) => toast.error(getErrorMessage(error, t('balances.settle.save_failed'))),
    );
  return {
    runSave,
    confirmation: receipt && <PaidStamp receipt={receipt} done={() => goBackOr(fallback)} />,
  };
};

const styles = StyleSheet.create({
  notice: {
    paddingHorizontal: layout.sectionMargin + layout.rowPadding,
    paddingBottom: spacing[2],
  },
});
