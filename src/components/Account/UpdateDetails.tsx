import React, { useEffect, useRef, useState } from 'react';
import { AppDrawer } from '../ui/drawer';
import { ImagePlus, Pencil, Trash2 } from 'lucide-react';
import { useSession } from 'next-auth/react';
import { api, type RouterOutputs } from '~/utils/api';
import { useLatestTask } from '~/hooks/useLatestTask';
import useMediaQuery from '~/hooks/useMediaQuery';
import { translateMessage } from '~/utils/i18nMessages';
import { PROFILE_PHOTO_SIZE, uploadPhoto } from '~/utils/photos';
import { shrinkPhoto, type ShrunkPhoto } from '~/utils/shrinkPhoto';
import { UserAvatar } from '../ui/avatar';
import { Button } from '../ui/button';
import { z } from 'zod';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Form, FormControl, FormField, FormItem, FormMessage } from '../ui/form';
import { Input } from '../ui/input';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';

const detailsSchema = z.object({
  name: z
    .string({ required_error: 'account.name_required' })
    .min(1, { message: 'account.name_required' }),
});

export const UpdateDetails: React.FC<{ user: RouterOutputs['user']['me'] }> = ({ user }) => {
  const { t, i18n } = useTranslation();
  const { update: updateSession } = useSession();
  const updateDetailsMutation = api.user.updateUserDetail.useMutation();
  const getImageUploadUrl = api.user.getImageUploadUrl.useMutation();
  const setImage = api.user.setImage.useMutation();
  const [saving, setSaving] = useState(false);
  /** The person's own photo, or one just chosen. */
  const [photo, setPhoto] = useState<{ url?: string | null; file?: ShrunkPhoto } | null>(null);
  const resizing = useLatestTask();
  const fileInput = useRef<HTMLInputElement>(null);
  const isDesktop = useMediaQuery('(min-width: 768px)');
  const [updateDetailsOpen, setUpdateDetailsOpen] = useState(false);

  const detailForm = useForm<z.infer<typeof detailsSchema>>({
    resolver: zodResolver(detailsSchema),
    defaultValues: {
      name: user.name ?? '',
    },
  });

  const utils = api.useUtils();

  useEffect(() => {
    if (photo?.file) return () => URL.revokeObjectURL(photo.url!);
  }, [photo]);

  const showPhotoError = (error: unknown) =>
    toast.error(translateMessage(t, (error as Error).message, i18n.language));

  const choosePhoto = (file: File | undefined) => {
    if (!file) return;
    void resizing.run(
      shrinkPhoto(file, PROFILE_PHOTO_SIZE),
      (shrunk) => setPhoto({ url: URL.createObjectURL(shrunk), file: shrunk }),
      showPhotoError,
    );
  };

  const savePhoto = async () => {
    if (photo?.file) {
      const key = await uploadPhoto(photo.file, (file) => getImageUploadUrl.mutateAsync(file));
      await setImage.mutateAsync({ key });
    } else if (!photo && user.hasPhoto) {
      await setImage.mutateAsync({ key: null });
    } else {
      return;
    }
    // Shown next to people's names all over the app
    await Promise.all([updateSession(), utils.invalidate()]).catch(console.error);
  };

  async function onGroupSubmit(values: z.infer<typeof detailsSchema>) {
    // Enter in the name field gets here even while Save is off
    if (saving || resizing.pending) return;
    setSaving(true);
    try {
      await savePhoto();
    } catch (error) {
      showPhotoError(error);
      setSaving(false);
      return;
    }
    try {
      await updateDetailsMutation.mutateAsync({ name: values.name });
      toast.success(t('account.details_updated'), { duration: 1500 });
      utils.user.me.refetch().catch(console.error);
    } catch (error) {
      toast.error(t('account.details_failed'));

      console.error(error);
    }
    setSaving(false);
    setUpdateDetailsOpen(false);
  }

  return (
    <AppDrawer
      trigger={<Pencil className="h-5 w-5" />}
      onTriggerClick={() => {
        resizing.cancel();
        setPhoto(user.hasPhoto ? { url: user.image } : null);
        setUpdateDetailsOpen(true);
      }}
      open={updateDetailsOpen}
      onClose={() => setUpdateDetailsOpen(false)}
      onOpenChange={(open) => setUpdateDetailsOpen(open)}
      leftAction={t('common.close')}
      title={t('account.edit_details')}
      className="h-[80vh]"
      actionTitle={t('common.save')}
      actionDisabled={saving || resizing.pending}
      actionOnClick={async () => {
        await detailForm.handleSubmit(onGroupSubmit)();
      }}
    >
      <div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <UserAvatar user={{ ...user, image: photo ? photo.url : user.providerImage }} size={56} />
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={({ target }) => {
              choosePhoto(target.files?.[0]);
              target.value = '';
            }}
          />
          <Button
            variant="ghost"
            className="text-primary"
            disabled={saving}
            onClick={() => fileInput.current?.click()}
          >
            <ImagePlus className="mr-2 h-4 w-4" />
            {t('photos.choose')}
          </Button>
          {photo ? (
            <Button
              variant="ghost"
              className="text-primary"
              disabled={saving}
              onClick={() => {
                resizing.cancel();
                setPhoto(null);
              }}
            >
              <Trash2 className="mr-2 h-4 w-4" />
              {t('photos.remove')}
            </Button>
          ) : null}
        </div>
        <Form {...detailForm}>
          <form
            onSubmit={detailForm.handleSubmit(onGroupSubmit)}
            className="mt-4 flex w-full items-start gap-4"
          >
            <FormField
              control={detailForm.control}
              name="name"
              render={({ field }) => (
                <FormItem className="w-full">
                  <FormControl>
                    <Input
                      className="text-lg"
                      // Not on phones, where it opens the keyboard
                      autoFocus={isDesktop}
                      placeholder={t('account.name_placeholder')}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </form>
        </Form>
      </div>
    </AppDrawer>
  );
};
