import { emptyCopy } from '@/i18n/empty';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import React, { useEffect, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  type TextInputInstance,
  View,
} from 'react-native';
import { create } from 'zustand';

import { AddExpenseForm } from '@/components/add-expense/AddExpenseForm';
import { getFormSnapshot } from '@/components/add-expense/formChanges';
import { useSaveExpense } from '@/components/add-expense/useSaveExpense';
import { usePaneInsets } from '@/components/twoPane/paneInsets';
import { usePaneNavigation } from '@/components/twoPane/paneNavigation';
import { PaneTitle } from '@/components/twoPane/paneToolbar';
import { FoldedPlaceholder, useFoldIntoPane } from '@/components/twoPane/TwoPaneSync';
import { EmptyState, ModalHeader, Spinner, Text, toast } from '@/components/ui';
import { api } from '@/lib/api';
import { useConfirmDiscard } from '@/lib/navigation';
import { isTwoPaneNow } from '@/lib/twoPane';
import { getEditFormState, isCurrentForm, useAddExpenseStore } from '@/store/addExpenseStore';
import { type AddParams, isMovingLayouts, movedForm } from '@/store/paneStore';
import { colors, spacing } from '@/theme/tokens';

// Refetching these would re-seed the form and wipe what the user entered, e.g. after switching apps.
const SEED_QUERY_OPTIONS = { refetchOnWindowFocus: false, refetchOnReconnect: false } as const;

type SeedKey = 'group' | 'friend' | 'expense';

/**
 * One add or edit form: the screen that opened it, the generation it belongs to, which requested
 * seeds have loaded, and the form once they all have (to tell whether it was changed).
 */
type FormSeeds = {
  owner: string;
  formKey: string;
  generation: number;
  seeded?: string;
} & Record<SeedKey, boolean>;

/** The open form's seeds. Kept outside React state: seeding syncs it with the form store. */
const useFormSeeds = create<{ form: FormSeeds | null }>()(() => ({ form: null }));
const withSeededSnapshot = (form: FormSeeds | null) =>
  form && form.group && form.friend && form.expense && undefined === form.seeded
    ? { ...form, seeded: getFormSnapshot(useAddExpenseStore.getState()) }
    : form;
const setForm = (update: (current: FormSeeds | null) => FormSeeds | null) =>
  useFormSeeds.setState((state) => ({ form: withSeededSnapshot(update(state.form)) }));

/**
 * Add/edit expense modal. Params match the web's /add: `friendId` or `groupId` to preselect who
 * it's with, `expenseId` to edit. Seeding follows the web's src/pages/add.tsx: each requested seed
 * is applied once, to the form it was requested for.
 */
