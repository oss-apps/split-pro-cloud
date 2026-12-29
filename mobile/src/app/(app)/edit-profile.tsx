import { useNavigation } from 'expo-router';
import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, type TextInputInstance, View } from 'react-native';

import { useLatestTask } from '~/hooks/useLatestTask';
import { PROFILE_PHOTO_SIZE, uploadPhoto } from '~/utils/photos';
import { useCurrentUser } from '@/components/expense';
import { Avatar, Button, Input, ModalHeader, Section, Text, icons, toast } from '@/components/ui';
import { useToastAfterClose } from '@/components/ui/useToastAfterClose';
import { translatePhotoError } from '@/i18n/shared';
import { api } from '@/lib/api';
import { showMessage } from '@/lib/dialogs';
import { goBackOr, useConfirmDiscard } from '@/lib/navigation';
import { type ChosenPhoto, choosePhoto } from '@/lib/photos';
import { runGuarded } from '@/lib/submitGuard';
import { withTimeLimit } from '@/lib/timeLimit';
import { useSubmitGuard } from '@/lib/useSubmitGuard';
import { colors, spacing } from '@/theme/tokens';

/** Port of the web's src/components/Account/UpdateDetails.tsx, as a modal form like Contacts' edit. */
const EditProfile = () => {
  const { t } = useTranslation();
  const afterClose = useToastAfterClose();
  const user = useCurrentUser();
  const navigation = useNavigation();
  const utils = api.useUtils();
  // The user saved at sign-in doesn't say whether the picture is their own photo
  const { data: me } = api.user.me.useQuery();
  const updateDetails = api.user.updateUserDetail.useMutation();
  const getImageUploadUrl = api.user.getImageUploadUrl.useMutation();
  const setImage = api.user.setImage.useMutation();
  /** A photo just chosen, `null` to remove the current one, `undefined` to keep it. */
  const [photo, setPhoto] = useState<ChosenPhoto | null>();
  /**
   * Whether the server may have saved a new photo without us hearing back. Removing the photo then
   * has to be sent, even if `me` doesn't have one.
   */
  const sentPhoto = useRef(false);
  const resizing = useLatestTask();
  const savedName = user?.name ?? '';
  const [name, setName] = useState(savedName);
  const nameRef = useRef<TextInputInstance>(null);
  const submitGuard = useSubmitGuard();
  const trimmed = name.trim();
  const isRenamed = trimmed !== savedName.trim();
  const isDirty = isRenamed || undefined !== photo;
  /** From Save until it fails or the screen closes: the upload itself isn't a mutation. */
  const [saving, setSaving] = useState(false);
  const busy = saving || resizing.pending;
  const allowClose = useConfirmDiscard(isDirty, { isSaving: saving });
  const showPhotoError = (error: unknown) => toast.error(translatePhotoError(t, error));
  const choose = () =>
    void resizing.run(
      choosePhoto(PROFILE_PHOTO_SIZE),
      (chosen) => chosen && setPhoto(chosen),
      showPhotoError,
    );

  const submit = async () => {
    // The keyboard's Done gets here even while Save is off
    if (resizing.pending) return false;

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

    setSaving(true);
    if (undefined !== photo) {
      try {
        const key =
          photo &&
          (await withTimeLimit(
            uploadPhoto(photo.blob, (file) => getImageUploadUrl.mutateAsync(file)),
          ));
        sentPhoto.current ||= !!key;
        await withTimeLimit(setImage.mutateAsync({ key }));
        setPhoto(undefined);
        // Shown next to people's names all over the app. Now, in case the name can't be saved.
        void utils.invalidate();
      } catch (error) {
        showPhotoError(error);
        // It may have been saved all the same
        void utils.user.me.invalidate();
        return false;
      }
    }

    try {
      if (isRenamed) await withTimeLimit(updateDetails.mutateAsync({ name: trimmed }));
    } catch (error) {
      console.warn(error);
      toast.error(t('account.details_failed'));
      void utils.user.me.invalidate();
      return false;
    }

    // Saved: a failed refresh shouldn't keep the screen open.
    await utils.user.me.invalidate().catch(console.warn);
    const message = t('account.details_updated');
    // A notification opened another screen meanwhile: going back would close that one instead.
    if (!navigation.isFocused()) {
      toast.success(message);
      return false;
    }

    afterClose(() => toast.success(message));
    allowClose();
    goBackOr('/account');
    return true;
  };

  // Guarded so a second tap before the next render is ignored. Save works again after any failure,
  // or if the screen stays open.
  const save = () => {
    // The keyboard's Done during a save: it mustn't end that save's `saving`
    if (submitGuard.busy) return;

    void runGuarded(submitGuard, submit, (error) => {
      console.warn(error);
      toast.error(t('common.something_went_wrong'));
    }).then((completed) => {
      if (!completed) setSaving(false);
    });
  };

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
            image={photo ? photo.uri : null === photo ? me?.providerImage : user?.image}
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
        <View style={styles.actions}>
          <Button
            title={t('photos.choose')}
            variant="tinted"
            size="small"
            disabled={busy}
            onPress={choose}
          />
          {photo || (undefined === photo && me?.hasPhoto) ? (
            <Button
              title={t('photos.remove')}
              variant="plain"
              size="small"
              disabled={busy}
              onPress={() => setPhoto(me?.hasPhoto || sentPhoto.current ? null : undefined)}
            />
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
        cancelDisabled={saving}
        confirm={{
          label: t('account.save'),
          icon: icons.check,
          loading: busy,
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
  actions: {
    flexDirection: 'row',
    gap: spacing[2],
    paddingHorizontal: spacing[4],
    paddingBottom: spacing[5],
  },
});

export default EditProfile;
