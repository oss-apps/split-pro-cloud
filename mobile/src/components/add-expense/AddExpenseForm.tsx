import { SplitType } from '@prisma/client';
import React, { type RefObject, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type LayoutChangeEvent, StyleSheet, type TextInputInstance, View } from 'react-native';

import { useCategorySuggestion } from '~/hooks/useCategorySuggestion';
import { toInteger, toUIString } from '~/utils/numbers';
import { getPayersDifference } from '~/utils/payerDraft';

import { Avatar, CurrencySheet, Input, ListRow, Section, Text } from '@/components/ui';
import { layout, spacing } from '@/theme/tokens';
import { api } from '@/lib/api';
import { useAppConfig } from '@/lib/appConfig';
import { confirmAction } from '@/lib/dialogs';
import { isPad } from '@/lib/twoPane';
import { PHONE_COLUMN } from '@/lib/twoPaneRule';
import { hasNoPayer, isSplitWaitingForInvite, useAddExpenseStore } from '@/store/addExpenseStore';
import { useRecentCurrencies } from '@/store/recentCurrencies';

import { AmountField } from './AmountField';
import {
  CategoryRow,
  DateRow,
  PaidByRow,
  RepeatRow,
  SplitRow,
  useRepeatFooter,
} from './DetailRows';
import { ParticipantsInput } from './ParticipantsInput';
import { ReceiptRow } from './ReceiptRow';
import { SelectUserOrGroup } from './SelectUserOrGroup';
import { PayersSheet } from './PayersSheet';
import { SplitEditorSheet } from './SplitEditorSheet';
import { translateDefaultSplitNote } from '@/i18n/shared';

/**
 * The add/edit expense form, like the web's AddOrEditExpensePage, as an inset-grouped form: who
 * it's with, the amount, the description, then how it's split and the details. Saving is the
 * header's Save button.
 */
