import { type Href, router, useFocusEffect } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import React, { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, StyleSheet, View } from 'react-native';

import { type ChangelogItem, entriesToAnnounce, markAnnounced } from '~/lib/whatsNew';

import { useCurrentUser } from '@/components/expense/useCurrentUser';
import { Button, Sheet, Text } from '@/components/ui';
import {
  API_SETTINGS_URL,
  PLATFORM,
  appTryPath,
  saveWhatsNew,
  useChangelog,
  useWhatsNewState,
} from '@/lib/whatsNew';
import { colors, spacing } from '@/theme/tokens';

import { EntryImage } from './EntryImage';

/** Lets the home screen settle before the sheet comes up. */
const SHOW_DELAY_MS = 1200;
const IMAGE_HEIGHT = 300;
const IMAGE_RADIUS = 34;

export const WhatsNewSheet = () => {
  const { t } = useTranslation();
  const createdAt = useCurrentUser()?.createdAt;
  const { data: entries } = useChangelog();
  const state = useWhatsNewState();
  const [cards, setCards] = useState<ChangelogItem[]>([]);
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  const [width, setWidth] = useState(0);
  const list = useRef<FlatList<ChangelogItem>>(null);
  const pendingPath = useRef<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      if (cards.length || !entries || !state) {
        return;
      }
      const fresh = entriesToAnnounce(entries, state, PLATFORM, createdAt);
      if (!fresh.length) {
        return;
      }
      const timer = setTimeout(() => {
        setCards(fresh);
        setOpen(true);
        saveWhatsNew(markAnnounced(state, fresh));
      }, SHOW_DELAY_MS);
      return () => clearTimeout(timer);
    }, [cards.length, createdAt, entries, state]),
  );

  const close = (path: string | null = null) => {
    pendingPath.current = path;
    setOpen(false);
  };

  const card = cards[page];
  const tryPath = card ? appTryPath(card) : null;
  const last = page >= cards.length - 1;

  const next = () => {
    if (tryPath) {
      close(tryPath);
      return;
    }
    if (last) {
      close();
      return;
    }
    list.current?.scrollToIndex({ index: page + 1 });
    setPage(page + 1);
  };

  return (
    <Sheet
      visible={open}
      onClose={() => close()}
      onDismiss={() => {
        // Open "Try it" once the sheet is gone; presenting a screen over a closing sheet fails.
        const path = pendingPath.current;
        pendingPath.current = null;
        if (path === API_SETTINGS_URL) {
          WebBrowser.openBrowserAsync(path).catch(console.warn);
        } else if (path) {
          router.push(path as Href);
        }
      }}
      padded={false}
    >
      <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
        {0 < width ? (
          <FlatList
            ref={list}
            data={cards}
            // Its content's height, so the sheet fits it
            style={styles.pages}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            keyExtractor={(item) => item.slug}
            getItemLayout={(_, index) => ({ length: width, offset: width * index, index })}
            onMomentumScrollEnd={(event) =>
              setPage(Math.round(event.nativeEvent.contentOffset.x / width))
            }
            renderItem={({ item }) => (
              <View style={[styles.card, { width }]}>
                <EntryImage entry={item} height={IMAGE_HEIGHT} radius={IMAGE_RADIUS} />
                <View style={styles.copy}>
                  <Text variant="subheadline" weight="semibold" color="tint" align="center">
                    {t('whats_new.eyebrow')}
                  </Text>
                  <Text variant="title1" align="center" accessibilityRole="header">
                    {item.title}
                  </Text>
                  {item.summary ? (
                    <Text variant="body" color="secondaryLabel" align="center">
                      {item.summary}
                    </Text>
                  ) : null}
                </View>
              </View>
            )}
          />
        ) : null}
      </View>
      {1 < cards.length ? (
        <View
          style={styles.dots}
          accessible
          accessibilityLabel={t('whats_new.page', { page: page + 1, total: cards.length })}
        >
          {cards.map((item, index) => (
            <View key={item.slug} style={[styles.dot, index === page ? styles.dotOn : null]} />
          ))}
        </View>
      ) : null}
      <View style={styles.actions}>
        <Button
          variant="filled"
          size="large"
          fullWidth
          title={tryPath ? t('whats_new.try_it') : last ? t('common.ok') : t('common.continue')}
          onPress={next}
        />
        <Button
          variant="plain"
          size="large"
          fullWidth
          title={t('whats_new.not_now')}
          onPress={() => close()}
        />
      </View>
    </Sheet>
  );
};

const styles = StyleSheet.create({
  pages: {
    flexGrow: 0,
  },
  card: {
    paddingHorizontal: spacing[3],
  },
  copy: {
    gap: spacing[2],
    paddingTop: spacing[5],
    paddingHorizontal: spacing[3],
  },
  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: spacing[2],
    marginTop: spacing[5],
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: colors.tertiaryLabel,
  },
  dotOn: {
    backgroundColor: colors.label,
  },
  actions: {
    gap: spacing[1],
    marginTop: spacing[5],
    paddingHorizontal: spacing[5],
  },
});
