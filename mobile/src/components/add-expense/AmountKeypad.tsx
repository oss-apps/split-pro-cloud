import React from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';

import { decimalSeparator } from '~/utils/amountInput';

import { Icon, Text, icons } from '@/components/ui';
import { haptics } from '@/lib/haptics';
import { colors, radii, spacing } from '@/theme/tokens';

import { type AmountKey } from './amountInput';

type Key = { key: AmountKey; letters?: string };

const KEYS: Key[] = [
  { key: '1' },
  { key: '2', letters: 'ABC' },
  { key: '3', letters: 'DEF' },
  { key: '4', letters: 'GHI' },
  { key: '5', letters: 'JKL' },
  { key: '6', letters: 'MNO' },
  { key: '7', letters: 'PQRS' },
  { key: '8', letters: 'TUV' },
  { key: '9', letters: 'WXYZ' },
  { key: '.' },
  { key: '0' },
  { key: 'delete' },
];

/** Four rows of three: each key takes a third of its row, whatever the width. */
const ROWS = [0, 3, 6, 9].map((start) => KEYS.slice(start, start + 3));

/**
 * The amount's number pad on iPad, docked under the amount like the phone's: iPadOS only offers
 * a small floating pad for numbers. A hardware keyboard still types into the amount as well.
 */
export const AmountKeypad: React.FC<{ onKey: (key: AmountKey) => void }> = ({ onKey }) => {
  const { t } = useTranslation();

  return (
    <View style={styles.grid}>
      {ROWS.map((row) => (
        <View key={row.map(({ key }) => key).join('')} style={styles.row}>
          {row.map(({ key, letters }) => {
            const secondary = '.' === key || 'delete' === key;
            return (
              <Pressable
                key={key}
                onPress={() => {
                  haptics.selection();
                  onKey(key);
                }}
                accessibilityRole="keyboardkey"
                accessibilityLabel={
                  'delete' === key
                    ? t('expense.keypad_delete')
                    : '.' === key
                      ? t('expense.keypad_decimal')
                      : key
                }
                style={({ pressed }) => [
                  styles.key,
                  secondary ? styles.secondary : null,
                  pressed ? styles.pressed : null,
                ]}
              >
                {'delete' === key ? (
                  <Icon name={icons.backspace} size={22} color={colors.label} />
                ) : (
                  <>
                    <Text variant="title2" style={styles.digit}>
                      {'.' === key ? decimalSeparator() : key}
                    </Text>
                    {letters ? (
                      <Text variant="caption2" weight="semibold" style={styles.letters}>
                        {letters}
                      </Text>
                    ) : null}
                  </>
                )}
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
};

const styles = StyleSheet.create({
  grid: {
    gap: spacing[2],
  },
  row: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  key: {
    flex: 1,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.md,
    borderCurve: 'continuous',
    backgroundColor: colors.secondaryGroupedBackground,
  },
  secondary: {
    backgroundColor: colors.fill,
  },
  pressed: {
    backgroundColor: colors.highlight,
  },
  digit: {
    fontWeight: '400',
    lineHeight: 28,
  },
  letters: {
    letterSpacing: 1.5,
    fontSize: 9,
    lineHeight: 11,
  },
});
