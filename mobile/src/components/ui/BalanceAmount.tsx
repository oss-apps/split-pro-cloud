import React from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { compactMoney } from '@/lib/money';
import { balanceColor } from '@/theme/tokens';
import { Text } from './Text';

/** One currency in a friend or group balance card. */
export const BalanceAmount = ({ currency, amount }: { currency: string; amount: number }) => {
  const { t } = useTranslation();
  return (
    <View>
      <Text variant="subheadline" color="secondaryLabel">
        {0 === amount
          ? t('groups.net_balance')
          : 0 < amount
            ? t('balances.you_are_owed')
            : t('balances.you_owe')}
      </Text>
      <Text
        variant="title1"
        color={balanceColor(amount)}
        weight="semibold"
        numberOfLines={1}
        adjustsFontSizeToFit
        tabular
      >
        {compactMoney(amount, currency)}
      </Text>
    </View>
  );
};
