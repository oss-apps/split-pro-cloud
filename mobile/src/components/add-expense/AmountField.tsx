import React, { forwardRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text as NativeText,
  TextInput,
  type TextInputInstance,
  useWindowDimensions,
  View,
} from 'react-native';

import { groupAmountText, isUnreadableAmount, ungroupAmountText } from '~/utils/amountInput';
import { MAX_AMOUNT_CENTS, toInteger, toUIString } from '~/utils/numbers';

import { Icon, Text, icons } from '@/components/ui';
import { FaceStack } from '@/components/ui/FaceStack';
import { haptics } from '@/lib/haptics';
import { compactSignedMoney, currencyMark } from '@/lib/money';
import { PHONE_COLUMN } from '@/lib/twoPaneRule';
import { isSplitWaitingForInvite, useAddExpenseStore } from '@/store/addExpenseStore';
import { colors, layout, radii, spacing } from '@/theme/tokens';

import {
  applyAmountKey,
  parseAmountInput,
  sanitizeAmountInput,
  toggleAmountSign,
} from './amountInput';
import { AmountKeypad } from './AmountKeypad';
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
    /**
     * iPad: the amount in a card with our own number pad under it, instead of iPadOS's small
     * floating one. A hardware keyboard still types into the amount.
     */
    keypad?: boolean;
  }
>(({ isAmountTooLarge, autoFocus, onPressCurrency, keypad }, ref) => {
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
  const [focused, setFocused] = useState(false);
  // Keep grouping out of the editable value so the caret never jumps across a separator.
  const displayed = focused ? amountStr : groupAmountText(amountStr, { currency });
  const mark = currencyMark(currency, 'USD' === currency);
  const placeholder = t('expense.amount_hero_placeholder');
  const fontSize = Math.min(
    52,
    Math.max(
      20,
      (keypad ? PHONE_COLUMN : width - 2 * layout.sectionMargin) /
        ((displayed.length + mark.length + 1) * 0.66 * fontScale),
    ),
  );
  const digitStyle = [styles.amount, { fontSize }];

  const onChangeAmount = (text: string) => {
    const cleaned = sanitizeAmountInput(text, { currency });
    setAmountStr(cleaned);
    setAmount(parseAmountInput(cleaned, { currency }));
  };

  const amountBlock = (
    <>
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
        <NativeText numberOfLines={1} style={digitStyle}>
          {mark}
        </NativeText>
        <View style={styles.inputBox}>
          {/* Measure the line and paint the empty zero with exactly the prefix's font metrics. */}
          <NativeText
            accessible={false}
            numberOfLines={1}
            style={[digitStyle, styles.measure, amountStr ? styles.hidden : styles.placeholder]}
          >
            {displayed || placeholder}
          </NativeText>
          {/* Keep the native line box centered. Shortening Android's EditText itself shifts
              the baseline up. Only trim the caret's extra leading while editing digits. */}
          <View style={[styles.editor, focused && styles.focused]}>
            <TextInput
              ref={ref}
              value={displayed}
              onFocus={() => setFocused(true)}
              onBlur={() => {
                setFocused(false);
                setAmountStr(ungroupAmountText(amountStr, { currency }));
              }}
              onChangeText={onChangeAmount}
              selectionColor={colors.tint}
              cursorColor={colors.tint}
              keyboardType="decimal-pad"
              showSoftInputOnFocus={keypad ? false : undefined}
              autoFocus={autoFocus}
              accessibilityLabel={t('expense.amount_placeholder')}
              accessibilityHint={currency}
              style={[
                digitStyle,
                styles.input,
                focused && 'android' === Platform.OS && styles.androidEditor,
                isAmountTooLarge || isUnreadableAmount(amountStr, { currency })
                  ? styles.invalid
                  : null,
              ]}
            />
          </View>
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
    </>
  );

  if (!keypad) {
    return <View style={styles.container}>{amountBlock}</View>;
  }

  return (
    <View style={styles.keypadColumn}>
      <View style={styles.card}>{amountBlock}</View>
      <AmountKeypad
        // The latest amount, not this render's: taps can come faster than renders.
        onKey={(key) =>
          onChangeAmount(applyAmountKey(useAddExpenseStore.getState().amountStr, key, { currency }))
        }
      />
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
  keypadColumn: {
    gap: spacing[3],
    marginHorizontal: layout.sectionMargin,
    marginBottom: spacing[5],
  },
  card: {
    alignItems: 'center',
    gap: spacing[2],
    padding: spacing[4],
    borderRadius: radii.section,
    borderCurve: 'continuous',
    backgroundColor: colors.secondaryGroupedBackground,
  },
  controls: { flexDirection: 'row', gap: spacing[2], alignItems: 'center' },
  caption: { flexShrink: 1 },
  top: { alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  refund: { position: 'absolute', right: spacing[2], padding: spacing[1] },
  digits: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  inputBox: { flexShrink: 1, justifyContent: 'center' },
  measure: { paddingRight: 6 },
  hidden: { opacity: 0 },
  placeholder: { color: colors.placeholder },
  editor: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: '100%',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  focused: { height: 'ios' === Platform.OS ? '72%' : '80%' },
  // 125% of the focused viewport restores the original measured line height.
  androidEditor: { height: '125%' },
  input: { padding: 0, textAlignVertical: 'center' },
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
    includeFontPadding: false,
    fontWeight: '600',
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
