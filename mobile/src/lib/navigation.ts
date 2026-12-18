import { type Href, router, usePreventRemove } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { usePane } from '@/components/twoPane/paneContext';
import { setPaneGuard, usePaneStore } from '@/store/paneStore';

import { confirmAction } from './dialogs';

/** Closes the screen, or opens `fallback` if nothing is under it (it was opened from a link). */
export const goBackOr = (fallback: Href = '/balances') => {
  if (router.canGoBack()) {
    router.back();
    return;
  }

  router.replace(fallback);
};

/**
 * Asks before a form with unsaved changes is closed by a swipe, the Android back button or Cancel.
 * Call the returned `allowClose` right before closing the screen yourself, e.g. after saving.
 */
export const useConfirmDiscard = (isDirty: boolean, title?: string) => {
  const { t } = useTranslation();
  const [isClosing, setIsClosing] = useState(false);
  // In a right pane (two panes) the form isn't a route: the pane asks before it goes away.
  const pane = usePane();
  const removeGuard = useRef<() => void>(undefined);

  const confirm = useCallback(
    (proceed: () => void) =>
      confirmAction({
        title: title ?? t('common.discard_title'),
        message: t('common.discard_message'),
        confirmLabel: t('common.discard'),
        cancelLabel: t('common.keep_editing'),
        destructive: true,
        onConfirm: () => {
          setIsClosing(true);
          proceed();
        },
      }),
    [t, title],
  );

  // Moving into a right pane (the window widened): the form goes along, nothing is lost.
  const moving = usePaneStore((state) => state.moving);
  const disablePrevention = usePreventRemove(
    isDirty && !isClosing && !pane && !moving,
    ({ repeat }) => confirm(repeat),
  );

  useEffect(() => {
    if (!pane || !isDirty || isClosing) return;
    removeGuard.current = setPaneGuard(pane.tab, confirm);
    return removeGuard.current;
  }, [pane, isDirty, isClosing, confirm]);

  return useCallback(() => {
    setIsClosing(true);
    disablePrevention();
    removeGuard.current?.();
  }, [disablePrevention]);
};
