import React from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet } from 'react-native';

import { ListRow, Section, toast } from '@/components/ui';
import {
  LANGUAGES,
  type LanguageSetting,
  getDeviceLanguage,
  setLanguageSetting,
  useLanguageSetting,
} from '@/i18n';
import { haptics } from '@/lib/haptics';
import { colors, spacing } from '@/theme/tokens';

const languageName = (code: string) => LANGUAGES.find((l) => l.code === code)?.name ?? code;

/** Picks the app's language, or follows the phone's. Saved on this device. */
const Language = () => {
  const { t } = useTranslation();
  const setting = useLanguageSetting((state) => state.setting);

  const choose = (next: LanguageSetting) => {
    if (next === setting) {
      return;
    }
    haptics.selection();
    setLanguageSetting(next).catch((error: unknown) => {
      console.warn(error);
      toast.error(t('account.language_failed'));
    });
  };

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
    >
      <Section>
        <ListRow
          title={t('account.language_system')}
          subtitle={languageName(getDeviceLanguage())}
          accessory={'system' === setting ? 'checkmark' : undefined}
          onPress={() => choose('system')}
        />
      </Section>
      <Section>
        {LANGUAGES.map((language) => (
          <ListRow
            key={language.code}
            title={language.name}
            accessory={language.code === setting ? 'checkmark' : undefined}
            onPress={() => choose(language.code)}
          />
        ))}
      </Section>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.groupedBackground,
  },
  content: {
    paddingTop: spacing[4],
    paddingBottom: spacing[8],
  },
});

export default Language;
