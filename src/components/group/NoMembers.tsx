import { type Group, type GroupUser } from '@prisma/client';
import { Check, QrCode, Share, UserPlus } from 'lucide-react';
import React from 'react';
import { useTranslation } from 'react-i18next';

import { EmptyState } from '~/components/EmptyState';
import { Button } from '~/components/ui/button';

import AddMembers from './AddMembers';
import { InviteQrCode } from './InviteQrCode';
import { useInviteLink } from './useInviteLink';

/** A group with only you in it and no expenses: ways to bring in the second person. */
const NoMembers: React.FC<{
  group: Group & { groupUsers: Array<GroupUser> };
  enableSendingInvites: boolean;
}> = ({ group, enableSendingInvites }) => {
  const { t } = useTranslation();
  const { shareInvite, isCopied } = useInviteLink(group);

  return (
    <EmptyState id="group-alone">
      <div className="mt-3 flex w-full max-w-64 flex-col gap-2">
        <Button className="gap-2 rounded-full" onClick={() => void shareInvite()}>
          {isCopied ? <Check className="h-4 w-4" /> : <Share className="h-4 w-4" />}
          {t(isCopied ? 'group.copied' : 'group.share_invite_link')}
        </Button>
        <InviteQrCode group={group}>
          <Button variant="secondary" className="gap-2 rounded-full">
            <QrCode className="h-4 w-4 text-muted-foreground" />
            {t('group.show_qr')}
          </Button>
        </InviteQrCode>
        <AddMembers group={group} enableSendingInvites={enableSendingInvites}>
          <Button variant="secondary" className="gap-2 rounded-full">
            <UserPlus className="h-4 w-4 text-muted-foreground" />
            {t('group.add_by_email')}
          </Button>
        </AddMembers>
      </div>
    </EmptyState>
  );
};

export default NoMembers;
