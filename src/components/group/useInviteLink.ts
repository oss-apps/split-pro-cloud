import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { useDevicePlatform } from '~/components/AppDownload';

export const getInviteLink = (publicId: string) =>
  `${window.location.origin}/join-group?groupId=${encodeURIComponent(publicId)}`;

/** Shares a group's invite link: the share sheet on phones, else copies it. */
export const useInviteLink = (group: { name: string; publicId: string } | null | undefined) => {
  const { t } = useTranslation();
  const platform = useDevicePlatform();
  const [isCopied, setIsCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = useCallback(
    async (url: string) => {
      try {
        await navigator.clipboard.writeText(url);
      } catch {
        toast.error(t('common.something_went_wrong_short'));
        return;
      }
      setIsCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setIsCopied(false), 2000);
    },
    [t],
  );

  const shareInvite = useCallback(async () => {
    if (!group) {
      return;
    }

    const url = getInviteLink(group.publicId);
    if ('desktop' === platform || !('share' in navigator)) {
      await copy(url);
      return;
    }

    try {
      await navigator.share({
        title: t('group.invite_title', { name: group.name }),
        text: t('group.invite_text'),
        url,
      });
    } catch (error) {
      // They closed the share sheet
      if (error instanceof Error && 'AbortError' === error.name) {
        return;
      }
      await copy(url);
    }
  }, [copy, group, platform, t]);

  return { shareInvite, isCopied };
};
