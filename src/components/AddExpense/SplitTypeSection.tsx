import {
  type Participant,
  formatSplitShare,
  getRemainingPercentage,
  isPendingInvite,
  isSplitWaitingForInvite,
  useAddExpenseStore,
} from '~/store/addStore';
import { SPLIT_WAITING_MESSAGE } from '~/utils/defaultSplit';
import { AppDrawer, Drawer, DrawerClose } from '../ui/drawer';
import { UserAvatar } from '../ui/avatar';
import { BarChart2, Check, DollarSign, Equal, Percent, Plus, X } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import { Input } from '../ui/input';
import { useState } from 'react';
import { SplitType } from '@prisma/client';
import { toFixedNumber, toInteger, toSignedUIString } from '~/utils/numbers';
import { translateMessage } from '~/utils/i18nMessages';
import { useTranslation } from 'react-i18next';

export const SplitTypeSection: React.FC = () => {
  const { t } = useTranslation();
  const paidBy = useAddExpenseStore((s) => s.paidBy);
  const participants = useAddExpenseStore((s) => s.participants);
  const currentUser = useAddExpenseStore((s) => s.currentUser);
  const canSplitScreenClosed = useAddExpenseStore((s) => s.canSplitScreenClosed);
  const splitType = useAddExpenseStore((s) => s.splitType);
  const splitScreenOpen = useAddExpenseStore((s) => s.splitScreenOpen);

  const { setPaidBy, setSplitScreenOpen } = useAddExpenseStore((s) => s.actions);

  return (
    <div className="mt-4 flex items-center justify-center text-[16px] text-gray-400">
      <p className="text-[16px]">{t('split.paid_by')} </p>
      <AppDrawer
        trigger={
          <p className="overflow-hidden text-ellipsis text-nowrap px-1.5 text-[16.5px] text-cyan-500 lg:max-w-48">
            {
              (currentUser?.id === paidBy?.id
                ? t('split.you')
                : paidBy?.name ?? paidBy?.email
              )?.split(' ')[0]
            }
          </p>
        }
        title={t('split.paid_by')}
        className="h-[70vh]"
        shouldCloseOnAction
      >
        <div className="flex flex-col gap-6 overflow-auto">
          {participants.map((participant) => (
            <DrawerClose
              key={participant.id}
              className="flex items-center justify-between px-2 disabled:opacity-50"
              // An invited friend can't pay until the invite returns their account.
              disabled={isPendingInvite(participant)}
              onClick={() => setPaidBy(participant)}
            >
              <div className="flex items-center gap-1">
                <UserAvatar user={participant} size={30} />
                <p className="ml-4">{participant.name ?? participant.email ?? ''}</p>
                {isPendingInvite(participant) ? (
                  <p className="ml-2 text-xs text-gray-500">{t('split.invite_pending')}</p>
                ) : null}
              </div>
              {participant.id === paidBy?.id ? <Check className="h-6 w-6 text-cyan-500" /> : null}
            </DrawerClose>
          ))}
        </div>
      </AppDrawer>

      <p>{t('split.and')} </p>
      <AppDrawer
        trigger={
          <div className=" max-w-44 overflow-hidden text-ellipsis text-nowrap px-1.5 text-[16.5px] text-cyan-500 lg:max-w-60">
            {splitType === SplitType.EQUAL ? t('split.split_equally') : t('split.split_unequally')}
          </div>
        }
        title={t(`split.type.${splitType}`)}
        className="h-[85vh] lg:h-[70vh]"
        shouldCloseOnAction
        dismissible={false}
        actionTitle={t('common.save')}
        actionDisabled={!canSplitScreenClosed}
        open={splitScreenOpen}
        onOpenChange={(open) => setSplitScreenOpen(open)}
      >
        <SplitExpenseForm />
      </AppDrawer>
    </div>
  );
};

