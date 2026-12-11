import React from 'react';
import { Button } from '~/components/ui/button';
import { SplitType } from '@prisma/client';
import { Download } from 'lucide-react';
import { FRIEND_CSV_HEADERS, toFriendCsvRow } from '~/utils/friendExport';
import { useTranslation } from 'react-i18next';

interface ExpenseParticipant {
  expenseId: string;
  userId: number;
  amount: number;
}

interface Expense {
  id: string;
  paidBy: number;
  addedBy: number;
  name: string;
  category: string;
  amount: number;
  splitType: SplitType;
  expenseDate: Date;
  createdAt: Date;
  updatedAt: Date;
  currency: string;
  fileKey: string | null;
  groupId: number | null;
  deletedAt: Date | null;
  deletedBy: number | null;
  expenseParticipants: ExpenseParticipant[];
}

interface ExportCSVProps {
  expenses: Expense[];
  fileName: string;
  currentUserId: number;
  friendName: string;
  friendId: string | number;
  disabled?: boolean;
}

export const Export: React.FC<ExportCSVProps> = ({
  expenses,
  fileName,
  currentUserId,
  friendName,
  friendId,
  disabled = false,
}) => {
  const { t } = useTranslation();
  const exportToCSV = () => {
    const csvHeaders = FRIEND_CSV_HEADERS.join(',');
    const csvData = expenses.map((expense) =>
      toFriendCsvRow(expense, currentUserId, Number(friendId), friendName),
    );

    const csvContent = [
      csvHeaders,
      ...csvData.map((row) =>
        row
          .map((cell) =>
            typeof cell === 'string' && /[",\n]/.test(cell)
              ? `"${cell.replace(/"/g, '""')}"`
              : cell,
          )
          .join(','),
      ),
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    if (link.download !== undefined) {
      const url = URL.createObjectURL(blob);
      link.setAttribute('href', url);
      link.setAttribute('download', `${fileName}.csv`);
      link.style.visibility = 'hidden';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
  };

  return (
    <Button
      size="sm"
      variant="secondary"
      className="w-[150px] gap-1 text-sm lg:w-[180px]"
      onClick={exportToCSV}
      disabled={disabled}
    >
      <Download className="h-4 w-4 text-white" size={20} /> {t('friend.export')}
    </Button>
  );
};