export const AddExpense: React.FC<{ params: AddParams }> = ({ params }) => {
  const { t } = useTranslation();
  const { t: shortcutText } = useTranslation('shortcuts');
  const utils = api.useUtils();
  const pane = usePaneNavigation();
  const { inPane } = pane;
  const paneInsets = usePaneInsets();
  const groupId = parseInt(params.groupId ?? '', 10) || 0;
  const friendId = parseInt(params.friendId ?? '', 10) || 0;
  const expenseId = params.expenseId || undefined;
  const formKey = [expenseId, params.groupId, params.friendId]
    .map((value) => value ?? '')
    .join('|');

  const { setCurrentUser, selectGroup, setParticipants, resetState } = useAddExpenseStore(
    (s) => s.actions,
  );
  const currentUser = useAddExpenseStore((s) => s.currentUser);
  // Under the title in an iPad pane: who it's with.
  const withWhom = useAddExpenseStore(
    (s) =>
      s.group?.name ??
      s.participants
        .filter((person) => person.id !== s.currentUser?.id)
        .map((person) => person.name ?? person.email ?? '')
        .join(', '),
  );
  const meQuery = api.user.me.useQuery(undefined, SEED_QUERY_OPTIONS);
  const me = meQuery.data;
  const shortcut = !!params.shortcut;
  const wrongAccount = shortcut && params.shortcut !== String(me?.id);

  // Another add screen can mount before this one unmounts, e.g. "Add new" after an error.
  const owner = useId();
  const form = useFormSeeds((state) => state.form);
  const isCurrentKey = form?.owner === owner && form.formKey === formKey;
  const isFormReady = !!form && isCurrentKey && form.group && form.friend && form.expense;

  // Start from a clean form for every add or edit form, once we know who is adding it.
  useEffect(() => {
    if (!me) {
      return;
    }

    // The same form moving between the right pane and a pushed screen (the window changed
    // between one and two panes): take it over as it is.
    const moving = useFormSeeds.getState().form;
    if (isMovingLayouts() && moving && moving.owner !== owner && moving.formKey === formKey) {
      setForm(() => ({ ...moving, owner }));
      movedForm();
      return;
    }

    setCurrentUser({
      id: me.id,
      currency: me.currency,
      emailVerified: null,
      deletedAt: null,
      createdAt: null,
      name: me.name ?? null,
      email: me.email ?? null,
      image: me.image ?? null,
    });
    resetState();
    setForm(() => ({
      owner,
      formKey,
      generation: useAddExpenseStore.getState().formGeneration,
      group: !groupId,
      friend: !friendId,
      expense: !expenseId,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formKey, me?.id]);

  useEffect(
    () => () => {
      // Moving to the other layout (a right pane closes as soon as the window narrows): the
      // form's new screen takes it over.
      const moving = isMovingLayouts() || (inPane && !isTwoPaneNow());
      if (useFormSeeds.getState().form?.owner !== owner || moving) {
        return;
      }

      resetState();
      setForm(() => null);
    },
    [owner, resetState, inPane],
  );

  const canSeed = (key: SeedKey) =>
    !!form && isCurrentKey && !form[key] && isCurrentForm(form.generation) && !!currentUser;
  const markSeeded = (key: SeedKey) =>
    setForm((current) =>
      current?.owner === owner && current.formKey === formKey
        ? { ...current, [key]: true }
        : current,
    );

  // Never seed from a cached target. A pin can outlive membership or the account.
  const targetOptions = shortcut
    ? { ...SEED_QUERY_OPTIONS, staleTime: 0, retry: false }
    : SEED_QUERY_OPTIONS;
  const groupQuery = api.group.getGroupDetails.useQuery(
    { groupId },
    { enabled: !!groupId && !wrongAccount, ...targetOptions },
  );
  const friendQuery = api.user.getFriend.useQuery(
    { friendId, shortcut: shortcut || undefined },
    { enabled: !!friendId && !wrongAccount, ...targetOptions },
  );
  const expenseQuery = api.user.getExpenseDetails.useQuery(
    { expenseId: expenseId ?? '' },
    { enabled: !!expenseId, ...SEED_QUERY_OPTIONS },
  );

  const target = groupId ? groupQuery : friendQuery;
  const checked = target.isFetchedAfterMount && !target.isFetching;
  const unavailable =
    shortcut &&
    (wrongAccount ||
      (checked &&
        ('FORBIDDEN' === target.error?.data?.code ||
          'NOT_FOUND' === target.error?.data?.code ||
          null === target.data ||
          !!groupQuery.data?.archivedAt ||
          !!friendQuery.data?.deletedAt)));

  const canSeedTarget = !shortcut || (checked && !unavailable && !target.isError);
  const awaitingTarget = isCurrentKey && (!form.friend || !form.group);

  useEffect(() => {
    if (!me || !unavailable || !(awaitingTarget || (isCurrentKey && wrongAccount))) return;
    const notice = emptyCopy(t, 'shortcut-gone');
    toast.error(`${notice.title}\n${notice.line}`);
    void utils.user.getRecentExpenseTargets.invalidate();
    pane.replace({ kind: 'add', params: {} });
  }, [me, unavailable, awaitingTarget, isCurrentKey, wrongAccount, t, utils, pane]);

  const hasSeedError =
    meQuery.isError ||
    (!!groupId && (groupQuery.isError || null === groupQuery.data)) ||
    (!!friendId && (friendQuery.isError || null === friendQuery.data)) ||
    (!!expenseId && expenseQuery.isError);

  useEffect(() => {
    const group = groupQuery.data;
    if (!canSeedTarget || !canSeed('group') || !currentUser || group?.id !== groupId) {
      return;
    }

    selectGroup(
      group,
      group.groupUsers.map((groupUser) => groupUser.user),
    );
    useAddExpenseStore.setState({ showFriends: false });
    markSeeded('group');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, groupQuery.data, currentUser, canSeedTarget]);

  useEffect(() => {
    const friend = friendQuery.data;
    if (!canSeedTarget || !canSeed('friend') || !currentUser || friend?.id !== friendId) {
      return;
    }

    setParticipants([currentUser, friend]);
    useAddExpenseStore.setState({ showFriends: false });
    markSeeded('friend');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, friendQuery.data, currentUser, canSeedTarget]);

  useEffect(() => {
    const expense = expenseQuery.data;
    if (!canSeed('expense') || !expense || expense.id !== expenseId) {
      return;
    }

    useAddExpenseStore.setState(getEditFormState(expense));
    markSeeded('expense');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, expenseQuery.data, currentUser]);

  const isReady = !!currentUser && isFormReady;
  const snapshot = useAddExpenseStore(getFormSnapshot);
  const allowClose = useConfirmDiscard(
    isReady && snapshot !== form?.seeded,
    shortcutText('discard'),
  );
  const amountRef = useRef<TextInputInstance>(null);
  const descriptionRef = useRef<TextInputInstance>(null);
  const { save, isSaving, isAmountTooLarge } = useSaveExpense(expenseId, allowClose, (field) => {
    if ('amount' === field) {
      amountRef.current?.focus();
    } else if ('description' === field) {
      descriptionRef.current?.focus();
    }
  });

  const title = expenseId ? t('expense.edit_title') : t('expense.add_title');
  // Android's header is opaque, so only iOS content starts under it. In a right pane (two panes)
  // the form starts at the pane's top, under its own title.
  const headerHeight = useHeaderHeight();
  const headerInset = pane.inPane ? paneInsets.top : 'ios' === Platform.OS ? headerHeight : 0;

  const content = (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingTop: headerInset + spacing[2] }]}
      scrollIndicatorInsets={{ top: headerInset }}
      // Scrolls under the transparent header, and above the keyboard. The inset is set by hand:
      // the header turns transparent after the screen mounts (see below), and the automatic
      // inset would then leave the form scrolled down by the header's height.
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
    >
      {pane.inPane && !pane.row ? (
        <Text variant="headline" align="center" accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
      ) : null}
      {isReady ? (
        <AddExpenseForm
          expenseId={expenseId}
          isAmountTooLarge={isAmountTooLarge}
          amountRef={amountRef}
          descriptionRef={descriptionRef}
        />
      ) : hasSeedError ? (
        <EmptyState id="form-error" onAction={() => pane.replace({ kind: 'add', params: {} })} />
      ) : (
        <View style={styles.loading}>
          <Spinner size="large" />
        </View>
      )}
    </ScrollView>
  );

  return (
    <>
      {'android' === Platform.OS ? (
        // Edge to edge, the window doesn't resize for the keyboard. iOS insets the scroll view.
        <KeyboardAvoidingView style={styles.fill} behavior="padding">
          {content}
        </KeyboardAvoidingView>
      ) : (
        content
      )}
      {pane.inPane ? null : <Stack.Screen options={{ title, headerShadowVisible: false }} />}
      <PaneTitle label={title} subtitle={withWhom || undefined} />
      <ModalHeader
        onCancel={pane.close}
        confirm={
          isReady
            ? {
                label: t('expense.save'),
                // Always tappable: Save explains what's missing instead of greying out.
                onPress: save,
                loading: isSaving,
              }
            : undefined
        }
      />
    </>
  );
};

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  screen: {
    flex: 1,
    backgroundColor: colors.groupedBackground,
  },
  content: {
    flexGrow: 1,
    paddingBottom: spacing[8],
  },
  loading: {
    alignItems: 'center',
    paddingTop: spacing[12] * 2,
  },
  title: {
    marginBottom: spacing[2],
  },
});

/** The route: params match the web's /add. */
const AddExpenseRoute = () => {
  const params = useLocalSearchParams<AddParams>();
  const entry = { kind: 'add', params } as const;
  const folded = useFoldIntoPane(entry);
  return folded ? <FoldedPlaceholder /> : <AddExpense params={params} />;
};

export default AddExpenseRoute;
