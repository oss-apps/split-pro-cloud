import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, ScrollView, StyleSheet, type TextInputInstance } from 'react-native';

import { Input, ModalHeader, Section, icons, toast } from '@/components/ui';
import { useToastAfterClose } from '@/components/ui/useToastAfterClose';
import { api } from '@/lib/api';
import { showMessage } from '@/lib/dialogs';
import { type DraftKey, keyForDraft } from '@/lib/draftKey';
import { goBackOr, useConfirmDiscard } from '@/lib/navigation';
import { runGuarded } from '@/lib/submitGuard';
import { useSubmitGuard } from '@/lib/useSubmitGuard';
import { colors, spacing } from '@/theme/tokens';

/** The server's `submitFeedback` limits. */
const MIN_LENGTH = 10;
const MAX_LENGTH = 5000;

/** Port of the web's src/components/Account/SubmitFeedback.tsx, as a modal form. */
const Feedback = () => {
  const { t } = useTranslation();
  const afterClose = useToastAfterClose();
  const submitFeedback = api.user.submitFeedback.useMutation();
  const [feedback, setFeedback] = useState('');
  // Resending the same text (a double tap, a retry after an error) reuses its key, so it's saved
  // once; edited text gets a new one
  const draftKey = useRef<DraftKey | null>(null);
  // Covers taps before the header re-renders with the spinner
  const submitGuard = useSubmitGuard();
  const inputRef = useRef<TextInputInstance>(null);
  const trimmed = feedback.trim();
  const tooLong = MAX_LENGTH < trimmed.length;
  const allowClose = useConfirmDiscard(0 < trimmed.length && !submitFeedback.isLoading);

  const send = async () => {
    if (MIN_LENGTH > trimmed.length || tooLong) {
      showMessage(
        t('common.cant_save'),
        tooLong ? t('account.feedback_too_long') : t('account.feedback_too_short'),
        t('common.ok'),
        () => inputRef.current?.focus(),
      );
      return false;
    }

    draftKey.current = keyForDraft(draftKey.current, trimmed, () => Crypto.randomUUID());
    try {
      await submitFeedback.mutateAsync({
        feedback: trimmed,
        clientKey: draftKey.current.key,
        source: 'ios' === Platform.OS ? 'ios' : 'android',
        appVersion: Constants.expoConfig?.version,
      });
    } catch (error) {
      console.warn(error);
      toast.error(t('account.feedback_failed'));
      return false;
    }

    const message = t('account.feedback_sent');
    afterClose(() => toast.success(message));
    allowClose();
    goBackOr('/account');
    return true;
  };

  // Any failure, including preparing the request, makes Submit work again.
  const submit = () =>
    void runGuarded(submitGuard, send, (error) => {
      console.warn(error);
      toast.error(t('account.feedback_failed'));
    });

  return (
    // The scroll view comes first, so it scrolls under the header.
    <>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
      >
        <Section
          footer={tooLong ? t('account.feedback_too_long') : t('account.feedback_too_short')}
        >
          <Input
            ref={inputRef}
            inline
            placeholder={t('account.feedback_placeholder')}
            value={feedback}
            onChangeText={setFeedback}
            multiline
            autoFocus
            textAlignVertical="top"
            style={styles.input}
            accessibilityLabel={t('account.feedback')}
          />
        </Section>
      </ScrollView>
      <ModalHeader
        title={t('account.feedback')}
        onCancel={() => goBackOr('/account')}
        confirm={{
          label: t('account.feedback_submit'),
          icon: icons.sendFill,
          loading: submitFeedback.isLoading,
          onPress: submit,
        }}
      />
    </>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.groupedBackground,
  },
  content: {
    paddingTop: spacing[4],
  },
  input: {
    minHeight: 180,
    paddingTop: spacing[3],
    paddingBottom: spacing[3],
  },
});

export default Feedback;
