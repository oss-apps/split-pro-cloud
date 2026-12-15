import { Check, ImageIcon, Pencil, Shuffle } from 'lucide-react';
import { useTheme } from 'next-themes';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { PaperThumbnail, UserAvatar } from '~/components/ui/avatar';
import { Button } from '~/components/ui/button';
import { AppDrawer } from '~/components/ui/drawer';
import { Input } from '~/components/ui/input';
import { api, type RouterOutputs } from '~/utils/api';
import { groupArt, nextLandscape, PAPER_ASPECT, paperHeader, scenes } from '~/utils/paperArt';

type Group = NonNullable<RouterOutputs['group']['getGroupDetails']>;

const Cover = ({ artKey }: { artKey: string }) => {
  const { resolvedTheme } = useTheme();
  const theme = resolvedTheme === 'dark' ? 'dark' : 'light';
  const { backgroundColor, src } = paperHeader(artKey, theme);
  return (
    <picture key={src(2)} className="absolute inset-0" style={{ backgroundColor }} aria-hidden>
      <source media="(min-resolution: 3dppx)" srcSet={src(3)} />
      <img
        alt=""
        className="h-full w-full object-contain opacity-0 transition-opacity duration-200 motion-reduce:transition-none"
        src={src(2)}
        onLoad={({ currentTarget }) => {
          currentTarget.style.opacity = '1';
        }}
        onError={({ currentTarget }) => {
          currentTarget.style.opacity = '0';
        }}
      />
    </picture>
  );
};

export const GroupCover = ({ group }: { group: Group }) => (
  <div
    className="relative mx-4 mb-5 overflow-hidden rounded-2xl bg-muted"
    style={{ aspectRatio: PAPER_ASPECT }}
  >
    <Cover artKey={groupArt(group)} />
    <div className="absolute left-5 top-1/3 max-w-[80%]">
      <h1 className="line-clamp-2 break-words text-2xl font-bold tracking-tight [text-shadow:0_0_4px_hsl(var(--background))]">
        {group.name}
      </h1>
      <div className="mt-2 flex items-center -space-x-2">
        {group.groupUsers.slice(0, 5).map(({ user }) => (
          <span className="rounded-full ring-2 ring-background" key={user.id}>
            <UserAvatar user={user} size={28} />
          </span>
        ))}
        {group.groupUsers.length > 5 && (
          <span className="rounded-full bg-background px-2 py-1 text-sm">
            +{group.groupUsers.length - 5}
          </span>
        )}
      </div>
    </div>
  </div>
);

export const GroupAppearance = ({ group }: { group: Group }) => {
  const { t } = useTranslation();
  const utils = api.useUtils();
  const [pictureOpen, setPictureOpen] = useState(false);
  const [nameOpen, setNameOpen] = useState(false);
  const [selected, setSelected] = useState(() => groupArt(group));
  const [name, setName] = useState(group.name);
  const options = {
    onSuccess: () => {
      setPictureOpen(false);
      setNameOpen(false);
      void utils.group.getGroupDetails.invalidate({ groupId: group.id });
      void utils.group.getAllGroups.invalidate();
      void utils.group.getAllGroupsWithBalances.invalidate();
    },
    onError: (error: { message: string }) => {
      toast.error(error.message);
    },
  };
  const picture = api.group.setPicture.useMutation(options);
  const rename = api.group.rename.useMutation(options);
  return (
    <div className="mb-5 flex flex-wrap gap-2">
      <AppDrawer
        className="h-[85vh]"
        open={pictureOpen}
        onOpenChange={(open) => {
          if (open) setSelected(groupArt(group));
          setPictureOpen(open);
        }}
        title={t('groups.change_picture')}
        trigger={
          <Button size="sm" variant="secondary">
            <ImageIcon className="mr-2 h-4 w-4" />
            {t('groups.change_picture')}
          </Button>
        }
        leftAction={t('common.cancel')}
        actionTitle={t('common.save')}
        actionDisabled={picture.isLoading}
        actionOnClick={() => picture.mutate({ groupId: group.id, artKey: selected })}
      >
        <div
          className="relative mx-auto w-full max-w-[402px] overflow-hidden rounded-xl"
          style={{ aspectRatio: PAPER_ASPECT }}
        >
          <Cover artKey={selected} />
        </div>
        <Button
          variant="ghost"
          className="my-2 w-full text-primary"
          onClick={() => setSelected((key) => nextLandscape(group.id, key))}
        >
          <Shuffle className="mr-2 h-4 w-4" />
          {t('groups.surprise')}
        </Button>
        <div className="grid grid-cols-4 gap-3 p-1 sm:grid-cols-5">
          {scenes.map(({ key, title }) => (
            <button
              key={key}
              type="button"
              aria-label={title}
              title={title}
              aria-pressed={selected === key}
              onClick={() => setSelected(key)}
              className="relative aspect-square overflow-hidden rounded-xl ring-primary ring-offset-background hover:ring-1 focus-visible:ring-2 aria-pressed:ring-2 aria-pressed:ring-offset-2"
            >
              <PaperThumbnail artKey={key} />
              {selected === key && (
                <Check className="absolute bottom-1 right-1 h-5 w-5 rounded-full bg-primary p-1 text-primary-foreground" />
              )}
            </button>
          ))}
        </div>
      </AppDrawer>
      <AppDrawer
        className="pb-8"
        open={nameOpen}
        onOpenChange={(open) => {
          if (open) setName(group.name);
          setNameOpen(open);
        }}
        title={t('groups.rename')}
        trigger={
          <Button size="sm" variant="ghost">
            <Pencil className="mr-2 h-4 w-4" />
            {t('groups.rename')}
          </Button>
        }
        leftAction={t('common.cancel')}
        actionTitle={t('common.save')}
        actionDisabled={rename.isLoading || !name.trim() || name.trim() === group.name}
        actionOnClick={() => rename.mutate({ groupId: group.id, name })}
      >
        <Input
          aria-label={t('groups.name_placeholder')}
          value={name}
          maxLength={500}
          onChange={(event) => setName(event.target.value)}
        />
      </AppDrawer>
    </div>
  );
};
