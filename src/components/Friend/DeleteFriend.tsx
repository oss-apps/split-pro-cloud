import React, { useState } from 'react';
import { Button } from '../ui/button';
import { Trash2 } from 'lucide-react';
import { api } from '~/utils/api';
import { useRouter } from 'next/router';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '../ui/alert-dialog';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';

export const DeleteFriend: React.FC<{
  friendId: number;
  disabled: boolean;
}> = ({ friendId, disabled }) => {
  const { t } = useTranslation();
  const router = useRouter();
  const [showTrigger, setShowTrigger] = useState(false);

  const deleteFriendMutation = api.user.deleteFriend.useMutation();
  const utils = api.useUtils();

  const onDeleteFriend = async () => {
    try {
      await deleteFriendMutation.mutateAsync({ friendId });
    } catch (e) {
      toast.error(t('friend.delete_failed'));
      return;
    }
    setShowTrigger(false);
    utils.user.getBalances.invalidate().catch(console.error);

    await router.replace(`/balances`);
  };

  return (
    <div>
      <AlertDialog
        open={showTrigger}
        onOpenChange={(status) => (status !== showTrigger ? setShowTrigger(status) : null)}
      >
        <AlertDialogTrigger asChild>
          <Button
            variant="ghost"
            className="h-11 w-full justify-start gap-3 px-3 text-destructive hover:bg-accent hover:text-destructive"
          >
            <Trash2 size={18} />
            {t('friend.remove')}
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent className="max-w-xs rounded-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>{disabled ? '' : t('common.are_you_sure')} </AlertDialogTitle>
            <AlertDialogDescription>
              {disabled ? t('friend.cannot_delete') : t('friend.delete_confirm')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            {!disabled ? (
              <Button
                size="sm"
                variant="destructive"
                onClick={onDeleteFriend}
                disabled={deleteFriendMutation.isLoading}
                loading={deleteFriendMutation.isLoading}
              >
                {t('common.delete')}
              </Button>
            ) : null}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
