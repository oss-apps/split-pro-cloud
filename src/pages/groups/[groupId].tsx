import { EmptyState } from '~/components/EmptyState';
import { emptyCopy } from '~/utils/emptyStates';
import Head from 'next/head';
import MainLayout from '~/components/Layout/MainLayout';
import { GroupAppearance, GroupCover } from '~/components/group/GroupPicture';
import clsx from 'clsx';
import { Button } from '~/components/ui/button';
import { SplitType } from '@prisma/client';
import { type RouterOutputs, api, PREFETCH } from '~/utils/api';
import { useRouter } from 'next/router';
import {
  Check,
  ChevronLeft,
  DoorOpen,
  Share,
  Archive,
  ArchiveRestore,
  UserPlus,
  Info,
  BarChartHorizontal,
} from 'lucide-react';
import { AppDrawer } from '~/components/ui/drawer';
import { UserAvatar } from '~/components/ui/avatar';
import NoMembers from '~/components/group/NoMembers';
import AddMembers from '~/components/group/AddMembers';
import { translatePayersPaid } from '~/utils/payerText';
import { toSignedUIString, toUIString } from '~/utils/numbers';
import { SHARE_TONE_CLASS, getNetForUser, getNetShareLabel } from '~/utils/expenseLabels';
import Link from 'next/link';
import { LongList } from '~/components/ui/long-list';
import { RowList } from '~/components/ui/row-list';
import { CategoryIcon } from '~/components/ui/categoryIcons';
import { useAppConfig } from '~/hooks/useAppConfig';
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
import { ExpenseSearch, useExpenseSearch } from '~/components/Expense/ExpenseSearch';

const BalancePage: NextPageWithUser = ({ user }) => {
  const enableSendingInvites = !!useAppConfig().data?.invitesEnabled;
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const groupId = parseInt(router.query.groupId as string);

  const groupDetailQuery = api.group.getGroupDetails.useQuery({ groupId });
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
  const [infoOpen, setInfoOpen] = useState(false);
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
            <p className="text-lg">{t('nav.groups')}</p>
          </div>
        }
        actions={
          <div className="flex gap-2">
            <Link href={`/groups/${groupId}/stats`} aria-label={t('group.statistics')}>
              <BarChartHorizontal className="h-6 w-6" />
            </Link>
            <AppDrawer
              title={t('group.info')}
              open={infoOpen}
              onOpenChange={setInfoOpen}
              trigger={<Info className="h-6 w-6" />}
              className="h-[85vh]"
            >
              {groupDetailQuery.data && !isArchived && (
                <GroupAppearance group={groupDetailQuery.data} />
              )}
              <div>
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
              <GroupRecurringRules groupId={groupId} archived={isArchived} />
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
      >
        {groupDetailQuery.data && (
          <GroupCover
            key={groupId}
            group={groupDetailQuery.data}
            onInfo={() => setInfoOpen(true)}
          />
        )}
        {!groupDetailQuery.data &&
        (groupDetailQuery.isPaused || groupDetailQuery.isError || groupDetailQuery.isSuccess) ? (
          groupDetailQuery.isSuccess || groupDetailQuery.error?.data?.code === 'NOT_FOUND' ? (
            <EmptyState id="group-missing" onAction={() => void router.push('/groups')} />
          ) : (
            <EmptyState
              id={groupDetailQuery.isPaused ? 'offline' : 'group-error'}
              onAction={() => void groupDetailQuery.refetch()}
            />
          )
        ) : groupDetailQuery.isLoading ? null : isArchived ? (
          expensesQuery.data?.length === 0 ? (
            <EmptyState
              id="group-archived-empty"
              onAction={onGroupUnarchive}
              disabled={unarchiveGroupMutation.isLoading}
            />
          ) : (
            <div className="mb-4 flex flex-col items-center gap-3 px-4 pb-4 text-center">
              <p className="text-sm text-muted-foreground">
                {emptyCopy(t, 'group-archived').title}
                <br />
                {emptyCopy(t, 'group-archived').line}
              </p>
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
          )
        ) : groupDetailQuery.data?.groupUsers.length === 1 && expensesQuery.data?.length === 0 ? (
          <NoMembers group={groupDetailQuery.data} enableSendingInvites={enableSendingInvites} />
        ) : (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            <div className="mb-4 px-4">
              {!!expensesQuery.data?.length &&
              !expenseSearch.isFiltering &&
              groupDetailQuery.data?.groupBalances.every(
                (b) => b.userId !== user.id || !b.amount,
              ) ? (
                <EmptyState compact id="group-clear" />
              ) : null}
              <GroupMyBalance
                userId={user.id}
                groupBalances={groupDetailQuery.data?.groupBalances ?? []}
                users={groupDetailQuery.data?.groupUsers.map((gu) => gu.user) ?? []}
              />
            </div>
            {/* Wraps, so longer languages never cut a button off */}
            <div className="mb-4 flex flex-wrap justify-center gap-2 px-2 pb-4">
              {expensesQuery.data?.length !== 0 && (
                <Link href={`/add?groupId=${groupId}`}>
                  <Button size="sm" className="gap-1 text-sm lg:w-[180px]">
                    {t('nav.add_expense')}
                  </Button>
                </Link>
              )}
              {groupDetailQuery.data ? (
                <GroupSettleUp
                  key={groupId}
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
          <EmptyState id="group-search" onAction={expenseSearch.clear} />
        ) : null}
        <LongList key={expenseSearch.listKey} items={expenseSearch.filtered ?? []}>
          {(e, index, expenses) => {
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
                      <CategoryIcon
                        category={e.category}
                        className="h-5 w-5 text-muted-foreground"
                      />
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
          }}
        </LongList>
        {groupDetailQuery.data &&
        !expensesQuery.data &&
        (expensesQuery.isError || expensesQuery.isPaused) ? (
          <EmptyState
            id={expensesQuery.isPaused ? 'offline' : 'group-expenses-error'}
            onAction={() => void expensesQuery.refetch()}
          />
        ) : !isArchived &&
          expensesQuery.data?.length === 0 &&
          groupDetailQuery.data &&
          groupDetailQuery.data.groupUsers.length !== 1 ? (
          <EmptyState id="group-new" onAction={() => void router.push(`/add?groupId=${groupId}`)} />
        ) : null}
      </MainLayout>
    </>
  );
};

BalancePage.auth = true;

BalancePage.prefetch = (utils, path) => {
  const groupId = parseInt(path[2]!);
  if (groupId) {
    void utils.group.getGroupDetails.prefetch({ groupId }, PREFETCH);
    void utils.group.getExpenses.prefetch({ groupId }, PREFETCH);
  }
};

export default BalancePage;
