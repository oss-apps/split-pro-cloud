import type { SearchBarCommands } from 'react-native-screens';
import { Stack, router } from 'expo-router';
import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SectionList, StyleSheet, View } from 'react-native';
import { z } from 'zod';

import { INVITE_LIMIT_MESSAGE } from '~/lib/constants';

import { getPersonName } from '@/components/expense';
import { useGroupDetails, useGroupIdParam } from '@/components/group/useGroupDetails';
import { useToastAfterClose } from '@/components/ui/useToastAfterClose';
import {
  Avatar,
  EmptyState,
  FullScreenSpinner,
  Icon,
  ListRow,
  ModalHeader,
  Screen,
  Section,
  SectionCell,
  SectionHeader,
  Spinner,
  Text,
  icons,
  toast,
} from '@/components/ui';
import { type RouterOutputs, api } from '@/lib/api';
import { useAppConfig } from '@/lib/appConfig';
import { haptics } from '@/lib/haptics';
import { getErrorMessage, runGuarded } from '@/lib/submitGuard';
import { useSubmitGuard } from '@/lib/useSubmitGuard';
import { colors, spacing } from '@/theme/tokens';

const emailSchema = z.string().trim().toLowerCase().email();
const FRIEND_AVATAR = 36;

type Friend = RouterOutputs['user']['getFriends'][number];
type FriendSection = { key: string; title: string; data: Friend[] };