const SplitExpenseForm: React.FC = () => {
  const { t, i18n } = useTranslation();
  const splitType = useAddExpenseStore((s) => s.splitType);
  const isWaitingForInvite = useAddExpenseStore(isSplitWaitingForInvite);
  const { setSplitType } = useAddExpenseStore((s) => s.actions);

  return (
    <fieldset disabled={isWaitingForInvite} className="disabled:opacity-60">
      {isWaitingForInvite ? (
        <p className="mt-4 text-center text-sm text-gray-400">
          {translateMessage(t, SPLIT_WAITING_MESSAGE, i18n.language)}
        </p>
      ) : null}
      <Tabs
        value={splitType}
        className="mx-auto mt-5 w-full"
        onValueChange={(v) => setSplitType(v as SplitType)}
      >
        <TabsList className="w-full justify-between">
          <TabsTrigger className="text-xs" value={SplitType.EQUAL}>
            <Equal className="h-5 w-5" />
          </TabsTrigger>
          <TabsTrigger className="text-xs" value={SplitType.PERCENTAGE}>
            <Percent className="h-5 w-5" />
          </TabsTrigger>
          <TabsTrigger className="text-xs" value={SplitType.EXACT}>
            <DollarSign className="h-5 w-5" />
          </TabsTrigger>
          <TabsTrigger className="text-xs" value={SplitType.SHARE}>
            <BarChart2 className="h-5 w-5" />
          </TabsTrigger>
          <TabsTrigger className="text-xs" value={SplitType.ADJUSTMENT}>
            <Plus className="h-5 w-5" />
          </TabsTrigger>
        </TabsList>
        <TabsContent value={SplitType.EQUAL}>
          <SplitEqualSection />
        </TabsContent>
        <TabsContent value={SplitType.PERCENTAGE}>
          <SplitByPercentageSection />
        </TabsContent>
        <TabsContent value={SplitType.EXACT}>
          <SplitByAmountSection />
        </TabsContent>
        <TabsContent value={SplitType.SHARE}>
          <SplitByShareSection />
        </TabsContent>
        <TabsContent value={SplitType.ADJUSTMENT}>
          <SplitByAdjustmentSection />
        </TabsContent>
      </Tabs>
    </fieldset>
  );
};

const SplitEqualSection: React.FC = () => {
  const { t } = useTranslation();
  const participants = useAddExpenseStore((s) => s.participants);
  const currency = useAddExpenseStore((s) => s.currency);
  const amount = useAddExpenseStore((s) => s.amount);
  const canSplitScreenClosed = useAddExpenseStore((s) => s.canSplitScreenClosed);
  const { addOrUpdateParticipant } = useAddExpenseStore((s) => s.actions);

  const totalParticipants = participants.filter((p) => p.splitShare !== 0).length;

  const selectAll = () => {
    const allSelected = participants.every((p) => p.splitShare !== 0);
    participants.forEach((p) => {
      addOrUpdateParticipant({ ...p, splitShare: allSelected ? 0 : 1 });
    });
  };

  const allSelected = participants.every((p) => p.splitShare !== 0);

  return (
    <div className="relative mt-4 flex flex-col gap-6 px-2">
      <div className="flex items-center">
        <div className="mb-2 flex flex-grow justify-center">
          <div className={`${canSplitScreenClosed ? 'text-gray-300' : 'text-red-500'}`}>
            {t('split.per_person', {
              amount: `${currency} ${(amount / totalParticipants).toFixed(2)}`,
            })}
          </div>
        </div>
      </div>
      <div className="absolute right-0 top-0">
        <button
          className="flex items-center gap-1 whitespace-nowrap rounded-md border px-2 py-0.5"
          onClick={selectAll}
        >
          {allSelected ? <X className="h-4 w-4" /> : <Check className="h-4 w-4" />}
          <span className="text-sm">{t('split.all')}</span>
        </button>
      </div>
      {participants.map((p) => (
        <button
          key={p.id}
          className="flex items-center justify-between"
          onClick={() => addOrUpdateParticipant({ ...p, splitShare: p.splitShare === 0 ? 1 : 0 })}
        >
          <UserAndAmount user={p} currency={currency} />
          {p.splitShare !== 0 ? (
            <div>
              <Check className="h-6 w-6 text-cyan-500" />
            </div>
          ) : null}
        </button>
      ))}
    </div>
  );
};

