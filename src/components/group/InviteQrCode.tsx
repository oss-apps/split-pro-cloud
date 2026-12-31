import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { AppDrawer } from '~/components/ui/drawer';
import { qrCode } from '~/utils/qrCode';

import { getInviteLink } from './useInviteLink';

const QrCode: React.FC<{ publicId: string }> = ({ publicId }) => {
  const { t } = useTranslation();
  const { size, path } = useMemo(() => qrCode(getInviteLink(publicId)), [publicId]);

  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={t('group.scan_to_join')}
      shapeRendering="crispEdges"
      className="w-full max-w-64 rounded-2xl border bg-white text-black"
    >
      <path d={path} fill="currentColor" />
    </svg>
  );
};

/** The group's invite link as a QR code, for people in the same room. */
export const InviteQrCode: React.FC<{
  group: { name: string; publicId: string };
  /** The button that opens it. */
  children: React.ReactNode;
}> = ({ group, children }) => {
  const { t } = useTranslation();

  return (
    <AppDrawer
      trigger={children}
      title={t('group.scan_to_join')}
      leftAction={t('common.close')}
      className=""
    >
      <div className="flex flex-col items-center gap-4 pb-6 pt-2 text-center">
        <QrCode publicId={group.publicId} />
        <div className="max-w-full">
          <p className="break-words text-lg font-semibold">{group.name}</p>
          <p className="mx-auto mt-1 max-w-xs text-sm text-muted-foreground">
            {t('group.qr_hint')}
          </p>
        </div>
      </div>
    </AppDrawer>
  );
};
