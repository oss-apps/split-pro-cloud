import { SendHorizontal, Trash2 } from 'lucide-react';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { NOTE_MAX_LENGTH } from '~/lib/constants';
import { type RouterOutputs, api } from '~/utils/api';
import { dateLocale, formatDayMonthYear } from '~/utils/i18nMessages';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '../ui/alert-dialog';
import { UserAvatar } from '../ui/avatar';
import { Button } from '../ui/button';
import { RowList } from '../ui/row-list';
import { Textarea } from '../ui/textarea';

type Expense = Pick<
  RouterOutputs['user']['getExpenseDetails'],
  'id' | 'deletedAt' | 'expenseNotes' | 'canAddNote'
> & { group: { archivedAt: Date | null } | null };

const useRefreshNotes = () => {
  const utils = api.useUtils();
  return () =>
    Promise.all([
      utils.user.getExpenseDetails.invalidate(),
      utils.group.getExpenseDetails.invalidate(),
    ]);
};

/** Notes on the expense, oldest first, and a field for people who can edit it. */
export const ExpenseNotes: React.FC<{ expense: Expense; userId: number }> = ({
  expense,
  userId,
}) => {
  const { t } = useTranslation();
  const { expenseNotes: notes, canAddNote } = expense;
  // Like the expense itself, read-only once it's deleted or its group is archived
  const isOpen = !expense.deletedAt && !expense.group?.archivedAt;

  if (!notes.length && !canAddNote) {
    return null;
  }

  return (
    <section className="mx-6 mt-8 border-t pt-6 lg:pb-6" data-testid="expense-notes">
      <h2 className="font-medium">{t('expense.notes')}</h2>
      {notes.length ? (
        <RowList as="ul" className="mt-4 gap-5">
          {notes.map((note) => (
            <Note key={note.id} note={note} isYou={userId === note.createdById} isOpen={isOpen} />
          ))}
        </RowList>
      ) : null}
      {canAddNote ? <AddNote expenseId={expense.id} /> : null}
    </section>
  );
};

const Note: React.FC<{
  note: Expense['expenseNotes'][number];
  isYou: boolean;
  isOpen: boolean;
}> = ({ note, isYou, isOpen }) => {
  const { t, i18n } = useTranslation();
  const refresh = useRefreshNotes();
  const deleteNote = api.user.deleteExpenseNote.useMutation({ onSuccess: refresh });
  const time = new Intl.DateTimeFormat(dateLocale(i18n.language), { timeStyle: 'short' });

  return (
    <li className="flex items-start gap-3">
      <UserAvatar user={note.createdBy} size={25} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
          <span className="font-medium [overflow-wrap:anywhere]">
            {isYou ? t('expense_search.you') : note.createdBy.name ?? note.createdBy.email}
          </span>
          <span className="text-xs text-muted-foreground">
            {formatDayMonthYear(i18n.language, note.createdAt)}, {time.format(note.createdAt)}
          </span>
        </p>
        <p className="mt-0.5 whitespace-pre-wrap text-[15px] [overflow-wrap:anywhere]">
          {note.note}
        </p>
      </div>
      {isYou && isOpen ? (
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="-my-2 -mr-3 text-muted-foreground hover:text-destructive"
              aria-label={t('expense.delete_note')}
              loading={deleteNote.isLoading}
              disabled={deleteNote.isLoading}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent className="max-w-xs rounded-lg">
            <AlertDialogHeader>
              <AlertDialogTitle>{t('expense.delete_note_title')}</AlertDialogTitle>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
              <AlertDialogAction
                size="sm"
                variant="destructive"
                onClick={() =>
                  deleteNote.mutate(
                    { noteId: note.id },
                    { onError: (error) => toast.error(error.message) },
                  )
                }
              >
                {t('common.delete')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
    </li>
  );
};

const AddNote: React.FC<{ expenseId: string }> = ({ expenseId }) => {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const refresh = useRefreshNotes();
  const addNote = api.user.addExpenseNote.useMutation({ onSuccess: refresh });
  const note = text.trim();

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!note || addNote.isLoading) {
      return;
    }
    addNote.mutate(
      { expenseId, note },
      { onSuccess: () => setText(''), onError: (error) => toast.error(error.message) },
    );
  };

  return (
    <form onSubmit={onSubmit} className="mt-4 flex items-end gap-2">
      {/* 16px on phones: iOS zooms into smaller fields. Grows with the text where supported. */}
      <Textarea
        rows={1}
        className="max-h-48 min-h-10 resize-none text-base [field-sizing:content] focus-visible:ring-offset-0 sm:text-sm"
        placeholder={t('expense.add_note')}
        aria-label={t('expense.add_note')}
        maxLength={NOTE_MAX_LENGTH}
        readOnly={addNote.isLoading}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <Button
        type="submit"
        size="icon"
        className="shrink-0"
        aria-label={t('expense.send_note')}
        loading={addNote.isLoading}
        disabled={!note || addNote.isLoading}
      >
        <SendHorizontal className="h-4 w-4" />
      </Button>
    </form>
  );
};
