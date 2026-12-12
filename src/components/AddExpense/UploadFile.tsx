import React from 'react';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { type File, FileUp, ImagePlus, Image as ImageUploaded } from 'lucide-react';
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
  const hasReceipt = useAddExpenseStore((s) => s.isFileUploading || !!s.fileKey);

  const getUploadUrl = api.user.getUploadUrl.useMutation();

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;

    const file = files?.[0];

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
        toast.error(t('add.file_upload_failed'));
      }
    } catch (error) {
      console.error('Error getting upload url:', error);
      toast.error(t('add.file_upload_error'));
    }
  };

  return (
    <div>
      <Label htmlFor="picture">
        {hasReceipt ? (
          <ImageUploaded className="h-6 w-6 text-primary" />
        ) : (
          <ImagePlus className="h-6 w-6 text-foreground" />
        )}
        <Input
          onChange={handleFileChange}
          id="picture"
          type="file"
          accept="image/*"
          className="hidden"
        />
      </Label>
    </div>
  );
};

export default UploadFile;
