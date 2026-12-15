import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { groupArt, nextLandscape, PAPER_ASPECT, type PaperGroup, scenes } from '~/utils/paperArt';
import { Avatar, Button, Icon, Input, Sheet, SheetHeader, icons, toast } from '@/components/ui';
import { api } from '@/lib/api';
import { colors, radii, spacing } from '@/theme/tokens';
import { PaperCover } from './PaperCover';

export const GroupAppearance = ({ group }: { group: PaperGroup }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const utils = api.useUtils();
  const [editing, setEditing] = useState<'picture' | 'name'>();
  const [selected, setSelected] = useState(() => groupArt(group));
  const [name, setName] = useState(group.name);
  const close = () => setEditing(undefined);
  const options = {
    onSuccess: () => {
      close();
      void utils.group.getGroupDetails.invalidate({ groupId: group.id });
      void utils.group.getAllGroups.invalidate();
      void utils.group.getAllGroupsWithBalances.invalidate();
    },
    onError: (error: { message: string }) => toast.error(error.message),
  };
  const picture = api.group.setPicture.useMutation(options);
  const rename = api.group.rename.useMutation(options);
  const pending = picture.isLoading || rename.isLoading;
  return (
    <>
      <View style={styles.actions}>
        <Button
          variant="tinted"
          size="small"
          title={t('groups.change_picture')}
          disabled={pending}
          onPress={() => {
            setSelected(groupArt(group));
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
            disabled: pending,
            onPress: () => picture.mutate({ groupId: group.id, artKey: selected }),
          }}
        />
        <ScrollView
          style={styles.list}
          contentContainerStyle={{ paddingBottom: insets.bottom + spacing[4] }}
        >
          <View style={styles.preview}>
            <PaperCover artKey={selected} />
          </View>
          <Button
            title={t('groups.surprise')}
            variant="plain"
            onPress={() => setSelected((key) => nextLandscape(group.id, key))}
          />
          <View style={styles.grid}>
            {scenes.map(({ key, title }) => (
              <Pressable
                key={key}
                accessibilityRole="button"
                accessibilityLabel={title}
                accessibilityState={{ selected: selected === key }}
                onPress={() => setSelected(key)}
                style={styles.cell}
              >
                <View style={[styles.frame, selected === key && styles.selected]}>
                  <Avatar group id={group.id} name={title} artKey={key} size={60} />
                  {selected === key ? (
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

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: spacing[2] },
  list: { flex: 1 },
  preview: {
    width: '100%',
    maxWidth: 402,
    alignSelf: 'center',
    aspectRatio: PAPER_ASPECT,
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