const SplitByPercentageSection: React.FC = () => {
  const { t } = useTranslation();
  const participants = useAddExpenseStore((s) => s.participants);
  const { addOrUpdateParticipant } = useAddExpenseStore((s) => s.actions);
  const canSplitScreenClosed = useAddExpenseStore((s) => s.canSplitScreenClosed);
  const currency = useAddExpenseStore((s) => s.currency);

  const [splitShareValue, setSplitShareValue] = useState(
    participants.reduce(
      (acc, p) => {
        acc[p.id] = formatSplitShare(p.splitShare);
        return acc;
      },
      {} as Record<string, string | undefined>,
    ),
  );

  const handleSplitShareChange = (p: Participant, value: string) => {
    setSplitShareValue({ ...splitShareValue, [p.id]: value });
    if (value === '' || isNaN(parseFloat(value))) {
      addOrUpdateParticipant({ ...p, splitShare: 0 });
      return;
    }
    addOrUpdateParticipant({ ...p, splitShare: parseFloat(value) });
  };

  const remainingPercentage = getRemainingPercentage(participants);

  return (
    <div className="mt-4 flex flex-col gap-6 px-2">
      <div
        className={`mb-2 text-center ${canSplitScreenClosed ? 'text-gray-300' : 'text-red-500'} t`}
      >
        {t('split.remaining_percentage', { percentage: remainingPercentage })}
      </div>
      {participants.map((p) => (
        <div key={p.id} className="flex justify-between">
          <UserAndAmount user={p} currency={currency} />

          <div className="flex items-center gap-1">
            <Input
              type="number"
              value={splitShareValue[p.id]}
              inputMode="decimal"
              className=" w-16 text-lg"
              onChange={(e) => handleSplitShareChange(p, e.target.value)}
            />
            {'  '}%
          </div>
        </div>
      ))}
    </div>
  );
};

const SplitByAmountSection: React.FC = () => {
  const { t } = useTranslation();
  const participants = useAddExpenseStore((s) => s.participants);
  const currency = useAddExpenseStore((s) => s.currency);
  const amount = useAddExpenseStore((s) => s.amount);
  const { addOrUpdateParticipant } = useAddExpenseStore((s) => s.actions);
  const canSplitScreenClosed = useAddExpenseStore((s) => s.canSplitScreenClosed);

  const [splitShareValue, setSplitShareValue] = useState(
    participants.reduce(
      (acc, p) => {
        acc[p.id] = p.splitShare?.toString() ?? '';
        return acc;
      },
      {} as Record<string, string | undefined>,
    ),
  );

  const handleSplitShareChange = (p: Participant, value: string) => {
    setSplitShareValue({ ...splitShareValue, [p.id]: value });
    if (value === '' || isNaN(parseFloat(value))) {
      addOrUpdateParticipant({ ...p, splitShare: 0 });
      return;
    }
    const formattedValue = parseFloat(parseFloat(value).toFixed(2));
    addOrUpdateParticipant({ ...p, splitShare: formattedValue });
  };

  const totalSplitShare = participants.reduce((acc, p) => acc + (p.splitShare ?? 0), 0);

  // Shares are entered as positive amounts, also for a refund.
  const remainingAmount = toFixedNumber(toInteger(Math.abs(amount)) - toInteger(totalSplitShare));

  return (
    <div className="mt-4 flex flex-col gap-6 px-2">
      <div
        className={`mb-2 text-center ${canSplitScreenClosed ? 'text-gray-300' : 'text-red-500'} t`}
      >
        {t('split.remaining_amount', { amount: `${currency} ${remainingAmount}` })}
      </div>
      {participants.map((p) => (
        <div key={p.id} className="flex justify-between">
          <div className="flex items-center gap-2">
            <UserAvatar user={p} size={30} />
            {p.name ?? p.email}
          </div>
          <div className="flex items-center gap-1">
            <p className="text-xs">{currency}</p>
            <Input
              type="number"
              value={splitShareValue[p.id]}
              inputMode="decimal"
              className=" ml-2 w-16 text-lg"
              onChange={(e) => handleSplitShareChange(p, e.target.value)}
            />
          </div>
        </div>
      ))}
    </div>
  );
};

