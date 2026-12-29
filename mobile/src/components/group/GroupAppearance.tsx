import { useMutation } from '@tanstack/react-query';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useLatestTask } from '~/hooks/useLatestTask';
import { groupArt, nextLandscape, type PaperGroup, scenes } from '~/utils/paperArt';
import { GROUP_PHOTO_SIZE, uploadPhoto } from '~/utils/photos';
import { Avatar, Button, Icon, Input, Sheet, SheetHeader, icons, toast } from '@/components/ui';
import { translatePhotoError } from '@/i18n/shared';
import { api } from '@/lib/api';
import { type ChosenPhoto, choosePhoto } from '@/lib/photos';
import { colors, radii, spacing } from '@/theme/tokens';
import { PaperCover } from './PaperCover';

export const GroupAppearance = ({ group }: { group: PaperGroup }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const utils = api.useUtils();
  const [editing, setEditing] = useState<'picture' | 'name'>();
  /** A picture chosen here. Until then, the group's own. */
  const [chosen, setChosen] = useState<string>();
  const selected = chosen ?? groupArt(group);
  /** The photo shown instead of the picture: the group's own, or one just chosen. */
  const [photo, setPhoto] = useState<{ uri: string; blob?: ChosenPhoto['blob'] }>();
  const resizing = useLatestTask();
  const [name, setName] = useState(group.name);
  const close = () => {
    resizing.cancel();
    setEditing(undefined);
  };
  const options = {
    onSuccess: () => {
      close();
      void utils.group.getGroupDetails.invalidate({ groupId: group.id });
      void utils.group.getAllGroups.invalidate();
      void utils.group.getAllGroupsWithBalances.invalidate();
    },
    onError: (error: unknown) => toast.error(translatePhotoError(t, error)),
  };
  const setPicture = api.group.setPicture.useMutation();
  const getImageUploadUrl = api.group.getImageUploadUrl.useMutation();
  const setImage = api.group.setImage.useMutation();
  const picture = useMutation({
    mutationFn: async () => {
      const groupId = group.id;
      if (photo?.blob) {
        const key = await uploadPhoto(photo.blob, (file) =>
          getImageUploadUrl.mutateAsync({ groupId, ...file }),
        );
        await setImage.mutateAsync({ groupId, key });
      } else if (!photo && !chosen && group.image) {
        await setImage.mutateAsync({ groupId, key: null });
      } else if (!photo) {
        await setPicture.mutateAsync({ groupId, artKey: selected });
      }
    },
    ...options,
  });
  const rename = api.group.rename.useMutation(options);
  const pending = picture.isLoading || rename.isLoading;
  const choose = () =>
    void resizing.run(
      choosePhoto(GROUP_PHOTO_SIZE),
      (chosenPhoto) => chosenPhoto && setPhoto(chosenPhoto),
      options.onError,
    );
  const removePhoto = () => {
    resizing.cancel();
    setPhoto(undefined);
  };
  const choosePicture = (key: string) => {
    removePhoto();
    setChosen(key);
  };
  return (
    <>
      <View style={styles.actions}>
        <Button
          variant="tinted"
          size="small"
          title={t('groups.change_picture')}
          disabled={pending}
          onPress={() => {
            setChosen(undefined);
            setPhoto(group.image ? { uri: group.image } : undefined);
            setEditing('picture');
          }}
        />
        <Button
          variant="plain"
          size="small"
          title={t('groups.rename')}
          disabled={pending}
          onPress={() => {
            setName(group.name);
            setEditing('name');
          }}
        />
      </View>
      <Sheet visible={'name' === editing} onClose={close}>
        <SheetHeader
          title={t('groups.rename')}
          confirm={{
            label: t('groups.save'),
            disabled: pending || !name.trim() || name.trim() === group.name,
            onPress: () => rename.mutate({ groupId: group.id, name }),
          }}
        />
        <Input
          value={name}
          onChangeText={setName}
          autoFocus
          maxLength={500}
          accessibilityLabel={t('groups.name_placeholder')}
        />
      </Sheet>
      <Sheet visible={'picture' === editing} onClose={close} size="large">
        <SheetHeader
          title={t('groups.change_picture')}
          confirm={{
            label: t('groups.save'),
            disabled: pending || resizing.pending,
            onPress: () => picture.mutate(),
          }}
        />
        <ScrollView
          style={styles.list}
          contentContainerStyle={{ paddingBottom: insets.bottom + spacing[4] }}
        >
          <View style={styles.preview}>
            <PaperCover artKey={selected} photo={photo?.uri} />
          </View>
          <View style={styles.actions}>
            <Button
              title={t('photos.choose')}
              variant="plain"
              disabled={pending || resizing.pending}
              onPress={choose}
            />
            {photo ? (
              <Button
                title={t('photos.remove')}
                variant="plain"
                disabled={pending}
                onPress={removePhoto}
              />
            ) : (
              <Button
                title={t('groups.surprise')}
                variant="plain"
                disabled={pending}
                onPress={() => choosePicture(nextLandscape(group.id, selected))}
              />
            )}
          </View>
          <View style={styles.grid}>
            {scenes.map(({ key, title }) => (
              <Pressable
                key={key}
                accessibilityRole="button"
                accessibilityLabel={title}
                accessibilityState={{ selected: !photo && selected === key }}
                disabled={pending}
                onPress={() => choosePicture(key)}
                style={styles.cell}
              >
                <View style={[styles.frame, !photo && selected === key && styles.selected]}>
                  <Avatar group id={group.id} name={title} artKey={key} size={60} />
                  {!photo && selected === key ? (
                    <View style={styles.check}>
                      <Icon name={icons.check} color={colors.onTint} size={14} weight="bold" />
                    </View>
                  ) : null}
                </View>
              </Pressable>
            ))}
          </View>
        </ScrollView>
      </Sheet>
    </>
  );
};

// Match the group cover's framing and the web cover's max-h-96.
const PREVIEW_RATIO = 402 / 260;
const PREVIEW_MAX_HEIGHT = 384;

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: spacing[2] },
  list: { flex: 1 },
  preview: {
    alignSelf: 'center',
    width: '100%',
    aspectRatio: PREVIEW_RATIO,
    maxWidth: PREVIEW_MAX_HEIGHT * PREVIEW_RATIO,
    maxHeight: PREVIEW_MAX_HEIGHT,
    borderRadius: radii.section,
    overflow: 'hidden',
    backgroundColor: colors.cover,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' },
  cell: {
    width: '25%',
    minWidth: 68,
    maxWidth: 108,
    paddingVertical: spacing[1],
    alignItems: 'center',
  },
  frame: { padding: 2, borderWidth: 2, borderColor: 'transparent', borderRadius: radii.lg },
  selected: { borderColor: colors.tint },
  check: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    backgroundColor: colors.tintFill,
    padding: spacing[1],
    borderRadius: radii.full,
  },
});
