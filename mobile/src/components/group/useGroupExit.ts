import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { type IconName, icons, toast } from '@/components/ui';
import { type RouterOutputs, api } from '@/lib/api';
import { confirmAction, showMessage } from '@/lib/dialogs';
import { haptics } from '@/lib/haptics';
import { paneActions } from '@/store/paneStore';

type GroupDetails = NonNullable<RouterOutputs['group']['getGroupDetails']>;

export interface GroupAction {
  label: string;
  icon: IconName;
  onPress: () => void;
  destructive: boolean;
}

/**
 * Archive (or unarchive) the group, and leave it, with the web's rules: any member can archive a
 * group once everyone is settled, and unarchive it anytime; others than its admin can leave once
 * they are settled. Groups are never deleted. Asks first with a native alert.
 */
export const useGroupExit = (group: GroupDetails | undefined, userId: number | undefined) => {
  const { t } = useTranslation();
  const utils = api.useUtils();
  const archiveMutation = api.group.archive.useMutation();
  const unarchiveMutation = api.group.unarchive.useMutation();
  const leaveGroupMutation = api.group.leaveGroup.useMutation();

  const isAdmin = !!group && group.userId === userId;
  const isArchived = !!group?.archivedAt;
  const balances = group?.groupBalances ?? [];
  const canArchive = !balances.some((balance) => 0 !== balance.amount);
  const canLeave = !balances.some((balance) => 0 !== balance.amount && balance.userId === userId);

  const invalidateLists = () => {
    void utils.group.getAllGroupsWithBalances.invalidate();
    void utils.group.getAllGroups.invalidate();
    void utils.user.invalidate();
  };

  const onGone = () => {
    invalidateLists();
    if (group) paneActions.forget((entry) => 'group' === entry.kind && entry.groupId === group.id);
    router.dismissTo('/groups');
  };

  const onError = (error: { message: string }) =>
    toast.error(error.message || t('common.something_went_wrong'));

  const confirmArchive = () => {
    if (!group) {
      return;
    }

    if (!canArchive) {
      showMessage(t('groups.archive_group'), t('groups.cannot_archive'), t('groups.ok'));
      return;
    }

    haptics.warning();
    confirmAction({
      title: t('groups.archive_confirm_title'),
      message: t('groups.archive_confirm'),
      confirmLabel: t('groups.archive'),
      cancelLabel: t('common.cancel'),
      onConfirm: () =>
        archiveMutation.mutate(
          { groupId: group.id },
          {
            onSuccess: () => {
              void utils.group.getGroupDetails.invalidate({ groupId: group.id });
              onGone();
            },
            onError,
          },
        ),
    });
  };

  const unarchive = () => {
    if (!group) {
      return;
    }

    unarchiveMutation.mutate(
      { groupId: group.id },
      {
        onSuccess: () => {
          invalidateLists();
          void utils.group.getGroupDetails.invalidate({ groupId: group.id });
        },
        onError,
      },
    );
  };

  const confirmLeave = () => {
    if (!group) {
      return;
    }

    if (!canLeave) {
      showMessage(t('groups.leave_group'), t('groups.cannot_leave'), t('groups.ok'));
      return;
    }

    haptics.warning();
    confirmAction({
      title: t('groups.confirm_title'),
      message: t('groups.cannot_be_reversed'),
      confirmLabel: t('groups.leave'),
      cancelLabel: t('common.cancel'),
      destructive: true,
      onConfirm: () =>
        leaveGroupMutation.mutate({ groupId: group.id }, { onSuccess: onGone, onError }),
    });
  };

  const archiveAction: GroupAction = isArchived
    ? {
        label: t('groups.unarchive_group'),
        icon: icons.unarchive,
        onPress: unarchive,
        destructive: false,
      }
    : {
        label: t('groups.archive_group'),
        icon: icons.archive,
        onPress: confirmArchive,
        destructive: false,
      };

  const leaveAction: GroupAction | null = isAdmin
    ? null
    : {
        label: t('groups.leave_group'),
        icon: icons.leave,
        onPress: confirmLeave,
        destructive: true,
      };

  return {
    isArchived,
    /** Every action, in menu order. */
    actions: [archiveAction, ...(leaveAction ? [leaveAction] : [])],
    unarchive,
    unarchiving: unarchiveMutation.isLoading,
    loading:
      archiveMutation.isLoading || unarchiveMutation.isLoading || leaveGroupMutation.isLoading,
  };
};
