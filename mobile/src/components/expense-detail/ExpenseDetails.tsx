import { SplitType } from '@prisma/client';
import { router } from 'expo-router';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';

import { expenseFlows } from '~/utils/expenseFlows';
import { orderPayers } from '~/utils/multiPayer';

import { CategoryIcon } from '@/components/expense';
import { formatPayersPaid } from '@/components/expense/payersText';
import {
  Avatar,
  Icon,
  type IconName,
  ListRow,
  Money,
  Section,
  Text,
  icons,
  rowInset,
} from '@/components/ui';
import { type RouterOutputs } from '@/lib/api';
import { formatDate } from '@/lib/dates';
import { formatMoney, formatSignedMoney } from '@/lib/money';
import { colors, radii, spacing } from '@/theme/tokens';

import { type ParticipantLine, getParticipantLines } from './expenseDetail';
import { ReceiptRow } from './ReceiptImage';
import { ExpenseRecurringRule } from './RecurringRule';

type Expense = RouterOutputs['user']['getExpenseDetails'];

const AVATAR_SIZE = 32;
const HERO_TILE_SIZE = 64;

const nameOf = (user: { name: string | null; email: string | null }) =>
  user.name ?? user.email ?? '';

/** A deleted expense, or one the user only sees as a group member: like ContentUnavailableView. */
const StatusNotice: React.FC<{ icon: IconName; title: string; description: string }> = ({
  icon,
  title,
  description,
}) => (
  <View style={styles.notice} accessible accessibilityLabel={`${title}. ${description}`}>
    <Icon name={icon} size={28} color={colors.secondaryLabel} />
    <Text variant="headline" align="center">
      {title}
    </Text>
    <Text variant="subheadline" color="secondaryLabel" align="center">
      {description}
    </Text>
  </View>
);

const PersonRow: React.FC<{
  user: { name: string | null; email: string | null; image: string | null };
  isYou: boolean;
  subtitle?: string;
  right: React.ReactNode;
}> = ({ user, isYou, subtitle, right }) => {
  const { t } = useTranslation();

  return (
    <ListRow
      left={<Avatar name={user.name} email={user.email} image={user.image} size={AVATAR_SIZE} />}
      title={isYou ? t('expense.detail.you_name', { name: nameOf(user) }) : nameOf(user)}
      subtitle={subtitle}
      right={right}
    />
  );
};

/** One person's share: a plain amount, not good or bad for anyone (see "Balances" below). */
const ShareRow: React.FC<{ line: ParticipantLine; expense: Expense }> = ({ line, expense }) => {
  const { t } = useTranslation();
  const amount = 'share' === line.kind ? line.share : line.amount;
  // A share is just an amount under "Split equally" & co; only a refund's is marked
  const subtitle =
    'received' === line.kind
      ? t('expense.detail.share_received')
      : 0 > line.share
        ? t('expense.detail.share_gets_back')
        : undefined;

  return (
    <PersonRow
      user={line.user}
      isYou={line.isYou}
      subtitle={subtitle}
      right={
        <Text weight="semibold" tabular numberOfLines={1}>
          {formatMoney(amount, expense.currency)}
        </Text>
      }
    />
  );
};

