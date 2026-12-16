import { Check, ChevronRight, ImageIcon, Pencil, Shuffle } from 'lucide-react';
import Image from 'next/image';
import { useTheme } from 'next-themes';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { PaperThumbnail, UserAvatar } from '~/components/ui/avatar';
import { Button } from '~/components/ui/button';
import { AppDrawer } from '~/components/ui/drawer';
import { Input } from '~/components/ui/input';
import { api, type RouterOutputs } from '~/utils/api';
import {
  groupArt,
  headerColors,
  nextLandscape,
  PAPER_ROOT,
  paperScrimStops,
  scenes,
} from '~/utils/paperArt';

type Group = NonNullable<RouterOutputs['group']['getGroupDetails']>;

const paperScrim = `linear-gradient(to bottom, ${paperScrimStops
  .map(({ offset, opacity }) => `rgba(0,0,0,${opacity}) ${offset}`)
  .join(', ')})`;

const Cover = ({ artKey }: { artKey: string }) => {
  const { resolvedTheme } = useTheme();
  const theme = resolvedTheme === 'dark' ? 'dark' : 'light';
  const url = `${PAPER_ROOT}/headers/${artKey}/${theme}`;
  const [loaded, setLoaded] = useState('');
  return (
    <div
      className="absolute inset-0"
      style={{ backgroundColor: headerColors[artKey]?.[theme] }}
      aria-hidden
    >
      <Image
        key={url}
        unoptimized
        fill
        alt=""
        loading="eager"
        className="object-cover transition-opacity duration-200 motion-reduce:transition-none"
        style={{ opacity: loaded === url ? 1 : 0 }}
        src={`${url}@2x.webp`}
        onLoad={({ currentTarget }) => setLoaded(currentTarget.naturalWidth ? url : '')}
        onError={() => setLoaded('')}
      />
    </div>
  );
};

export const GroupCover = ({ group, onInfo }: { group: Group; onInfo: () => void }) => {
  const { t } = useTranslation();
  return (
    <div className="relative mx-4 mb-5 aspect-[402/260] max-h-96 w-[calc(100%-2rem)] overflow-hidden rounded-2xl bg-muted">
      <Cover artKey={groupArt(group)} />
      <div
        className="absolute inset-x-0 bottom-0 flex h-[45%] min-h-[104px] items-end px-4 pb-3 text-white sm:px-5 sm:pb-4"
        style={{ backgroundImage: paperScrim }}
      >
        <div className="flex w-full items-center gap-3">
          <h1
            className="min-w-0 flex-1 truncate text-xl font-semibold tracking-tight [text-shadow:0_1px_4px_rgb(0_0_0/0.4)]"
            title={group.name}
          >
            {group.name}
          </h1>
          <button
            type="button"
            onClick={onInfo}
            aria-label={t('group.info')}
            className="flex h-11 shrink-0 items-center gap-1 rounded-lg focus-visible:ring-2 focus-visible:ring-white"
          >
            <span className="flex items-center -space-x-2">
              {group.groupUsers.slice(0, 5).map(({ user }) => (
                <span className="rounded-full ring-2 ring-white" key={user.id}>
                  <UserAvatar user={user} size={28} />
                </span>
              ))}
            </span>
            {group.groupUsers.length > 5 && (
              <span className="ml-1 text-sm font-medium">+{group.groupUsers.length - 5}</span>
            )}
            <ChevronRight className="h-5 w-5" aria-hidden />
          </button>
        </div>
      </div>
    </div>
  );
};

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
        <div className="relative h-44 overflow-hidden rounded-xl">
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