const SplitByShareSection: React.FC = () => {
  const { t } = useTranslation();
  const participants = useAddExpenseStore((s) => s.participants);
  const { addOrUpdateParticipant } = useAddExpenseStore((s) => s.actions);
  const currency = useAddExpenseStore((s) => s.currency);

  const [splitShareValue, setSplitShareValue] = useState(
    participants.reduce(
      (acc, p) => {
        acc[p.id] = formatSplitShare(p.splitShare);
        return acc;
      },
      {} as Record<string, string | undefined>,
    ),
  );

  const handleSplitShareChange = (p: Participant, value: string) => {
    setSplitShareValue({ ...splitShareValue, [p.id]: value });
    if (value === '' || isNaN(parseFloat(value))) {
      addOrUpdateParticipant({ ...p, splitShare: 0 });
      return;
    }
    addOrUpdateParticipant({ ...p, splitShare: parseFloat(value) });
  };

  const totalShare = participants.reduce((acc, p) => acc + (p.splitShare ?? 0), 0);

  return (
    <div className="mt-4 flex flex-col gap-6 px-2">
      <div className="mb-2 text-center text-gray-300">
        {t('split.total_shares', { shares: formatSplitShare(totalShare) })}
      </div>
      {participants.map((p) => (
        <div key={p.id} className="flex justify-between">
          <UserAndAmount user={p} currency={currency} />
          <div className="flex items-center gap-1">
            <Input
              type="number"
              value={splitShareValue[p.id]}
              inputMode="decimal"
              className=" ml-2 w-16 text-lg"
              onChange={(e) => handleSplitShareChange(p, e.target.value)}
            />
            <p className="text-xs">{t('split.shares')}</p>
          </div>
        </div>
      ))}
    </div>
  );
};

const SplitByAdjustmentSection: React.FC = () => {
  const { t } = useTranslation();
  const participants = useAddExpenseStore((s) => s.participants);
  const currency = useAddExpenseStore((s) => s.currency);
  const amount = useAddExpenseStore((s) => s.amount);
  const { addOrUpdateParticipant } = useAddExpenseStore((s) => s.actions);
  const canSplitScreenClosed = useAddExpenseStore((s) => s.canSplitScreenClosed);

  const [splitShareValue, setSplitShareValue] = useState(
    participants.reduce(
      (acc, p) => {
        acc[p.id] = formatSplitShare(p.splitShare);
        return acc;
      },
      {} as Record<string, string | undefined>,
    ),
  );

  const handleSplitShareChange = (p: Participant, value: string) => {
    setSplitShareValue({ ...splitShareValue, [p.id]: value });
    if (value === '' || isNaN(parseFloat(value))) {
      addOrUpdateParticipant({ ...p, splitShare: 0 });
      return;
    }
    // Adjustments are money: whole cents, like exact amounts.
    addOrUpdateParticipant({ ...p, splitShare: parseFloat(parseFloat(value).toFixed(2)) });
  };

  const remainingPercentage = toFixedNumber(
    toInteger(Math.abs(amount)) -
      toInteger(participants.reduce((acc, p) => acc + (p.splitShare ?? 0), 0)),
  );

  return (
    <div className="mt-4 flex flex-col gap-6 px-2">
      <div
        className={`mb-2 text-center ${canSplitScreenClosed ? 'text-gray-300' : 'text-red-500'} t`}
      >
        {' '}
        {t('split.remaining_to_split_equally', { amount: `${currency} ${remainingPercentage}` })}
      </div>
      {participants.map((p) => (
        <div key={p.id} className="flex justify-between">
          <UserAndAmount user={p} currency={currency} />
          <div className="flex items-center gap-1">
            <p className="text-xs">{currency}</p>

            <Input
              type="number"
              value={splitShareValue[p.id]}
              inputMode="decimal"
              className=" ml-2 w-16 text-lg"
              onChange={(e) => handleSplitShareChange(p, e.target.value)}
            />
          </div>
        </div>
      ))}
    </div>
  );
};

export const UserAndAmount: React.FC<{ user: Participant; currency: string }> = ({
  user,
  currency,
}) => {
  const paidBy = useAddExpenseStore((s) => s.paidBy);
  const amount = useAddExpenseStore((s) => s.amount);

  // What this person owes towards the expense, negative for a refund they get back.
  const share = (paidBy?.id === user.id ? amount : 0) - (user.amount ?? 0);

  return (
    <div className="flex items-center gap-2">
      <UserAvatar user={user} size={30} />
      <div className="flex flex-col items-start">
        <p>{user.name ?? user.email}</p>
        <p className="text-sm text-gray-400">
          {currency} {toSignedUIString(toInteger(share))}
        </p>
      </div>
    </div>
  );
};