/** Pick friends to add, or add someone new by email, like the web's `AddMembers` drawer. */
const AddMembers = () => {
  const { t } = useTranslation();
  const afterClose = useToastAfterClose();
  const groupId = useGroupIdParam();
  const utils = api.useUtils();
  const { query: groupQuery, group, notFound } = useGroupDetails(groupId);
  const friendsQuery = api.user.getFriends.useQuery();
  const addMembersMutation = api.group.addMembers.useMutation();
  const inviteFriendMutation = api.user.inviteFriend.useMutation();
  const { invitesEnabled } = useAppConfig();
  const [sendingInvite, setSendingInvite] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(() => new Set());
  const searchBar = useRef<SearchBarCommands>(null);
  const [query, setQuery] = useState('');
  const submitGuard = useSubmitGuard();

  const retryFailed = () =>
    [groupQuery, friendsQuery]
      .filter((query) => query.isError && !query.data)
      .forEach((query) => void query.refetch());

  const isSaving = addMembersMutation.isLoading || inviteFriendMutation.isLoading;

  /** Adds the members and closes. Run inside `runGuarded`. */
  const addMembers = async (userIds: number[]) => {
    if (!userIds.length) {
      router.back();
      return true;
    }

    await addMembersMutation.mutateAsync({ groupId, userIds });
    void utils.group.getGroupDetails.invalidate({ groupId });
    void utils.group.getAllGroups.invalidate();
    const message = t('groups.members_added', { count: userIds.length });
    afterClose(() => toast.success(message));
    router.back();
    return true;
  };

  const showError = (error: unknown) => {
    const message = getErrorMessage(error, t('common.something_went_wrong'));
    toast.error(INVITE_LIMIT_MESSAGE === message ? t('invite.limit') : message);
  };

  // Guarded so a second tap before the next render is ignored. Any failure makes Done work again.
  const save = (userIds: number[]) =>
    void runGuarded(submitGuard, () => addMembers(userIds), showError);

  const header = (
    <>
      <Stack.SearchBar
        ref={searchBar}
        placeholder={t('groups.search_people')}
        onChangeText={(event) => setQuery(event.nativeEvent.text)}
        autoCapitalize="none"
        inputType="email"
        hideWhenScrolling={false}
        // Keeps Cancel and Done reachable while searching.
        hideNavigationBar={false}
        obscureBackground={false}
        placement="stacked"
      />
      <ModalHeader
        onCancel={() => router.back()}
        confirm={{
          label: t('groups.done'),
          disabled: isSaving,
          loading: addMembersMutation.isLoading,
          onPress: () => save([...selected]),
        }}
      />
    </>
  );

  if (notFound || (!group && groupQuery.isError)) {
    return (
      <Screen edges={[]} background="grouped">
        {header}
        <EmptyState
          id={notFound ? 'group-missing' : 'group-error'}
          error={groupQuery.error}
          onAction={notFound ? undefined : retryFailed}
        />
      </Screen>
    );
  }

  if (!group) {
    return (
      <>
        {header}
        <FullScreenSpinner grouped />
      </>
    );
  }

  const memberIds = new Set(group.groupUsers.map((groupUser) => groupUser.userId));
  const search = query.trim().toLowerCase();
  const candidates = (friendsQuery.data ?? []).filter((friend) => !memberIds.has(friend.id));
  const matches = candidates.filter((friend) =>
    getPersonName(friend).toLowerCase().includes(search),
  );
  // Ticked friends the search hides stay on screen, so they can be seen and unticked.
  const hiddenSelected = candidates.filter(
    (friend) => selected.has(friend.id) && !matches.includes(friend),
  );
  const sections: FriendSection[] = [
    ...(hiddenSelected.length
      ? [{ key: 'selected', title: t('groups.selected_title'), data: hiddenSelected }]
      : []),
    ...(matches.length
      ? [
          {
            key: 'friends',
            title:
              selected.size && !hiddenSelected.length
                ? `${t('groups.friends')} · ${t('groups.selected', { count: selected.size })}`
                : t('groups.friends'),
            data: matches,
          },
        ]
      : []),
  ];
  const email = emailSchema.safeParse(query);

  const toggle = (userId: number) => {
    haptics.selection();
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(userId)) {
        next.delete(userId);
      } else {
        next.add(userId);
      }
      return next;
    });
  };

  /** Invites the email, then adds them with the selected people, under the same guard as Done. */
  const addByEmail = (sendInviteEmail: boolean) => {
    if (!email.success) {
      return;
    }

    const inviteEmail = email.data;
    void runGuarded(
      submitGuard,
      async () => {
        setSendingInvite(sendInviteEmail);
        const user = await inviteFriendMutation.mutateAsync({
          email: inviteEmail,
          sendInviteEmail,
          groupId,
        });
        void utils.user.getFriends.invalidate();
        return addMembers([...selected, user.id]);
      },
      showError,
    );
  };

  const emailActions = email.success ? (
    <Section
      footer={
        invitesEnabled
          ? `${t('groups.add_no_email')}\n\n${t('invite.warning')}`
          : t('groups.add_no_email')
      }
    >
      {invitesEnabled ? (
        <ListRow
          left={<Icon name={icons.mail} color={colors.tint} />}
          title={t('invite.send')}
          action
          disabled={isSaving}
          right={inviteFriendMutation.isLoading && sendingInvite ? <Spinner /> : undefined}
          onPress={() => addByEmail(true)}
        />
      ) : null}
      <ListRow
        left={<Icon name={icons.groupAdd} color={colors.tint} />}
        title={
          <Text color="tint" numberOfLines={2}>
            {t('groups.add_to_splitpro', { email: email.data })}
          </Text>
        }
        action
        disabled={isSaving}
        right={inviteFriendMutation.isLoading && !sendingInvite ? <Spinner /> : undefined}
        onPress={() => addByEmail(false)}
      />
    </Section>
  ) : null;

  const noMatches =
    '' !== search && !matches.length && !email.success && !friendsQuery.isLoading ? (
      <EmptyState
        id="members-search"
        onAction={() => {
          searchBar.current?.clearText();
          setQuery('');
        }}
      />
    ) : null;

  const empty = (() => {
    if (friendsQuery.isLoading) {
      return (
        <View style={styles.loading}>
          <Spinner />
        </View>
      );
    }

    if (friendsQuery.isError && !friendsQuery.data) {
      return (
        <EmptyState id="people-error" compact error={friendsQuery.error} onAction={retryFailed} />
      );
    }

    if (email.success || '' !== search) {
      return null;
    }

    return <EmptyState id="members-new" />;
  })();

  return (
    <>
      {header}
      <SectionList
        sections={sections}
        keyExtractor={(friend) => String(friend.id)}
        style={styles.list}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={styles.content}
        stickySectionHeadersEnabled={false}
        ListHeaderComponent={emailActions ?? undefined}
        ListFooterComponent={hiddenSelected.length ? (noMatches ?? undefined) : undefined}
        ListEmptyComponent={empty ?? noMatches ?? undefined}
        renderSectionHeader={({ section }) => <SectionHeader title={section.title} />}
        renderItem={({ item, index, section }) => (
          <SectionCell first={0 === index} last={index === section.data.length - 1}>
            <ListRow
              left={
                <Avatar
                  id={item.id}
                  name={item.name}
                  email={item.email}
                  image={item.image}
                  size={FRIEND_AVATAR}
                />
              }
              title={getPersonName(item)}
              subtitle={item.name && item.email ? item.email : undefined}
              accessory={selected.has(item.id) ? 'checkmark' : undefined}
              onPress={() => toggle(item.id)}
            />
          </SectionCell>
        )}
      />
    </>
  );
};

const styles = StyleSheet.create({
  list: {
    flex: 1,
    backgroundColor: colors.groupedBackground,
  },
  content: {
    flexGrow: 1,
    paddingTop: spacing[4],
    paddingBottom: spacing[12],
  },
  loading: {
    paddingVertical: spacing[8],
    alignItems: 'center',
  },
});

export default AddMembers;
