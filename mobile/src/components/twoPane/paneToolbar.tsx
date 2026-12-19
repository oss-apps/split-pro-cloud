import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';

import { type PaneEntry, type PaneTab } from '@/store/paneStore';

import {
  PaneContext,
  type PaneItem,
  type PanePlacement,
  type PaneToolbar,
  usePane,
} from './paneContext';

/** What a button's look depends on (its handlers can change on every render). */
const signatureOf = (actions: PaneItem[]) =>
  JSON.stringify(
    actions.map(({ label, icon, sideIcon, disabled, loading, variant, menu, subtitle, person }) => [
      label,
      icon?.ios,
      sideIcon?.ios,
      disabled,
      loading,
      variant,
      menu?.map((item) => [item.label, item.icon?.ios, item.destructive, item.disabled]),
      subtitle,
      person && [person.id, person.name, person.email, person.image],
    ]),
  );

type Registered = { placement: PanePlacement; actions: PaneItem[]; order: number };

/**
 * Collects the header buttons of what a right pane shows. Returns them with handlers that call
 * the latest ones, so the bar only updates when a button's look changes.
 */
export const usePaneToolbar = () => {
  const registered = useRef(new Map<string, Registered>());
  const order = useRef(0);
  const [bar, setBar] = useState<{
    signature: string;
    left: PaneItem[];
    right: PaneItem[];
    title: PaneItem[];
  }>({ signature: '', left: [], right: [], title: [] });

  const recompute = useCallback(() => {
    const entries = [...registered.current.entries()].sort(([, a], [, b]) => a.order - b.order);
    const signature = JSON.stringify(
      entries.map(([id, entry]) => [id, entry.placement, signatureOf(entry.actions)]),
    );
    const latest = (id: string, index: number) => registered.current.get(id)?.actions[index];
    const wrap = (id: string, index: number, action: PaneItem): PaneItem => ({
      ...action,
      onPress: action.onPress ? () => latest(id, index)?.onPress?.() : undefined,
      menu: action.menu?.map((item, itemIndex) => ({
        ...item,
        onPress: () => latest(id, index)?.menu?.[itemIndex]?.onPress(),
      })),
    });
    const of = (placement: PanePlacement) =>
      entries
        .filter(([, entry]) => entry.placement === placement)
        .flatMap(([id, entry]) => entry.actions.map((action, index) => wrap(id, index, action)));
    setBar((old) =>
      old.signature === signature
        ? old
        : { signature, left: of('left'), right: of('right'), title: of('title') },
    );
  }, []);

  const toolbar = useMemo<PaneToolbar>(
    () => ({
      set: (id, placement, actions) => {
        const previous = registered.current.get(id);
        registered.current.set(id, {
          placement,
          actions,
          order: previous?.order ?? ++order.current,
        });
        recompute();
      },
      remove: (id) => {
        registered.current.delete(id);
        recompute();
      },
    }),
    [recompute],
  );

  const actions = useMemo(() => ({ left: bar.left, right: bar.right, title: bar.title }), [bar]);
  return { toolbar, actions };
};

/** Marks its children as a right pane's content. */
export const PaneProvider: React.FC<{
  tab: PaneTab;
  entry: PaneEntry;
  toolbar: PaneToolbar;
  row: boolean;
  wide: boolean;
  children: React.ReactNode;
}> = ({ tab, entry, toolbar, row, wide, children }) => {
  const value = useMemo(
    () => ({ tab, entry, toolbar, row, wide }),
    [tab, entry, toolbar, row, wide],
  );
  return <PaneContext.Provider value={value}>{children}</PaneContext.Provider>;
};

/** The toolbar of a pane screen that's covered by another: its buttons don't show. */
export const HIDDEN_TOOLBAR: PaneToolbar = { set: () => undefined, remove: () => undefined };

/** `HeaderActions` inside a right pane: hands the buttons to the two-pane screen. */
export const PaneToolbarItems: React.FC<{
  toolbar: PaneToolbar;
  placement: PanePlacement;
  actions: PaneItem[];
}> = ({ toolbar, placement, actions }) => {
  const id = useId();
  // Every render: handlers change; the bar only re-renders when the buttons' look does.
  useEffect(() => toolbar.set(id, placement, actions));
  useEffect(() => () => toolbar.remove(id), [id, toolbar]);
  return null;
};

/**
 * The title of a pane's top row (iPad): text with an optional subtitle, or a person's name pill
 * (`person`), with an optional menu. Nothing elsewhere: the screen shows its title itself.
 */
export const PaneTitle: React.FC<PaneItem> = (title) => {
  const pane = usePane();
  if (!pane?.row) return null;
  return <PaneToolbarItems toolbar={pane.toolbar} placement="title" actions={[title]} />;
};
