import Constants from 'expo-constants';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import React, { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, Platform, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { MonthlySummarySection } from '@/components/account/MonthlySummarySection';
import { NotificationsSection } from '@/components/account/NotificationsSection';
import { XLogo } from '@/components/account/XLogo';
import { WhatsNewRow } from '@/components/account/WhatsNewRow';
import { shareDataExport } from '@/components/account/downloadData';
import { usePaneInsets } from '@/components/twoPane/paneInsets';
import { useTrackTab } from '@/components/twoPane/TwoPane';
import {
  Avatar,
  CurrencySheet,
  ListRow,
  Section,
  SettingsIcon,
  Skeleton,
  Spinner,
  Text,
  icons,
  toast,
} from '@/components/ui';
import { LANGUAGES, useLanguageSetting } from '@/i18n';
import { api } from '@/lib/api';
import { API_URL } from '@/lib/config';
import { confirmAction } from '@/lib/dialogs';
import { useLayoutMode } from '@/lib/twoPane';
import { useAddExpenseStore } from '@/store/addExpenseStore';
import { useAuthStore } from '@/store/authStore';
import { useRecentCurrencies } from '@/store/recentCurrencies';
import { isSameSession } from '@/store/userState';
import { colors, layout, spacing } from '@/theme/tokens';

const GITHUB_URL = 'https://github.com/oss-apps/split-pro';
const X_URL = 'https://x.com/koushik';
const REVIEW_URLS = Platform.select({
  ios: {
    store: 'itms-apps://apps.apple.com/app/id6829118222?action=write-review',
    fallback: 'https://apps.apple.com/app/id6829118222?action=write-review',
  },
  android: {
    store: 'market://details?id=app.splitpro',
    fallback: 'https://play.google.com/store/apps/details?id=app.splitpro',
  },
});
const PROFILE_AVATAR_SIZE = 56;

const openInApp = (url: string) => {
  WebBrowser.openBrowserAsync(url).catch(console.warn);
};

/** External sites open in their own app (X, GitHub) when it's installed. */
const openExternal = (url: string) => {
  Linking.openURL(url).catch(console.warn);
};

/** Port of the web's src/pages/account.tsx, laid out like the Settings app. */
const Account = () => {
  const { t, i18n } = useTranslation();
  useTrackTab('account');
  // Two panes or iPad's column: Account is one readable column with its own title.
  const ownTitle = 'phone' !== useLayoutMode();
  const paneInsets = usePaneInsets();
  const languageSetting = useLanguageSetting((state) => state.setting);
  const signOut = useAuthStore((state) => state.signOut);
  const sessionUser = useAuthStore((state) => state.user);
  const meQuery = api.user.me.useQuery();
  const downloadData = api.user.downloadData.useMutation();
  const utils = api.useUtils();
  const updateProfile = api.user.updateUserDetail.useMutation();
  const setPreferredCurrency = useAddExpenseStore((s) => s.actions.setPreferredCurrency);
  const recentCurrencies = useRecentCurrencies((s) => s.recent);
  const rememberCurrency = useRecentCurrencies((s) => s.remember);
  const [currencyOpen, setCurrencyOpen] = useState(false);
  const savingCurrency = useRef(false);
  const [signingOut, setSigningOut] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const user = meQuery.data ?? sessionUser;
  const version = Constants.expoConfig?.version;

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    meQuery.refetch().finally(() => setRefreshing(false));
  }, [meQuery]);

  const confirmSignOut = () =>
    confirmAction({
      title: t('account.sign_out'),
      message: t('account.sign_out_confirm'),
      confirmLabel: t('account.sign_out'),
      cancelLabel: t('common.cancel'),
      destructive: true,
      onConfirm: () => {
        setSigningOut(true);
        signOut().catch(console.warn);
      },
    });

  const changeCurrency = async (currency: string) => {
    if (savingCurrency.current || currency === user?.currency) {
      return;
    }

    savingCurrency.current = true;
    const token = useAuthStore.getState().token;

    try {
      await updateProfile.mutateAsync({ currency });

      // Signed out or switched accounts while saving: don't touch the next session's state.
      if (!isSameSession(token, useAuthStore.getState().token)) {
        return;
      }

      setPreferredCurrency(currency);
      rememberCurrency(currency);
      await utils.user.me.invalidate();
    } catch (error) {
      console.warn(error);

      if (isSameSession(token, useAuthStore.getState().token)) {
        toast.error(t('account.currency_failed'));
      }
    } finally {
      savingCurrency.current = false;
    }
  };

  const exportData = async () => {
    try {
      const data = await downloadData.mutateAsync();

      if (!(await shareDataExport(data, t('account.download_data')))) {
        toast.error(t('account.download_unavailable'));
      }
    } catch (error) {
      console.warn(error);
      toast.error(t('account.download_failed'));
    }
  };

  const profile = user ? (
    <ListRow
      left={
        <Avatar
          id={user.id}
          name={user.name}
          email={user.email}
          image={user.image}
          size={PROFILE_AVATAR_SIZE}
        />
      }
      title={
        <Text variant="headline" numberOfLines={1}>
          {user.name ?? user.email}
        </Text>
      }
      subtitle={user.name && user.email ? user.email : undefined}
      accessory="chevron"
      accessibilityLabel={t('account.edit_details')}
      onPress={() => router.push('/edit-profile')}
    />
  ) : (
    <View style={styles.profileLoading}>
      <Skeleton
        width={PROFILE_AVATAR_SIZE}
        height={PROFILE_AVATAR_SIZE}
        radius={PROFILE_AVATAR_SIZE / 2}
      />
      <View style={styles.profileLoadingText}>
        <Skeleton width={160} height={20} />
        <Skeleton width={200} height={14} />
      </View>
    </View>
  );

  return (
    // The scroll view is the screen's first view, so the large title collapses with it.
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[
        styles.content,
        ownTitle ? [styles.column, { paddingTop: paneInsets.top }] : null,
      ]}
      contentInsetAdjustmentBehavior={ownTitle ? 'never' : 'automatic'}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
    >
      {ownTitle ? (
        <Text variant="largeTitle" accessibilityRole="header" style={styles.title}>
          {t('tabs.account')}
        </Text>
      ) : null}
      <Section>{profile}</Section>

      <WhatsNewRow />

      <NotificationsSection />

      <MonthlySummarySection />

      <Section
        header={t('account.preferences')}
        footer={user ? t('account.currency_hint') : undefined}
      >
        <ListRow
          left={<SettingsIcon name={icons.language} />}
          title={t('account.language')}
          detail={
            'system' === languageSetting
              ? t('account.language_system')
              : LANGUAGES.find((language) => language.code === i18n.language)?.name
          }
          accessory="chevron"
          onPress={() => router.push('/language')}
        />
        {user ? (
          <ListRow
            left={<SettingsIcon name={icons.currency} />}
            title={t('account.currency')}
            detail={user.currency}
            right={updateProfile.isLoading ? <Spinner /> : undefined}
            accessory={updateProfile.isLoading ? undefined : 'chevron'}
            disabled={updateProfile.isLoading}
            onPress={() => {
              if (!currencyOpen && !updateProfile.isLoading) {
                setCurrencyOpen(true);
              }
            }}
          />
        ) : null}
      </Section>

      <Section header={t('account.support')}>
        <ListRow
          left={<SettingsIcon name={icons.feedback} />}
          title={t('account.feedback')}
          accessory="chevron"
          onPress={() => router.push('/feedback')}
        />
        {REVIEW_URLS ? (
          <ListRow
            left={<SettingsIcon name={icons.star} />}
            title={t('account.rate_splitpro')}
            accessory="chevron"
            onPress={() =>
              Linking.openURL(REVIEW_URLS.store).catch(() => openExternal(REVIEW_URLS.fallback))
            }
          />
        ) : null}
        <ListRow
          left={<SettingsIcon name={icons.help} />}
          title={t('account.faq')}
          accessory="chevron"
          onPress={() => openInApp(`${API_URL}/faq`)}
        />
        <ListRow
          left={<SettingsIcon name={icons.privacy} />}
          title={t('account.privacy')}
          accessory="chevron"
          onPress={() => openInApp(`${API_URL}/privacy`)}
        />
        <ListRow
          left={<SettingsIcon name={icons.terms} />}
          title={t('account.terms')}
          accessory="chevron"
          onPress={() => openInApp(`${API_URL}/terms`)}
        />
      </Section>

      <Section header={t('account.data')}>
        <ListRow
          left={<SettingsIcon name={icons.download} />}
          title={t('account.download_data')}
          right={downloadData.isLoading ? <Spinner /> : undefined}
          accessory={downloadData.isLoading ? undefined : 'chevron'}
          disabled={downloadData.isLoading}
          onPress={() => void exportData()}
        />
        <ListRow
          left={<SettingsIcon name={icons.import} />}
          title={t('account.import_splitwise')}
          subtitle={t('account.on_website')}
          accessory="chevron"
          onPress={() => openInApp(`${API_URL}/import-splitwise`)}
        />
      </Section>

      <Section header={t('account.community')}>
        <ListRow
          left={<SettingsIcon name={icons.star} />}
          title={t('account.star_github')}
          accessory="chevron"
          onPress={() => openExternal(GITHUB_URL)}
        />
        <ListRow
          left={<SettingsIcon>{(tint) => <XLogo color={tint} size={15} />}</SettingsIcon>}
          title={t('account.follow_x')}
          accessory="chevron"
          onPress={() => openExternal(X_URL)}
        />
      </Section>

      {version ? (
        <Section header={t('account.about')}>
          <ListRow title={t('account.version_label')} detail={version} />
        </Section>
      ) : null}

      <Section>
        <ListRow
          title={
            <Text color="destructive" align="center">
              {t('account.sign_out')}
            </Text>
          }
          right={signingOut ? <Spinner /> : undefined}
          disabled={signingOut}
          onPress={confirmSignOut}
          accessibilityLabel={t('account.sign_out')}
        />
        <ListRow
          title={
            <Text color="destructive" align="center">
              {t('account.delete_account')}
            </Text>
          }
          disabled={signingOut}
          onPress={() => router.push('/delete-account')}
          accessibilityLabel={t('account.delete_account')}
        />
      </Section>

      <CurrencySheet
        visible={currencyOpen}
        value={user?.currency ?? ''}
        recent={recentCurrencies}
        onChange={(currency) => void changeCurrency(currency)}
        onClose={() => setCurrencyOpen(false)}
      />
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.groupedBackground,
  },
  content: {
    paddingTop: spacing[2],
    paddingBottom: spacing[8],
  },
  column: {
    width: '100%',
    maxWidth: 600,
    alignSelf: 'center',
  },
  title: {
    marginHorizontal: layout.sectionMargin,
    marginBottom: spacing[3],
  },
  profileLoading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    padding: spacing[4],
  },
  profileLoadingText: {
    flex: 1,
    gap: spacing[2],
  },
});

export default Account;