/** The expense like a Wallet transaction: a header, then inset-grouped sections. */
export const ExpenseDetails: React.FC<{ expense: Expense; userId: number }> = ({
  expense,
  userId,
}) => {
  const { t } = useTranslation();
  const isSettlement = SplitType.SETTLEMENT === expense.splitType;
  const total = formatSignedMoney(expense.amount, expense.currency);
  const lines = getParticipantLines(expense, userId);
  const isInvolved =
    userId === expense.paidBy ||
    expense.expenseParticipants.some((participant) => userId === participant.userId);
  const separatorInset = rowInset(AVATAR_SIZE);
  // Several people paid: each with what they paid, who paid the most first.
  const payers = isSettlement ? [] : orderPayers(expense.expenseParticipants);
  const payersPaid = 1 < payers.length ? formatPayersPaid(t, payers, userId, total) : null;
  // Who owes the current user and whom they owe because of this expense (~/utils/expenseFlows).
  // Old one-payer expenses can lack the payer's own row
  const people = new Map([
    [expense.paidBy, expense.paidByUser],
    ...expense.expenseParticipants.map((p) => [p.userId, p.user] as const),
  ]);
  const yourDebts = isSettlement
    ? []
    : expenseFlows(expense).filter(
        (flow) => 0 < flow.amount && (userId === flow.from || userId === flow.to),
      );

  return (
    <View style={styles.container}>
      <View style={styles.hero}>
        <View style={[styles.tile, isSettlement ? styles.settlementTile : null]}>
          {isSettlement ? (
            <Icon name={icons.settle} size={28} color={colors.positive} weight="semibold" />
          ) : (
            <CategoryIcon category={expense.category} color={colors.secondaryLabel} size={30} />
          )}
        </View>
        <Text variant="title3" align="center" accessibilityRole="header">
          {expense.name}
        </Text>
        <Text variant="largeTitle" align="center" tabular accessibilityLabel={total}>
          {total}
        </Text>
        <Text variant="subheadline" color="secondaryLabel" align="center">
          {formatDate(expense.expenseDate)}
        </Text>
      </View>

      {expense.deletedByUser ? (
        <StatusNotice
          icon={icons.trash}
          title={t('expense.detail.deleted_title')}
          description={t('expense.detail.deleted_by', {
            name: nameOf(expense.deletedByUser),
            date: formatDate(expense.deletedAt ?? expense.createdAt),
          })}
        />
      ) : !isInvolved ? (
        <StatusNotice
          icon={icons.personMissing}
          title={t('expense.detail.not_involved_title')}
          description={t('expense.detail.not_involved_description')}
        />
      ) : null}

      <Section
        header={t('expense.detail.paid_by')}
        footer={payersPaid ?? undefined}
        separatorInset={separatorInset}
      >
        {payersPaid ? (
          payers.map((payer) => (
            <PersonRow
              key={payer.userId}
              user={payer.user}
              isYou={userId === payer.userId}
              right={
                <Money
                  amount={payer.paid ?? 0}
                  currency={expense.currency}
                  mode="signed"
                  weight="semibold"
                  numberOfLines={1}
                />
              }
            />
          ))
        ) : (
          <PersonRow
            user={expense.paidByUser}
            isYou={userId === expense.paidBy}
            right={
              <Money
                amount={expense.amount}
                currency={expense.currency}
                mode="signed"
                weight="semibold"
                numberOfLines={1}
              />
            }
          />
        )}
      </Section>

      {lines.length ? (
        <Section
          header={
            isSettlement
              ? t('expense.detail.received_by')
              : t(`expense.split_types.${expense.splitType as Exclude<SplitType, 'SETTLEMENT'>}`)
          }
          separatorInset={separatorInset}
        >
          {lines.map((line) => (
            <ShareRow key={line.user.id} line={line} expense={expense} />
          ))}
        </Section>
      ) : null}

      {yourDebts.length ? (
        <Section header={t('tabs.balances')} separatorInset={separatorInset}>
          {yourDebts.map((flow) => {
            const owesYou = userId === flow.to;
            const other = people.get(owesYou ? flow.from : flow.to);
            if (!other) {
              return null;
            }
            return (
              <ListRow
                key={`${flow.from}-${flow.to}`}
                left={
                  <Avatar
                    name={other.name}
                    email={other.email}
                    image={other.image}
                    size={AVATAR_SIZE}
                  />
                }
                title={
                  owesYou
                    ? t('groups.member_owes_you', { name: nameOf(other) })
                    : t('groups.you_owe_member', { name: nameOf(other) })
                }
                right={
                  <Text
                    color={owesYou ? 'positive' : 'negative'}
                    weight="semibold"
                    tabular
                    numberOfLines={1}
                  >
                    {formatMoney(flow.amount, expense.currency)}
                  </Text>
                }
              />
            );
          })}
        </Section>
      ) : null}

      {expense.group ? (
        <Section>
          <ListRow
            left={<Icon name={icons.groups} size={20} color={colors.tint} />}
            title={t('expense.detail.group')}
            detail={expense.group.name}
            accessory="chevron"
            onPress={() =>
              router.push({
                pathname: '/groups/[groupId]',
                params: { groupId: String(expense.groupId) },
              })
            }
          />
        </Section>
      ) : null}

      {expense.recurringId ? <ExpenseRecurringRule ruleId={expense.recurringId} /> : null}

      {expense.fileKey ? (
        <Section>
          <ReceiptRow fileKey={expense.fileKey} />
        </Section>
      ) : null}

      <View style={styles.footer}>
        <Text variant="footnote" align="center">
          {t('expense.detail.added_by', {
            name: nameOf(expense.addedByUser),
            date: formatDate(expense.createdAt),
          })}
        </Text>
        {expense.updatedByUser ? (
          <Text variant="footnote" align="center">
            {t('expense.detail.edited_by', {
              name: nameOf(expense.updatedByUser),
              date: formatDate(expense.updatedAt),
            })}
          </Text>
        ) : null}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    paddingBottom: spacing[8],
  },
  hero: {
    alignItems: 'center',
    gap: spacing[1],
    paddingHorizontal: spacing[4],
    paddingTop: spacing[4],
    paddingBottom: spacing[6],
  },
  tile: {
    width: HERO_TILE_SIZE,
    height: HERO_TILE_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing[2],
    borderRadius: radii.lg,
    borderCurve: 'continuous',
    backgroundColor: colors.secondaryGroupedBackground,
  },
  settlementTile: {
    borderRadius: HERO_TILE_SIZE / 4,
  },
  notice: {
    alignItems: 'center',
    gap: spacing[1],
    marginHorizontal: spacing[4],
    marginBottom: spacing[6],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[5],
    borderRadius: radii.section,
    borderCurve: 'continuous',
    backgroundColor: colors.secondaryGroupedBackground,
  },
  footer: {
    gap: spacing[1],
    paddingHorizontal: spacing[8],
  },
});
