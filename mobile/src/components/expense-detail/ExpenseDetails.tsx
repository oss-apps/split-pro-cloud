import { emptyCopy } from '@/i18n/empty';
import { SplitType } from '@prisma/client';
import { router } from 'expo-router';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';

import { expenseFlows } from '~/utils/expenseFlows';
import { getNetForUser } from '~/utils/expenseLabels';
import { orderPayers } from '~/utils/multiPayer';

import { formatPayersPaid } from '@/components/expense/payersText';
import {
  Avatar,
  Icon,
  type IconName,
  ListRow,
  Section,
  Spinner,
  Text,
  icons,
} from '@/components/ui';
import { type RouterOutputs } from '@/lib/api';
import { formatDate } from '@/lib/dates';
import { compactMoney, compactSignedMoney } from '@/lib/money';
import { balanceColor, colors, radii, spacing } from '@/theme/tokens';

import { type DetailUser, type ParticipantLine, getParticipantLines } from './expenseDetail';
import { ExpenseNotes } from './ExpenseNotes';
import { type ListedExpense } from './listedExpense';
import { ReceiptRow } from './ReceiptImage';
import { ExpenseRecurringRule } from './RecurringRule';

type Expense = RouterOutputs['user']['getExpenseDetails'];

const AVATAR_SIZE = 36;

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
  user: DetailUser;
  isYou: boolean;
  subtitle?: string;
  right: React.ReactNode;
}> = ({ user, isYou, subtitle, right }) => {
  const { t } = useTranslation();

  return (
    <ListRow
      left={
        undefined === user.image ? (
          <View style={styles.unknownPhoto} />
        ) : (
          <Avatar
            id={user.id}
            name={user.name}
            email={user.email}
            image={user.image}
            size={AVATAR_SIZE}
          />
        )
      }
      title={isYou ? t('expense.payer_you') : nameOf(user)}
      subtitle={subtitle}
      right={right}
    />
  );
};

/** Shares stay neutral. A settlement received by the current user is money back. */
const ShareRow: React.FC<{
  line: ParticipantLine;
  expense: Pick<Expense, 'currency' | 'deletedBy'>;
}> = ({ line, expense }) => {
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
        <Text
          weight="semibold"
          color={
            line.isYou && 'received' === line.kind && !expense.deletedBy ? 'positive' : 'label'
          }
          tabular
          numberOfLines={1}
        >
          {compactMoney(amount, expense.currency)}
        </Text>
      }
    />
  );
};

/**
 * The expense like a Wallet transaction: a header, then inset-grouped sections. Until its details
 * are loaded, what a list knows about it, with a spinner where the rest will come.
 */