export const AddExpenseForm: React.FC<{
  expenseId: string | undefined;
  isAmountTooLarge: boolean;
  /** Focused when Save finds the amount or the description missing. */
  amountRef?: RefObject<TextInputInstance | null>;
  descriptionRef?: RefObject<TextInputInstance | null>;
}> = ({ expenseId, isAmountTooLarge, amountRef, descriptionRef }) => {
  const { t } = useTranslation();
  const [currencyOpen, setCurrencyOpen] = useState(false);
  // iPad: our number pad under the amount, and with room (a pane in landscape) the amount and pad
  // beside the rest of the form.
  const [formWidth, setFormWidth] = useState(0);
  const wide = isPad && WIDE_FORM <= formWidth;

  const showFriends = useAddExpenseStore((s) => s.showFriends);
  const participants = useAddExpenseStore((s) => s.participants);
  const group = useAddExpenseStore((s) => s.group);
  const currentUser = useAddExpenseStore((s) => s.currentUser);
  const currency = useAddExpenseStore((s) => s.currency);
  const description = useAddExpenseStore((s) => s.description);
  const defaultSplitHint = useAddExpenseStore((s) => s.defaultSplitHint);
  const splitType = useAddExpenseStore((s) => s.splitType);
  const config = useAppConfig();
  const suggestion = api.user.suggestCategory.useMutation({ retry: false });
  useCategorySuggestion(
    !expenseId && config.categorySuggestions && 'SETTLEMENT' !== splitType,
    suggestion.mutateAsync,
  );
  const isWaitingForInvite = useAddExpenseStore(isSplitWaitingForInvite);
  const payers = useAddExpenseStore((s) => s.payers);
  const amount = useAddExpenseStore((s) => s.amount);
  const noPayer = useAddExpenseStore(hasNoPayer);
  const { setCurrency, setPreferredCurrency, setDescription, setGroup, setParticipants } =
    useAddExpenseStore((s) => s.actions);
  const recentCurrencies = useRecentCurrencies((s) => s.recent);
  const rememberCurrency = useRecentCurrencies((s) => s.remember);
  const updateProfile = api.user.updateUserDetail.useMutation();
  const repeatFooter = useRepeatFooter();

  const onChangeCurrency = (code: string) => {
    updateProfile.mutate({ currency: code });
    setCurrency(code);
    setPreferredCurrency(code);
    rememberCurrency(code);
  };

  const defaultSplitNote = defaultSplitHint
    ? (translateDefaultSplitNote(
        t,
        defaultSplitHint,
        participants
          .filter((participant) => defaultSplitHint.addedIds.includes(participant.id))
          .map((participant) => participant.name ?? participant.email ?? ''),
        defaultSplitHint.outdated,
      ) ?? t('expense.default_split_used'))
    : undefined;

  const showSelector = showFriends || (1 === participants.length && !group);

  // What several people paid no longer adding up (e.g. after changing the amount), or nobody
  // chosen after everyone who paid left: said under "Paid by" until it's fixed.
  const amountCents = toInteger(amount);
  const payersNote = noPayer
    ? t('expense.validation.no_payer')
    : 0 !== getPayersDifference(amountCents, payers)
      ? t('expense.payers_mismatch', {
          paid: `${currency} ${toUIString((payers ?? []).reduce((sum, p) => sum + p.paid, 0))}`,
          total: `${currency} ${toUIString(amountCents)}`,
        })
      : undefined;

  const details = (
    <>
      <Section style={styles.block}>
        <View style={styles.description}>
          <CategoryRow />
          <View style={styles.grow}>
            <Input
              ref={descriptionRef}
              inline
              style={styles.field}
              value={description}
              onChangeText={setDescription}
              placeholder={t('expense.description_placeholder')}
              returnKeyType="done"
              submitBehavior="blurAndSubmit"
              autoCapitalize="sentences"
              accessibilityLabel={t('expense.description_placeholder')}
            />
          </View>
        </View>
      </Section>
      <Section
        style={styles.rows}
        dividerInset={layout.rowPadding}
        footer={payersNote ?? (isWaitingForInvite ? t('expense.split_waiting') : defaultSplitNote)}
      >
        {group ? (
          <ListRow
            title={t('expense.detail.group')}
            right={
              <View style={styles.group}>
                <Avatar
                  id={group.id}
                  artKey={group.artKey}
                  image={group.image}
                  name={group.name}
                  group
                  size={24}
                />
                <Text color="secondaryLabel" numberOfLines={1} style={styles.groupName}>
                  {group.name}
                </Text>
              </View>
            }
            accessory={expenseId ? undefined : 'chevron'}
            onPress={
              expenseId
                ? undefined
                : () =>
                    confirmAction({
                      title: t('expense.change_group'),
                      message: t('expense.change_group_hint'),
                      confirmLabel: t('common.continue'),
                      cancelLabel: t('common.cancel'),
                      onConfirm: () => {
                        setGroup(undefined);
                        if (currentUser) setParticipants([currentUser]);
                      },
                    })
            }
          />
        ) : null}
        <PaidByRow />
        <SplitRow />
      </Section>
      <View style={styles.tools}>
        <DateRow />
        <ReceiptRow isEditing={!!expenseId} />
      </View>
      {/* Payments don't repeat, and expenses several people paid don't yet. */}
      {SplitType.SETTLEMENT === splitType || payers?.length ? null : (
        <Section footer={repeatFooter}>
          <RepeatRow />
        </Section>
      )}
    </>
  );

  return (
    <>
      {!group || showSelector ? <ParticipantsInput isEditing={!!expenseId} /> : null}
      {showSelector ? (
        <SelectUserOrGroup />
      ) : (
        <>
          {isPad ? (
            <View
              onLayout={(event: LayoutChangeEvent) => setFormWidth(event.nativeEvent.layout.width)}
              style={wide ? styles.wide : null}
            >
              <View style={wide ? styles.amountColumn : null}>
                <AmountField
                  ref={amountRef}
                  isAmountTooLarge={isAmountTooLarge}
                  autoFocus={!expenseId}
                  onPressCurrency={() => setCurrencyOpen(true)}
                  keypad={isPad}
                />
              </View>
              <View style={wide ? styles.formColumn : null}>{details}</View>
            </View>
          ) : (
            <>
              <AmountField
                ref={amountRef}
                isAmountTooLarge={isAmountTooLarge}
                autoFocus={!expenseId}
                onPressCurrency={() => setCurrencyOpen(true)}
              />
              {details}
            </>
          )}
        </>
      )}

      <CurrencySheet
        visible={currencyOpen}
        value={currency}
        recent={recentCurrencies}
        onChange={onChangeCurrency}
        onClose={() => setCurrencyOpen(false)}
      />
      <SplitEditorSheet />
      <PayersSheet />
    </>
  );
};

/** A form at least this wide (an iPad pane in landscape) puts the amount beside the rest. */
const WIDE_FORM = 760;

const styles = StyleSheet.create({
  wide: { flexDirection: 'row', alignItems: 'flex-start' },
  amountColumn: { width: PHONE_COLUMN + 2 * layout.sectionMargin },
  formColumn: { flex: 1 },
  block: { marginBottom: spacing[4] },
  rows: { marginBottom: spacing[2] },
  description: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: spacing[4],
    minHeight: 54,
  },
  field: { paddingLeft: spacing[2] },
  grow: { flex: 1 },
  group: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], maxWidth: '65%' },
  groupName: { flexShrink: 1 },
  tools: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    marginHorizontal: layout.sectionMargin,
    marginBottom: spacing[3],
  },
});
