import Head from 'next/head';
import MainLayout from '~/components/Layout/MainLayout';
import Avatar from 'boring-avatars';
import clsx from 'clsx';
import { Button } from '~/components/ui/button';
import { SplitType } from '@prisma/client';
import { type RouterOutputs, api } from '~/utils/api';
import { useRouter } from 'next/router';
import {
  Check,
  ChevronLeft,
  DoorOpen,
  Share,
  Archive,
  ArchiveRestore,
  UserPlus,
  BarChartHorizontal,
  Info,
} from 'lucide-react';
import { AppDrawer } from '~/components/ui/drawer';
import { UserAvatar } from '~/components/ui/avatar';
import NoMembers from '~/components/group/NoMembers';
import AddMembers from '~/components/group/AddMembers';
import Image from 'next/image';
import { translatePayersPaid } from '~/utils/payerText';
import { toSignedUIString, toUIString } from '~/utils/numbers';
import { SHARE_TONE_CLASS, getNetForUser, getNetShareLabel } from '~/utils/expenseLabels';
import Link from 'next/link';
import { RowList } from '~/components/ui/row-list';
import { CategoryIcon } from '~/components/ui/categoryIcons';
import { env } from '~/env';
import { Fragment, useCallback, useState } from 'react';
import { DateColumn, MonthHeader } from '~/components/Expense/ExpenseListDate';
import { isNewMonth } from '~/utils/dates';
import { type NextPageWithUser } from '~/types';
import { motion } from 'framer-motion';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '~/components/ui/alert-dialog';
import { toast } from 'sonner';
import GroupMyBalance from '~/components/group/GroupMyBalance';
import { GroupSettleUp } from '~/components/group/GroupSettleUp';
import { GroupDefaultSplit } from '~/components/group/GroupDefaultSplit';
import { GroupRecurringRules } from '~/components/Expense/RecurringRule';
import { RepeatIcon } from '~/components/Expense/RepeatIcon';
import { useTranslation } from 'react-i18next';
import { formatMonthDayYear } from '~/utils/i18nMessages';
import {
  ExpenseSearch,
  NoMatchingExpenses,
  useExpenseSearch,
} from '~/components/Expense/ExpenseSearch';

