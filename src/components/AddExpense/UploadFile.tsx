import { emptyCopy, emptyNotice } from '~/utils/emptyStates';
import React from 'react';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { ImagePlus, Image as ImageUploaded, X } from 'lucide-react';
import { uploadReceipt, useAddExpenseStore } from '~/store/addStore';
import { api } from '~/utils/api';
import { FILE_SIZE_LIMIT } from '~/lib/constants';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';

const getImgHeightAndWidth = (file: File) => {
  return new Promise<{ width: number; height: number }>((resolve, reject) => {
    const img = new Image();
    img.src = URL.createObjectURL(file);
    img.onload = () => {
      resolve({ width: img.width, height: img.height });
      URL.revokeObjectURL(img.src);
    };
    img.onerror = (error) => {
      reject(error);
    };
  });
};

export const UploadFile: React.FC = () => {
  const { t } = useTranslation();
  const hasReceipt = useAddExpenseStore((s) => !!s.fileKey);
  const uploading = useAddExpenseStore((s) => s.isFileUploading);
  const setFileKey = useAddExpenseStore((s) => s.actions.setFileKey);

  const getUploadUrl = api.user.getUploadUrl.useMutation();

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;

    const file = files?.[0];
    event.target.value = '';

    if (!file) return;

    if (file.size > FILE_SIZE_LIMIT) {
      toast.error(t('add.file_too_large', { size: FILE_SIZE_LIMIT / 1024 / 1024 }));
      return;
    }

    try {
      // No await before this call: it ties the upload to the current form.
      const result = await uploadReceipt(
        file,
        (input) => getUploadUrl.mutateAsync(input),
        () => getImgHeightAndWidth(file),
      );
      if ('uploaded' === result) {
        toast.success(t('add.file_uploaded'));
      } else if ('failed' === result) {
        reportFailure();
      }
    } catch {
      reportFailure();
    }
  };

  const reportFailure = () => {
    const { title, line, button } = emptyCopy(t, 'receipt-failed');
    toast.error(title, {
      description: line,
      action: { label: button!, onClick: () => document.getElementById('picture')?.click() },
    });
  };
  return (
    <div className="flex items-center gap-1">
      {hasReceipt && !uploading ? (
        <button
          type="button"
          aria-label={`${t('common.delete')}: ${t('expense.receipt_alt')}`}
          className="p-1"
          onClick={() => setFileKey('')}
        >
          <X className="h-4 w-4" />
        </button>
      ) : null}
      <Label htmlFor="picture" title={hasReceipt ? undefined : emptyNotice(t, 'receipt-new')}>
        {!hasReceipt && <span className="sr-only">{emptyCopy(t, 'receipt-new').button}</span>}
        {hasReceipt || uploading ? (
          <ImageUploaded className="h-6 w-6 text-primary" />
        ) : (
          <ImagePlus className="h-6 w-6 text-foreground" />
        )}
        <Input
          onChange={handleFileChange}
          id="picture"
          type="file"
          disabled={uploading}
          accept="image/*"
          className="hidden"
        />
      </Label>
    </div>
  );
};

export default UploadFile;