export const ExpenseDetails: React.FC<{
  expense: Expense | ListedExpense;
  userId: number;
  onTypingNote: (isTyping: boolean) => void;
}> = ({ expense: shown, userId, onTypingNote }) => {
  const { t } = useTranslation();
  const details = 'addedByUser' in shown ? shown : undefined;
  // A list that doesn't have everyone's share has you in it.
  const isEveryone = !!shown.expenseParticipants;
  const expense = { ...shown, expenseParticipants: shown.expenseParticipants ?? [] };
  const isSettlement = SplitType.SETTLEMENT === expense.splitType;
  const total = compactSignedMoney(expense.amount, expense.currency);
  const [expanded, setExpanded] = useState(false);
  const net = getNetForUser(expense, userId);
  const lines = getParticipantLines(expense, userId);
  const isInvolved =
    !isEveryone ||
    userId === expense.paidBy ||
    expense.expenseParticipants.some((participant) => userId === participant.userId);
  // Several people paid: each with what they paid, who paid the most first.
  const payers = isSettlement ? [] : orderPayers(expense.expenseParticipants);
  const payersPaid = 1 < payers.length ? formatPayersPaid(t, payers, userId, total) : null;
  // Who owes the current user and whom they owe because of this expense (~/utils/expenseFlows).
  // Old one-payer expenses can lack the payer's own row
  const people = new Map([
    [expense.paidBy, expense.paidByUser],
    ...expense.expenseParticipants.map((p) => [p.userId, p.user] as const),
  ]);
  // Nobody owes anything for a scheduled expense until its date.
  const yourDebts =
    isSettlement || ('scheduled' in shown && shown.scheduled)
      ? []
      : expenseFlows(expense).filter(
          (flow) => 0 < flow.amount && (userId === flow.from || userId === flow.to),
        );

  return (
    <View style={styles.container}>
      <View style={styles.hero}>
        <Text variant="title3" align="center" accessibilityRole="header">
          {expense.name}
        </Text>
        <Text
          variant="largeTitle"
          weight="semibold"
          style={styles.total}
          align="center"
          numberOfLines={1}
          adjustsFontSizeToFit
          tabular
          accessibilityLabel={total}
        >
          {total}
        </Text>
        <Pressable
          disabled={!expense.group}
          accessibilityRole={expense.group ? 'link' : undefined}
          hitSlop={8}
          onPress={() =>
            router.push({
              pathname: '/groups/[groupId]',
              params: { groupId: String(expense.groupId) },
            })
          }
        >
          <Text variant="subheadline" color="secondaryLabel" align="center">
            {expense.group ? `${expense.group.name} · ` : ''}
            {formatDate(expense.expenseDate)}
          </Text>
        </Pressable>
      </View>

      {expense.deletedByUser ? (
        <StatusNotice
          icon={icons.trash}
          title={emptyCopy(t, 'expense-deleted').title}
          description={
            emptyCopy(t, 'expense-deleted', {
              name: nameOf(expense.deletedByUser),
              date: formatDate(expense.deletedAt ?? expense.createdAt),
            }).line
          }
        />
      ) : !isInvolved ? (
        <StatusNotice
          icon={icons.personMissing}
          title={emptyCopy(t, 'expense-observer').title}
          description={emptyCopy(t, 'expense-observer').line}
        />
      ) : null}

      <Section
        prominent
        dividerInset={64}
        header={t('expense.detail.paid_by')}
        footer={payersPaid ?? undefined}
      >
        {payersPaid ? (
          payers.map((payer) => (
            <PersonRow
              key={payer.userId}
              user={payer.user}
              isYou={userId === payer.userId}
              right={
                <Text weight="semibold" tabular>
                  {compactSignedMoney(payer.paid ?? 0, expense.currency)}
                </Text>
              }
            />
          ))
        ) : (
          <PersonRow
            user={expense.paidByUser}
            isYou={userId === expense.paidBy}
            right={
              <Text weight="semibold" tabular>
                {total}
              </Text>
            }
          />
        )}
      </Section>

      {lines.length ? (
        <Section
          prominent
          dividerInset={64}
          style={yourDebts.length ? styles.withSummary : undefined}
          header={
            isSettlement
              ? t('expense.detail.received_by')
              : t(`expense.split_types.${expense.splitType as Exclude<SplitType, 'SETTLEMENT'>}`)
          }
        >
          {lines.map((line) => (
            <ShareRow key={line.user.id} line={line} expense={expense} />
          ))}
        </Section>
      ) : null}

      {yourDebts.length ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded(!expanded)}
          style={styles.summary}
        >
          <Text variant="footnote" tabular style={styles.summaryText}>
            <Text variant="footnote" weight="semibold" color={balanceColor(net ?? 0)} tabular>
              {net
                ? t(0 < net ? 'activity.you_lent' : 'activity.you_owe', {
                    amount: compactMoney(net, expense.currency),
                  })
                : t('tabs.balances')}
            </Text>
            {' · '}
            {yourDebts
              .map((flow) => {
                const person = people.get(userId === flow.to ? flow.from : flow.to);
                return person
                  ? person.name?.trim().split(/\s+/)[0] || nameOf(person)
                  : t('groups.left_member');
              })
              .join(', ')}
          </Text>
          <Icon name={icons.chevronRight} size={12} color={colors.secondaryLabel} />
        </Pressable>
      ) : null}
      {expanded && yourDebts.length ? (
        <Section header={t('tabs.balances')}>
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
                    id={other.id}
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
                    {compactMoney(flow.amount, expense.currency)}
                  </Text>
                }
              />
            );
          })}
        </Section>
      ) : null}

      {details?.recurringId ? <ExpenseRecurringRule ruleId={details.recurringId} /> : null}

      {details?.fileKey ? (
        <Section>
          <ReceiptRow fileKey={details.fileKey} />
        </Section>
      ) : null}

      {details ? <ExpenseNotes expense={details} userId={userId} onTyping={onTypingNote} /> : null}

      {details ? (
        <View style={styles.footer}>
          <Text variant="footnote" align="center">
            {t('expense.detail.added_by', {
              name: nameOf(details.addedByUser),
              date: formatDate(details.createdAt),
            })}
          </Text>
          {details.updatedByUser ? (
            <Text variant="footnote" align="center">
              {t('expense.detail.edited_by', {
                name: nameOf(details.updatedByUser),
                date: formatDate(details.updatedAt),
              })}
            </Text>
          ) : null}
        </View>
      ) : (
        <Spinner />
      )}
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
    paddingTop: spacing[8],
    paddingBottom: spacing[8],
  },
  total: { fontSize: 46, lineHeight: 56, letterSpacing: -1.4 },
  summary: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: spacing[8],
    minHeight: 44,
    marginBottom: spacing[3],
    gap: spacing[2],
  },
  summaryText: { flexShrink: 1 },
  withSummary: { marginBottom: 0 },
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
  unknownPhoto: {
    width: AVATAR_SIZE,
    height: AVATAR_SIZE,
    borderRadius: AVATAR_SIZE / 2,
    backgroundColor: colors.fill,
  },
  footer: {
    gap: spacing[1],
    paddingHorizontal: spacing[8],
  },
});