const BalancePage: NextPageWithUser<{
  enableSendingInvites: boolean;
}> = ({ user, enableSendingInvites }) => {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const groupId = parseInt(router.query.groupId as string);

  const groupDetailQuery = api.group.getGroupDetails.useQuery({ groupId });
  const groupTotalQuery = api.group.getGroupTotals.useQuery({ groupId });
  const expensesQuery = api.group.getExpenses.useQuery({ groupId });
  const archiveGroupMutation = api.group.archive.useMutation();
  const unarchiveGroupMutation = api.group.unarchive.useMutation();
  const utils = api.useUtils();
  const leaveGroupMutation = api.group.leaveGroup.useMutation();

  const getExpensePeople = useCallback(
    (e: RouterOutputs['group']['getExpenses'][number]) => [
      e.paidByUser.name ?? e.paidByUser.email,
      ...e.expenseParticipants.map((p) => p.user.name ?? p.user.email),
    ],
    [],
  );
  const expenseSearch = useExpenseSearch(expensesQuery.data, getExpensePeople);

  const [isInviteCopied, setIsInviteCopied] = useState(false);
  const [showArchiveTrigger, setShowArchiveTrigger] = useState(false);
  const [showLeaveTrigger, setShowLeaveTrigger] = useState(false);

  async function inviteMembers() {
    if (!groupDetailQuery.data) return;
    const inviteLink =
      window.location.origin + '/join-group?groupId=' + groupDetailQuery.data.publicId;

    if (navigator.share) {
      navigator
        .share({
          title: t('group.invite_title', { name: groupDetailQuery.data.name }),
          text: t('group.invite_text'),
          url: inviteLink,
        })
        .then(() => console.log('Successful share'))
        .catch((error) => console.log('Error sharing', error));
    } else {
      await navigator.clipboard.writeText(inviteLink);
      setIsInviteCopied(true);
      setTimeout(() => {
        setIsInviteCopied(false);
      }, 2000);
    }
  }

  const isAdmin = groupDetailQuery.data?.userId === user.id;
  const isArchived = !!groupDetailQuery.data?.archivedAt;
  const canArchive = !groupDetailQuery.data?.groupBalances.find((b) => b.amount !== 0);
  const canLeave = !groupDetailQuery.data?.groupBalances.find(
    (b) => b.amount !== 0 && b.userId === user.id,
  );

  const onArchiveChanged = () => {
    void utils.group.getAllGroupsWithBalances.invalidate();
    void utils.group.getAllGroups.invalidate();
    void utils.group.getGroupDetails.invalidate({ groupId });
  };

  function onGroupArchive() {
    archiveGroupMutation.mutate(
      { groupId },
      {
        onSuccess: () => {
          setShowArchiveTrigger(false);
          onArchiveChanged();
          router.replace('/groups').catch(console.error);
        },
        onError: (error) => {
          setShowArchiveTrigger(false);
          toast.error(error.message || t('common.something_went_wrong_short'));
        },
      },
    );
  }

  function onGroupUnarchive() {
    unarchiveGroupMutation.mutate(
      { groupId },
      {
        onSuccess: onArchiveChanged,
        onError: (error) => toast.error(error.message || t('common.something_went_wrong_short')),
      },
    );
  }

  function onGroupLeave() {
    leaveGroupMutation.mutate(
      { groupId },
      {
        onSuccess: () => {
          router.replace('/groups').catch(console.error);
          setShowLeaveTrigger(false);
        },
        onError: () => {
          setShowLeaveTrigger(false);
          toast.error(t('common.something_went_wrong_short'));
        },
      },
    );
  }

  console.log('expensesQuery.data', expensesQuery.data);

  return (
    <>
      <Head>
        <title>{t('group.page_title')}</title>
        <link rel="icon" href="/favicon.ico" />
      </Head>
      <MainLayout
        title={
          <div className="flex items-center">
            <Button
              variant="ghost"
              onClick={async () => {
                await router.replace(`/groups`);
              }}
              className="mr-2 p-0"
            >
              <ChevronLeft className="h-6 w-6" />
            </Button>
            <p className="text-lg">{groupDetailQuery.data?.name}</p>
          </div>
        }
        actions={
          <div className="flex gap-2">
            <AppDrawer
              title={t('group.statistics')}
              trigger={<BarChartHorizontal className="h-6 w-6" />}
              className="h-[85vh]"
            >
              <div className="">
                <p className="font-semibold">{t('group.total_expenses')}</p>
                <div className="mt-2 flex flex-wrap gap-1">
                  {groupTotalQuery.data?.map((total, index, arr) => {
                    return total._sum.amount != null ? (
                      <>
                        <div key={total.currency} className="flex flex-wrap gap-1">
                          {total.currency} {toSignedUIString(total._sum.amount)}
                        </div>
                        {index < arr.length - 1 ? <span>+</span> : null}
                      </>
                    ) : null;
                  })}
                </div>
                {expensesQuery?.data && expensesQuery?.data?.length > 0 && (
                  <div className="mt-8">
                    <p className="font-semibold">{t('group.first_expense')}</p>
                    <p>
                      {expensesQuery.data[expensesQuery.data.length - 1]?.createdAt
                        ? formatMonthDayYear(
                            i18n.language,
                            expensesQuery.data[expensesQuery.data.length - 1]!.createdAt,
                          )
                        : '--'}
                    </p>
                  </div>
                )}
              </div>
            </AppDrawer>
            <AppDrawer
              title={t('group.info')}
              trigger={<Info className="h-6 w-6" />}
              className="h-[85vh]"
            >
              <div className="">
                <p className="font-semibold">{t('group.members')}</p>
                <RowList className="mt-2 gap-2">
                  {groupDetailQuery.data?.groupUsers.map((groupUser) => (
                    <div
                      key={groupUser.userId}
                      className={clsx('flex items-center gap-2 rounded-md py-1.5')}
                    >
                      <UserAvatar user={groupUser.user} />
                      <p>{groupUser.user.name ?? groupUser.user.email}</p>
                    </div>
                  ))}
                </RowList>
              </div>
              {groupDetailQuery.data && !isArchived ? (
                <GroupDefaultSplit group={groupDetailQuery.data} />
              ) : null}
              <GroupRecurringRules groupId={groupId} />
              {groupDetailQuery?.data?.createdAt && (
                <div className="mt-8">
                  <p className="font-semibold ">{t('group.created')}</p>
                  <p>{formatMonthDayYear(i18n.language, groupDetailQuery.data.createdAt)}</p>
                </div>
              )}
              <div className="mt-8">
                <p className="font-semibold ">{t('group.actions')}</p>
                <div className="mt-2 flex flex-col gap-1">
                  {isArchived ? (
                    <Button
                      variant="ghost"
                      className="justify-start p-0 text-left"
                      onClick={onGroupUnarchive}
                      disabled={unarchiveGroupMutation.isLoading}
                      loading={unarchiveGroupMutation.isLoading}
                    >
                      <ArchiveRestore className="mr-2 h-4 w-4" /> {t('group.unarchive_group')}
                    </Button>
                  ) : (
                    <AlertDialog
                      open={showArchiveTrigger}
                      onOpenChange={(status) =>
                        status !== showArchiveTrigger ? setShowArchiveTrigger(status) : null
                      }
                    >
                      <AlertDialogTrigger asChild>
                        <Button
                          variant="ghost"
                          className="justify-start p-0 text-left"
                          onClick={() => setShowArchiveTrigger(true)}
                        >
                          <Archive className="mr-2 h-4 w-4" /> {t('group.archive_group')}
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent className="max-w-xs rounded-lg">
                        <AlertDialogHeader>
                          <AlertDialogTitle>
                            {canArchive ? t('group.archive_confirm_title') : ''}
                          </AlertDialogTitle>
                          <AlertDialogDescription>
                            {canArchive ? t('group.archive_confirm') : t('group.cannot_archive')}
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
                          {canArchive ? (
                            <Button
                              size="sm"
                              onClick={onGroupArchive}
                              disabled={archiveGroupMutation.isLoading}
                              loading={archiveGroupMutation.isLoading}
                            >
                              {t('group.archive')}
                            </Button>
                          ) : null}
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  )}
                  {isAdmin ? null : (
                    <>
                      <AlertDialog
                        open={showLeaveTrigger}
                        onOpenChange={(status) =>
                          status !== showLeaveTrigger ? setShowLeaveTrigger(status) : null
                        }
                      >
                        <AlertDialogTrigger asChild>
                          <Button
                            variant="ghost"
                            className="justify-start p-0 text-left text-destructive hover:text-destructive hover:opacity-90"
                            onClick={() => setShowLeaveTrigger(true)}
                          >
                            <DoorOpen className="mr-2 h-5 w-5" /> {t('group.leave_group')}
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent className="max-w-xs rounded-lg">
                          <AlertDialogHeader>
                            <AlertDialogTitle>
                              {canLeave ? t('common.are_you_sure') : ''}
                            </AlertDialogTitle>
                            <AlertDialogDescription>
                              {canLeave ? t('group.cannot_be_reversed') : t('group.cannot_leave')}
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
                            {canLeave ? (
                              <Button
                                size="sm"
                                variant="destructive"
                                onClick={onGroupLeave}
                                disabled={leaveGroupMutation.isLoading}
                                loading={leaveGroupMutation.isLoading}
                              >
                                {t('group.leave')}
                              </Button>
                            ) : null}
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </>
                  )}
                </div>
              </div>
            </AppDrawer>
          </div>
        }
        header={
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              onClick={async () => {
                await router.replace(`/groups`);
              }}
              className="mr-2 p-0"
            >
              <ChevronLeft className="h-6 w-6" />
            </Button>
            <Avatar
              size={30}
              name={groupDetailQuery.data?.name}
              variant="bauhaus"
              colors={['#80C7B7', '#D9C27E', '#F4B088', '#FFA5AA', '#9D9DD3']}
            />
            <p className="text-lg">{groupDetailQuery.data?.name}</p>
          </div>
        }
      >
        {groupDetailQuery.isLoading ? null : isArchived ? (
          <div className="mb-4 flex flex-col items-center gap-3 px-4 pb-4 text-center">
            <p className="text-sm text-muted-foreground">{t('group.archived_notice')}</p>
            <Button
              size="sm"
              variant="secondary"
              className="gap-1 text-sm"
              onClick={onGroupUnarchive}
              disabled={unarchiveGroupMutation.isLoading}
              loading={unarchiveGroupMutation.isLoading}
            >
              <ArchiveRestore className="h-4 w-4 text-muted-foreground" /> {t('group.unarchive')}
            </Button>
          </div>
        ) : groupDetailQuery.data?.groupUsers.length === 1 && !expensesQuery.data?.length ? (
          <NoMembers group={groupDetailQuery.data} enableSendingInvites={enableSendingInvites} />
        ) : (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            <div className="mb-4 px-4">
              <GroupMyBalance
                userId={user.id}
                groupBalances={groupDetailQuery.data?.groupBalances ?? []}
                users={groupDetailQuery.data?.groupUsers.map((gu) => gu.user) ?? []}
              />
            </div>
            {/* Wraps, so longer languages never cut a button off */}
            <div className="mb-4 flex flex-wrap justify-center gap-2 px-2 pb-4">
              <Link href={`/add?groupId=${groupId}`}>
                <Button size="sm" className="gap-1 text-sm lg:w-[180px]">
                  {t('nav.add_expense')}
                </Button>
              </Link>
              {groupDetailQuery.data ? (
                <GroupSettleUp
                  groupId={groupId}
                  currentUser={user}
                  groupBalances={groupDetailQuery.data.groupBalances}
                  members={groupDetailQuery.data.groupUsers.map((gu) => gu.user)}
                />
              ) : null}
              <Button size="sm" className="gap-1 text-sm" variant="secondary">
                {groupDetailQuery.data ? (
                  <AddMembers
                    group={groupDetailQuery.data}
                    enableSendingInvites={enableSendingInvites}
                  >
                    <UserPlus className="h-4 w-4 text-muted-foreground" /> {t('group.add_members')}
                  </AddMembers>
                ) : null}
              </Button>
              <Button
                size="sm"
                className="gap-1 text-sm lg:w-[180px]"
                variant="secondary"
                onClick={inviteMembers}
              >
                {isInviteCopied ? (
                  <>
                    <Check className="h-4 w-4 text-muted-foreground" /> {t('group.copied')}
                  </>
                ) : (
                  <>
                    <Share className="h-4 w-4 text-muted-foreground" /> {t('group.invite')}
                  </>
                )}
              </Button>
            </div>
          </motion.div>
        )}
        {expensesQuery.data?.length ? (
          <ExpenseSearch
            key={expenseSearch.resetKey}
            onChange={expenseSearch.setFilter}
            options={expenseSearch.options}
            className="mb-2 px-2"
          />
        ) : null}
        {expenseSearch.isFiltering && !expenseSearch.filtered?.length ? (
          <NoMatchingExpenses onClear={expenseSearch.clear} />
        ) : null}
        {expenseSearch.filtered?.map((e, index, expenses) => {
          const youPaid = e.paidBy === user.id;
          const isSettlement = e.splitType === SplitType.SETTLEMENT;
          const receiver = isSettlement
            ? e.expenseParticipants.find((p) => p.userId !== e.paidBy)
            : undefined;
          const yourShare = getNetShareLabel(getNetForUser(e, user.id));

          return (
            <Fragment key={e.id}>
              {isNewMonth(e.expenseDate, expenses[index - 1]?.expenseDate) ? (
                <MonthHeader date={e.expenseDate} />
              ) : null}
              <Link
                href={`/groups/${groupId}/expenses/${e.id}`}
                className="flex items-center justify-between gap-2 px-2 py-2"
              >
                {/* min-w-0 lets a long "… and 2 others paid …" line wrap instead of overlapping */}
                <div className="flex min-w-0 items-center gap-4">
                  <DateColumn date={e.expenseDate} />
                  <div>
                    <CategoryIcon category={e.category} className="h-5 w-5 text-muted-foreground" />
                  </div>
                  <div>
                    {!isSettlement ? (
                      <p className="flex items-center gap-1 text-sm lg:text-base">
                        <span className="max-w-[180px] truncate lg:max-w-md">{e.name}</span>
                        {e.recurringId ? <RepeatIcon /> : null}
                      </p>
                    ) : null}
                    <p
                      className={`flex text-left ${isSettlement ? 'text-sm text-muted-foreground' : 'text-xs text-muted-foreground'}`}
                    >
                      <span className="text-[10px]">{isSettlement ? '  🎉  ' : null}</span>
                      {(() => {
                        const amount = `${e.currency} ${toSignedUIString(e.amount)}`;
                        const name = e.paidByUser.name ?? e.paidByUser.email;
                        if (!receiver) {
                          return (
                            translatePayersPaid(t, e.expenseParticipants, user.id, amount) ??
                            (youPaid
                              ? t('expense.you_paid', { amount })
                              : t('expense.user_paid', { name, amount }))
                          );
                        }
                        if (youPaid) {
                          return t('group.you_paid_to', {
                            receiver: receiver.user.name ?? receiver.user.email,
                            amount,
                          });
                        }
                        return receiver.userId === user.id
                          ? t('group.user_paid_you', { name, amount })
                          : t('group.user_paid_to', {
                              name,
                              receiver: receiver.user.name ?? receiver.user.email,
                              amount,
                            });
                      })()}{' '}
                    </p>
                  </div>
                </div>
                {isSettlement ? null : (
                  <div className="min-w-10 shrink-0">
                    <div className={`text-right text-xs ${SHARE_TONE_CLASS[yourShare.tone]}`}>
                      {t(`share.${yourShare.kind}`)}
                    </div>
                    <div className={`text-right ${SHARE_TONE_CLASS[yourShare.tone]}`}>
                      <span className="font-light ">{e.currency}</span>{' '}
                      {toUIString(yourShare.amount)}
                    </div>
                  </div>
                )}
              </Link>
            </Fragment>
          );
        })}
        {expensesQuery.data?.length === 0 &&
        !groupDetailQuery.isLoading &&
        groupDetailQuery.data?.groupUsers.length !== 1 ? (
          <div className="mt-20 flex flex-col items-center justify-center ">
            <Image
              src="/add_expense.svg"
              alt={t('group.empty_alt')}
              width={200}
              height={200}
              className="mb-4"
            />
          </div>
        ) : null}
      </MainLayout>
    </>
  );
};

BalancePage.auth = true;

export default BalancePage;

export async function getServerSideProps() {
  return {
    props: {
      enableSendingInvites: env.ENABLE_SENDING_INVITES,
    },
  };
}
