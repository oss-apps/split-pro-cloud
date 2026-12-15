import React, { forwardRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Pressable,
  StyleSheet,
  TextInput,
  type TextInputInstance,
  useWindowDimensions,
  View,
} from 'react-native';

import { MAX_AMOUNT_CENTS, toInteger, toUIString } from '~/utils/numbers';

import { Icon, Text, icons } from '@/components/ui';
import { FaceStack } from '@/components/ui/FaceStack';
import { haptics } from '@/lib/haptics';
import { compactSignedMoney, currencyMark } from '@/lib/money';
import { isSplitWaitingForInvite, useAddExpenseStore } from '@/store/addExpenseStore';
import { colors, layout, radii, spacing, typography } from '@/theme/tokens';

import { parseAmountInput, sanitizeAmountInput, toggleAmountSign } from './amountInput';
import { getSplitStatus } from './splitStatus';

/**
 * The amount, big and centered like Apple Cash: the currency as a button above it, a refund toggle
 * below (the decimal pad has no minus key) and the amount's error or refund hint.
 */
export const AmountField = forwardRef<
  TextInputInstance,
  {
    isAmountTooLarge: boolean;
    autoFocus: boolean;
    onPressCurrency: () => void;
  }
>(({ isAmountTooLarge, autoFocus, onPressCurrency }, ref) => {
  const { t } = useTranslation();
  const amountStr = useAddExpenseStore((s) => s.amountStr);
  const currency = useAddExpenseStore((s) => s.currency);
  const { setAmount, setAmountStr, addOrUpdateParticipant, setSplitScreenOpen } =
    useAddExpenseStore((s) => s.actions);
  const participants = useAddExpenseStore((s) => s.participants);
  const split = useAddExpenseStore((s) => s.splitType);
  const waiting = useAddExpenseStore(isSplitWaitingForInvite);
  const amount = useAddExpenseStore((s) => s.amount);
  const status = getSplitStatus(split, participants, amount);
  const toggle = (id: number) => {
    const person = participants.find((p) => id === p.id);
    if (!person) return;
    haptics.selection();
    addOrUpdateParticipant({ ...person, splitShare: 0 === person.splitShare ? 1 : 0 });
  };
  const isRefund = amountStr.startsWith('-');
  const { width, fontScale } = useWindowDimensions();
  const mark = currencyMark(currency, true);
  const fontSize = Math.min(
    52,
    Math.max(
      20,
      (width - 2 * layout.sectionMargin) /
        ((amountStr.length + mark.length + 1) * 0.66 * fontScale),
    ),
  );
  const digitStyle = [styles.amount, { fontSize }];

  const onChangeAmount = (text: string) => {
    const cleaned = sanitizeAmountInput(text);
    setAmountStr(cleaned);
    setAmount(parseAmountInput(cleaned));
  };

  return (
    <View style={styles.container}>
      <View style={styles.top}>
        <Pressable
          hitSlop={7}
          onPress={onPressCurrency}
          accessibilityRole="button"
          accessibilityLabel={t('expense.select_currency')}
          accessibilityValue={{ text: currency }}
          style={({ pressed }) => [styles.currency, pressed ? styles.pressed : null]}
        >
          <Text variant="subheadline" weight="semibold">
            {currency}
          </Text>
          <Icon name={icons.popUp} size={11} weight="semibold" color={colors.secondaryLabel} />
        </Pressable>
        <Pressable
          hitSlop={8}
          style={styles.refund}
          onPress={() => {
            haptics.selection();
            onChangeAmount(toggleAmountSign(amountStr));
          }}
          accessibilityLabel={t('expense.toggle_refund')}
          accessibilityRole="switch"
          accessibilityState={{ checked: isRefund }}
        >
          <Icon
            name={icons.refund}
            size={18}
            color={isRefund ? colors.tint : colors.secondaryLabel}
          />
        </Pressable>
      </View>
      <View style={styles.digits}>
        <Text style={[digitStyle, styles.symbol]}>{mark}</Text>
        <View style={styles.inputBox}>
          {/* A single-line iOS TextInput scrolls internally instead of sizing to its value. */}
          <Text accessible={false} numberOfLines={1} style={[digitStyle, styles.measure]}>
            {amountStr || '0'}
          </Text>
          <TextInput
            ref={ref}
            value={amountStr}
            onChangeText={onChangeAmount}
            placeholder={t('expense.amount_hero_placeholder')}
            placeholderTextColor={colors.placeholder}
            selectionColor={colors.tint}
            cursorColor={colors.tint}
            keyboardType="decimal-pad"
            autoFocus={autoFocus}
            accessibilityLabel={t('expense.amount_placeholder')}
            accessibilityHint={currency}
            style={[digitStyle, styles.input, isAmountTooLarge ? styles.invalid : null]}
          />
        </View>
      </View>
      <View style={styles.controls}>
        <FaceStack
          people={participants}
          size={26}
          toggle={'EQUAL' === split && !waiting ? toggle : undefined}
        />
        <Pressable
          hitSlop={8}
          onPress={() => setSplitScreenOpen(true)}
          accessibilityRole="button"
          style={styles.caption}
        >
          <Text variant="subheadline" numberOfLines={2} color="secondaryLabel" tabular>
            {'EQUAL' === split && 'perPerson' === status.kind
              ? t('expense.each', {
                  amount: compactSignedMoney(toInteger(status.amount), currency),
                })
              : t(`expense.split_value.${split}`)}
          </Text>
        </Pressable>
      </View>
      {isAmountTooLarge ? (
        <Text variant="footnote" color="destructive" align="center" style={styles.hint}>
          {t('expense.amount_too_large', { max: toUIString(MAX_AMOUNT_CENTS) })}
        </Text>
      ) : isRefund ? (
        <Text variant="footnote" align="center" style={styles.hint}>
          {t('expense.refund_hint')}
        </Text>
      ) : null}
    </View>
  );
});
AmountField.displayName = 'AmountField';

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    gap: spacing[2],
    paddingHorizontal: layout.sectionMargin,
    paddingBottom: spacing[5],
  },
  controls: { flexDirection: 'row', gap: spacing[2], alignItems: 'center' },
  caption: { flexShrink: 1 },
  top: { alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  refund: { position: 'absolute', right: spacing[2], padding: spacing[1] },
  digits: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  symbol: { lineHeight: 64 },
  inputBox: { flexShrink: 1, minWidth: 34 },
  measure: { opacity: 0, paddingRight: 5, lineHeight: 64 },
  input: { position: 'absolute', inset: 0, padding: 0 },
  currency: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1],
    borderRadius: radii.full,
    backgroundColor: colors.fill,
  },
  pressed: {
    opacity: 0.6,
  },
  amount: {
    ...typography.largeTitle,
    lineHeight: undefined,
    fontSize: 52,
    fontWeight: '600',
    letterSpacing: -1.5,
    fontVariant: ['tabular-nums'],
    color: colors.label,
  },
  invalid: {
    color: colors.destructive,
  },
  hint: {
    paddingHorizontal: spacing[4],
  },
});
