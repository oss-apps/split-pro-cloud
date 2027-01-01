import { useIsFocused } from 'expo-router';
import React, { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, StyleSheet, View } from 'react-native';

import { openStoreReview, reviewPrompt } from '@/lib/storeReview';
import { colors, layout, spacing } from '@/theme/tokens';

import { useCurrentUser } from './expense/useCurrentUser';
import { usePane } from './twoPane/paneContext';
import { Button, Card, Text } from './ui';

/** Only the list on screen gets the card. In two panes, use the list on the left. */
export const ReviewCard = ({ spaced = false }) => {
  const { t } = useTranslation();
  const userId = useCurrentUser()?.id;
  const focused = useIsFocused();
  const pane = usePane();
  const offer = reviewPrompt.useOffer();
  const active = focused && !pane && userId === offer?.userId && !!userId;

  useEffect(() => {
    if (!active) return;
    void reviewPrompt.record(userId, 'shown');
    return reviewPrompt.dismiss;
  }, [active, userId]);

  if (!active || !offer?.visible) return null;
  return (
    <Card style={[styles.card, spaced && styles.spaced]}>
      <Text variant="subheadline" weight="semibold">
        {t('review.title')}
      </Text>
      <Text variant="footnote" style={styles.body}>
        {'ios' === Platform.OS ? t('review.ios') : t('review.android')}
      </Text>
      <View style={styles.actions}>
        <Button variant="plain" onPress={() => openStoreReview(userId)} style={styles.button}>
          <Text variant="subheadline" color="tint" weight="semibold">
            {t('account.rate_splitpro')}
          </Text>
        </Button>
        <Button variant="plain" onPress={reviewPrompt.dismiss} style={styles.button}>
          <Text variant="subheadline" color="secondaryLabel">
            {t('whats_new.not_now')}
          </Text>
        </Button>
      </View>
    </Card>
  );
};

const styles = StyleSheet.create({
  card: {
    marginHorizontal: layout.sectionMargin,
    paddingTop: spacing[3],
    paddingBottom: spacing[1],
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.separator,
  },
  spaced: { marginVertical: spacing[3] },
  body: { marginTop: spacing[1] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing[5] },
  button: { paddingHorizontal: 0, minWidth: 44 },
});
