import { router } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RefreshControl, StyleSheet, View } from 'react-native';

import { getPersonName, useCurrentUser } from '@/components/expense';
import { DefaultSplitSection } from '@/components/group/DefaultSplitSummary';
import { GroupAppearance } from '@/components/group/GroupAppearance';
import { GroupRecurringRules } from '@/components/group/GroupRecurringRules';
import { useGroupDetails, useGroupIdParam } from '@/components/group/useGroupDetails';
import { useGroupExit } from '@/components/group/useGroupExit';
import {
  Avatar,
  EmptyState,
  FullScreenSpinner,
  Icon,
  ListRow,
  Screen,
  Section,
  Spinner,
  Text,
  icons,
} from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/dates';
import { getCurrency } from '@/lib/money';
import { colors, spacing } from '@/theme/tokens';

const MEMBER_AVATAR = 32;

/** Members, default split, recurring expenses and archive/leave, like the web's "Group info". */
const GroupInfo = () => {
  const { t } = useTranslation();
  const groupId = useGroupIdParam();
  const user = useCurrentUser();
  const utils = api.useUtils();
  const { query, group, notFound } = useGroupDetails(groupId);
  const exit = useGroupExit(group, user?.id);
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    Promise.all([query.refetch(), utils.recurring.getGroupRules.invalidate({ groupId })]).finally(
      () => setRefreshing(false),
    );
  }, [groupId, query, utils]);

  if (notFound || (!group && query.isError)) {
    return (
      <Screen edges={[]} background="grouped">
        <EmptyState
          id={notFound ? 'group-missing' : 'group-error'}
          error={query.error}
          onAction={notFound ? undefined : () => void query.refetch()}
        />
      </Screen>
    );
  }

  if (!group || !user) {
    return (
      <>
        <FullScreenSpinner grouped />
      </>
    );
  }

  const currencyName = getCurrency(group.defaultCurrency)?.name;

  return (
    <Screen
      edges={[]}
      background="grouped"
      scroll
      padded={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
    >
      <View style={styles.title}>
        <View style={styles.identity}>
          <Avatar
            group
            id={group.id}
            name={group.name}
            artKey={group.artKey}
            image={group.image}
            size={56}
          />
          <Text variant="title3" style={styles.name} numberOfLines={2} accessibilityRole="header">
            {group.name}
          </Text>
        </View>
        {exit.isArchived ? null : <GroupAppearance group={group} />}
      </View>

      <Section header={t('groups.members')}>
        {group.groupUsers.map(({ user: member }) => (
          <ListRow
            key={member.id}
            left={
              <Avatar
                id={member.id}
                name={member.name}
                email={member.email}
                image={member.image}
                size={MEMBER_AVATAR}
              />
            }
            title={getPersonName(member)}
          />
        ))}
        {exit.isArchived ? null : (
          <ListRow
            left={
              <View style={styles.iconSlot}>
                <Icon name={icons.groupAdd} color={colors.tint} />
              </View>
            }
            title={t('groups.add_members')}
            action
            onPress={() =>
              router.push({
                pathname: '/groups/[groupId]/add-members',
                params: { groupId: String(groupId) },
              })
            }
          />
        )}
      </Section>

      {/* An archived group is read-only */}
      {exit.isArchived ? null : <DefaultSplitSection group={group} />}

      <GroupRecurringRules groupId={groupId} archived={exit.isArchived} />

      <Section header={t('groups.details')}>
        <ListRow
          title={t('groups.currency')}
          detail={
            currencyName ? `${group.defaultCurrency} · ${currencyName}` : group.defaultCurrency
          }
        />
        <ListRow title={t('groups.group_created')} detail={formatDate(group.createdAt)} />
      </Section>

      <Section>
        {exit.actions.map((action, index) => (
          <ListRow
            key={action.label}
            title={action.label}
            destructive={action.destructive}
            disabled={exit.loading}
            right={exit.loading && 0 === index ? <Spinner /> : undefined}
            onPress={action.onPress}
          />
        ))}
      </Section>
    </Screen>
  );
};

const styles = StyleSheet.create({
  title: {
    gap: spacing[2],
    paddingHorizontal: spacing[4],
    paddingTop: spacing[2],
    paddingBottom: spacing[3],
  },
  identity: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  name: { flex: 1 },
  iconSlot: {
    width: MEMBER_AVATAR,
    alignItems: 'center',
  },
});

export default GroupInfo;
