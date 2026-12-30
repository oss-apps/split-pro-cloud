import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  type TextInputInstance,
  View,
} from 'react-native';

import { NOTE_LIMIT_MESSAGE, NOTE_MAX_LENGTH } from '~/lib/constants';

import { Avatar, Icon, Input, Section, Spinner, Text, icons, toast } from '@/components/ui';
import { type RouterOutputs, api } from '@/lib/api';
import { formatDateTime } from '@/lib/dates';
import { confirmAction } from '@/lib/dialogs';
import { haptics } from '@/lib/haptics';
import { getErrorMessage, runGuarded } from '@/lib/submitGuard';
import { useSubmitGuard } from '@/lib/useSubmitGuard';
import { colors, layout, spacing } from '@/theme/tokens';

type Expense = RouterOutputs['user']['getExpenseDetails'];

const AVATAR_SIZE = 36;

const useRefreshNotes = () => {
  const utils = api.useUtils();
  return () => utils.user.getExpenseDetails.invalidate();
};

/** A borderless icon button at the end of a row. */
const RowButton: React.FC<{
  icon: (typeof icons)[keyof typeof icons];
  label: string;
  color: 'tint' | 'secondaryLabel';
  size: number;
  disabled?: boolean;
  loading: boolean;
  onPress: () => void;
}> = ({ icon, label, color, size, disabled, loading, onPress }) => (
  <Pressable
    accessibilityRole="button"
    accessibilityLabel={label}
    accessibilityState={{ disabled: !!disabled, busy: loading }}
    disabled={disabled || loading}
    onPress={onPress}
    android_ripple={{ color: colors.highlight, borderless: true, radius: 22 }}
    style={({ pressed }) => [
      styles.button,
      disabled ? styles.disabled : null,
      pressed && 'ios' === Platform.OS ? styles.pressed : null,
    ]}
  >
    {loading ? <Spinner /> : <Icon name={icon} size={size} color={colors[color]} />}
  </Pressable>
);

const NoteRow: React.FC<{
  note: Expense['expenseNotes'][number];
  isYou: boolean;
  canChange: boolean;
}> = ({ note, isYou, canChange }) => {
  const { t } = useTranslation();
  const deleteNote = api.user.deleteExpenseNote.useMutation({ onSuccess: useRefreshNotes() });
  const author = note.createdBy;

  const onDelete = () => {
    haptics.warning();
    confirmAction({
      destructive: true,
      title: t('expense.detail.delete_note_title'),
      confirmLabel: t('expense.detail.delete_confirm'),
      cancelLabel: t('common.cancel'),
      onConfirm: () =>
        deleteNote.mutate({ noteId: note.id }, { onError: (error) => toast.error(error.message) }),
    });
  };

  return (
    <View style={styles.note}>
      <Avatar
        id={author.id}
        name={author.name}
        email={author.email}
        image={author.image}
        size={AVATAR_SIZE}
      />
      <View style={styles.body}>
        <Text variant="subheadline" weight="semibold" numberOfLines={1}>
          {isYou ? t('expense.payer_you') : (author.name ?? author.email)}
        </Text>
        <Text selectable>{note.note}</Text>
        <Text variant="footnote">{formatDateTime(note.createdAt)}</Text>
      </View>
      {isYou && canChange ? (
        <RowButton
          icon={icons.trash}
          label={t('expense.detail.delete_note')}
          color="secondaryLabel"
          size={17}
          loading={deleteNote.isLoading}
          onPress={onDelete}
        />
      ) : null}
    </View>
  );
};

const AddNote: React.FC<{ expenseId: string; onTyping: (isTyping: boolean) => void }> = ({
  expenseId,
  onTyping,
}) => {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const inputRef = useRef<TextInputInstance>(null);
  const addNote = api.user.addExpenseNote.useMutation({ onSuccess: useRefreshNotes() });
  // Covers taps before the button re-renders with the spinner
  const submitGuard = useSubmitGuard();
  const note = text.trim();

  const send = () =>
    void runGuarded(
      submitGuard,
      async () => {
        await addNote.mutateAsync({ expenseId, note });
        setText('');
        Keyboard.dismiss();
        return false;
      },
      (error) => {
        const message = getErrorMessage(error, t('common.something_went_wrong'));
        toast.error(NOTE_LIMIT_MESSAGE === message ? t('expense.detail.note_limit') : message);
      },
    );

  return (
    <View style={styles.add}>
      {/* The padding is here, so long text scrolls inside it; tapping it types too. */}
      <Pressable accessible={false} style={styles.field} onPress={() => inputRef.current?.focus()}>
        <Input
          ref={inputRef}
          inline
          multiline
          placeholder={t('expense.detail.add_note')}
          accessibilityLabel={t('expense.detail.notes')}
          maxLength={NOTE_MAX_LENGTH}
          readOnly={addNote.isLoading}
          value={text}
          onChangeText={setText}
          onFocus={() => onTyping(true)}
          onBlur={() => onTyping(false)}
          style={styles.input}
        />
      </Pressable>
      <View style={styles.send}>
        <RowButton
          icon={icons.sendFill}
          label={t('expense.detail.send_note')}
          color="tint"
          size={20}
          disabled={!note}
          loading={addNote.isLoading}
          onPress={send}
        />
      </View>
    </View>
  );
};

/** Notes on the expense, oldest first, and a field for people who can edit it. Like the web's. */
export const ExpenseNotes: React.FC<{
  expense: Expense;
  userId: number;
  /** Whether the field has the keyboard. */
  onTyping: (isTyping: boolean) => void;
}> = ({ expense, userId, onTyping }) => {
  const { t } = useTranslation();
  const { expenseNotes: notes, canAddNote } = expense;

  if (!notes.length && !canAddNote) {
    return null;
  }

  return (
    <Section prominent dividerInset={64} header={t('expense.detail.notes')}>
      {notes.map((note) => (
        <NoteRow
          key={note.id}
          note={note}
          isYou={userId === note.createdById}
          canChange={canAddNote}
        />
      ))}
      {canAddNote ? <AddNote key="add" expenseId={expense.id} onTyping={onTyping} /> : null}
    </Section>
  );
};

const styles = StyleSheet.create({
  note: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[3],
    paddingVertical: spacing[3],
    paddingHorizontal: layout.rowPadding,
  },
  body: {
    flex: 1,
    gap: 2,
  },
  button: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.5 },
  add: {
    flexDirection: 'row',
    alignItems: 'flex-end',
  },
  send: { height: layout.rowMinHeight, justifyContent: 'center' },
  field: {
    flex: 1,
    minHeight: layout.rowMinHeight,
    justifyContent: 'center',
    // Like a ListRow
    paddingVertical: Platform.select({ ios: 11, default: spacing[3] }),
  },
  input: {
    minHeight: 0,
    // Seven whole lines on iOS
    maxHeight: 142,
    paddingTop: 0,
    paddingBottom: 0,
  },
});
