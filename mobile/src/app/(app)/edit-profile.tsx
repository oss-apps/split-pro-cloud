import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, type TextInputInstance, View } from 'react-native';

import { useCurrentUser } from '@/components/expense';
import { Avatar, Input, ModalHeader, Section, Text, icons, toast } from '@/components/ui';
import { useToastAfterClose } from '@/components/ui/useToastAfterClose';
import { api } from '@/lib/api';
import { showMessage } from '@/lib/dialogs';
import { goBackOr, useConfirmDiscard } from '@/lib/navigation';
import { runGuarded } from '@/lib/submitGuard';
import { useSubmitGuard } from '@/lib/useSubmitGuard';
import { colors, spacing } from '@/theme/tokens';

/** Port of the web's src/components/Account/UpdateDetails.tsx, as a modal form like Contacts' edit. */
const EditProfile = () => {
  const { t } = useTranslation();
  const afterClose = useToastAfterClose();
  const user = useCurrentUser();
  const utils = api.useUtils();
  const updateDetails = api.user.updateUserDetail.useMutation();
  const savedName = user?.name ?? '';
  const [name, setName] = useState(savedName);
  const nameRef = useRef<TextInputInstance>(null);
  const submitGuard = useSubmitGuard();
  const trimmed = name.trim();
  const isDirty = trimmed !== savedName.trim();
  const allowClose = useConfirmDiscard(isDirty && !updateDetails.isLoading);

  const submit = async () => {
    if (!trimmed) {
      showMessage(t('common.cant_save'), t('account.name_missing'), t('common.ok'), () =>
        nameRef.current?.focus(),
      );
      return false;
    }

    // Nothing changed: Save just closes, like Done.
    if (!isDirty) {
      goBackOr('/account');
      return true;
    }

    try {
      await updateDetails.mutateAsync({ name: trimmed });
    } catch (error) {
      console.warn(error);
      toast.error(t('account.details_failed'));
      return false;
    }

    // Saved: a failed refresh shouldn't keep the screen open.
    await utils.user.me.invalidate().catch(console.warn);
    const message = t('account.details_updated');
    afterClose(() => toast.success(message));
    allowClose();
    goBackOr('/account');
    return true;
  };

  // Guarded so a second tap before the next render is ignored. Any failure makes Save work again.
  const save = () =>
    void runGuarded(submitGuard, submit, (error) => {
      console.warn(error);
      toast.error(t('common.something_went_wrong'));
    });

  return (
    // The scroll view comes first, so it scrolls under the header.
    <>
      <ScrollView
        style={styles.screen}
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
      >
        <View style={styles.profile}>
          <Avatar
            id={user?.id ?? 0}
            name={user?.name}
            email={user?.email}
            image={user?.image}
            size={56}
          />
          {user?.email ? (
            <Text
              variant="subheadline"
              color="secondaryLabel"
              style={styles.email}
              numberOfLines={2}
            >
              {user.email}
            </Text>
          ) : null}
        </View>
        <Section header={t('account.name_label')}>
          <Input
            ref={nameRef}
            inline
            placeholder={t('account.name_placeholder')}
            value={name}
            onChangeText={setName}
            autoFocus
            autoCapitalize="words"
            autoComplete="name"
            textContentType="name"
            returnKeyType="done"
            maxLength={100}
            onSubmitEditing={save}
            accessibilityLabel={t('account.name_label')}
          />
        </Section>
      </ScrollView>
      <ModalHeader
        title={t('account.edit_details')}
        onCancel={() => goBackOr('/account')}
        confirm={{
          label: t('account.save'),
          icon: icons.check,
          loading: updateDetails.isLoading,
          onPress: save,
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
  profile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
  },
  email: { flex: 1 },
});

export default EditProfile;
