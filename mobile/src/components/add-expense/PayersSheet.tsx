import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { toInteger, toUIString } from '~/utils/numbers';
import { type PayerDraft, getPayerDraftStatus, toPayerDraft } from '~/utils/payerDraft';

import { Avatar, ListRow, Separator, Sheet, SheetHeader, Text, rowInset } from '@/components/ui';
import { haptics } from '@/lib/haptics';
import { isPendingInvite, useAddExpenseStore } from '@/store/addExpenseStore';
import { colors, layout, radii, spacing, typography } from '@/theme/tokens';

const AVATAR_SIZE = 32;

/**
 * "Paid by: multiple people", like the split editor: what each person paid, read exactly into
 * cents (~/utils/payerDraft), and what is left or over. Done only works when the amounts add up
 * to the total exactly; closing it any other way keeps the payers as they were.
 */
export const PayersSheet: React.FC = () => {
  const open = useAddExpenseStore((s) => s.payersScreenOpen);
  // Mounted again each time it opens, so it starts from the payers chosen before, or empty.
  return <PayersSheetContent key={String(open)} open={open} />;
};

const PayersSheetContent: React.FC<{ open: boolean }> = ({ open }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const participants = useAddExpenseStore((s) => s.participants);
  const currency = useAddExpenseStore((s) => s.currency);
  const amount = useAddExpenseStore((s) => s.amount);
  const { setPayers, setPayersScreenOpen } = useAddExpenseStore((s) => s.actions);
  const [draft, setDraft] = useState<PayerDraft>(() =>
    toPayerDraft(useAddExpenseStore.getState().payers),
  );

  const amountCents = toInteger(amount);
  const status = getPayerDraftStatus(
    amountCents,
    draft,
    participants.filter((p) => !isPendingInvite(p)).map((p) => p.id),
  );
  const money = (cents: number) => `${currency} ${toUIString(cents)}`;

  const done = () => {
    if (!status.isExact) {
      return;
    }
    haptics.selection();
    setPayers(status.payers);
    setPayersScreenOpen(false);
  };

  return (
    <Sheet visible={open} onClose={() => setPayersScreenOpen(false)} size="large" padded={false}>
      <SheetHeader
        title={t('expense.who_paid')}
        confirm={{ label: t('expense.done'), onPress: done, disabled: !status.isExact }}
      />
      <ScrollView
        style={styles.scroll}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{ paddingBottom: insets.bottom }}
      >
        {participants.map((participant, index) => {
          const name = participant.name ?? participant.email ?? '';
          const pending = isPendingInvite(participant);
          const invalid = status.invalidIds.includes(participant.id);
          return (
            <React.Fragment key={participant.id}>
              {0 < index ? <Separator inset={rowInset(AVATAR_SIZE)} /> : null}
              <ListRow
                left={
                  <Avatar
                    name={participant.name}
                    email={participant.email}
                    image={participant.image}
                    size={AVATAR_SIZE}
                  />
                }
                title={name}
                subtitle={pending ? t('expense.invite_pending') : undefined}
                right={
                  <View style={styles.valueField}>
                    <Text color="secondaryLabel">{currency}</Text>
                    <TextInput
                      value={draft[participant.id] ?? ''}
                      onChangeText={(text) =>
                        setDraft((current) => ({ ...current, [participant.id]: text }))
                      }
                      editable={!pending}
                      keyboardType="decimal-pad"
                      selectTextOnFocus
                      placeholder="0"
                      placeholderTextColor={colors.placeholder}
                      selectionColor={colors.tint}
                      cursorColor={colors.tint}
                      accessibilityLabel={t('expense.paid_value_label', { name })}
                      style={[styles.valueInput, invalid ? styles.invalid : null]}
                    />
                  </View>
                }
              />
            </React.Fragment>
          );
        })}
        <Separator inset={0} />
        <View style={styles.footer} accessibilityLiveRegion="polite">
          <Text variant="footnote" color="secondaryLabel">
            {t('expense.payers_total', { amount: money(amountCents) })}
          </Text>
          <Text
            variant="footnote"
            weight="semibold"
            color={status.isExact ? 'secondaryLabel' : 'destructive'}
            testID="payers-status"
          >
            {0 > status.remainingCents
              ? t('expense.amount_over', { amount: money(status.remainingCents) })
              : t('expense.remaining_amount', { amount: money(status.remainingCents) })}
          </Text>
          {0 === status.payers.length ? (
            <Text variant="footnote" color="destructive">
              {t('expense.validation.no_payer')}
            </Text>
          ) : null}
        </View>
      </ScrollView>
    </Sheet>
  );
};

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
  },
  footer: {
    gap: spacing[1],
    paddingHorizontal: layout.rowPadding,
    paddingVertical: spacing[3],
  },
  valueField: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  valueInput: {
    ...typography.body,
    lineHeight: undefined,
    minWidth: 96,
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[1] + 2,
    borderRadius: radii.md,
    borderCurve: 'continuous',
    backgroundColor: colors.tertiaryFill,
    color: colors.label,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  invalid: {
    color: colors.destructive,
  },
});
