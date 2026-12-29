import * as React from 'react';
import * as AvatarPrimitive from '@radix-ui/react-avatar';
import Image from 'next/image';
import { useTheme } from 'next-themes';
import { groupArt, paperFace, PAPER_ROOT, portraitCuts, type PaperGroup } from '~/utils/paperArt';

import { cn } from '~/lib/utils';

const Avatar = React.forwardRef<
  React.ElementRef<typeof AvatarPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof AvatarPrimitive.Root>
>(({ className, ...props }, ref) => (
  <AvatarPrimitive.Root
    ref={ref}
    className={cn('relative flex h-10 w-10 shrink-0 overflow-hidden rounded-full', className)}
    {...props}
  />
));
Avatar.displayName = AvatarPrimitive.Root.displayName;

const AvatarImage = React.forwardRef<
  React.ElementRef<typeof AvatarPrimitive.Image>,
  React.ComponentPropsWithoutRef<typeof AvatarPrimitive.Image>
>(({ className, ...props }, ref) => (
  <AvatarPrimitive.Image
    ref={ref}
    className={cn('aspect-square h-full w-full object-cover', className)}
    {...props}
  />
));
AvatarImage.displayName = AvatarPrimitive.Image.displayName;

const AvatarFallback = React.forwardRef<
  React.ElementRef<typeof AvatarPrimitive.Fallback>,
  React.ComponentPropsWithoutRef<typeof AvatarPrimitive.Fallback>
>(({ className, ...props }, ref) => (
  <AvatarPrimitive.Fallback
    ref={ref}
    className={cn(
      'flex h-full w-full items-center justify-center rounded-full bg-muted',
      className,
    )}
    {...props}
  />
));
AvatarFallback.displayName = AvatarPrimitive.Fallback.displayName;

export const PaperThumbnail = ({ artKey, alt = '' }: { artKey: string; alt?: string }) => {
  const { resolvedTheme } = useTheme();
  const theme = resolvedTheme === 'dark' ? 'dark' : 'light';
  return (
    <Image
      unoptimized
      width={88}
      height={88}
      className="h-full w-full object-cover"
      src={`${PAPER_ROOT}/thumbs/${artKey}/${theme}@2x.webp`}
      alt={alt}
    />
  );
};

const UserAvatar: React.FC<{
  user?: { id: number; name?: string | null; image?: string | null; email?: string | null } | null;
  size?: number;
}> = ({ user, size = 40 }) => {
  const { resolvedTheme } = useTheme();
  const theme = resolvedTheme === 'dark' ? 'dark' : 'light';
  const alt = user?.name ?? user?.email ?? '';
  const base = `${PAPER_ROOT}/thumbs/${paperFace(user?.id ?? 0, theme)}`;
  return (
    <Avatar style={{ width: size, height: size }}>
      <AvatarImage src={user?.image ?? undefined} alt={alt} />
      <AvatarFallback>
        <picture>
          <source
            sizes={`${size}px`}
            srcSet={portraitCuts.map((px) => `${base}-${px}.webp ${px}w`).join(', ')}
          />
          <img width={size} height={size} src={`${base}-192.webp`} alt={alt} />
        </picture>
      </AvatarFallback>
    </Avatar>
  );
};

const GroupAvatar: React.FC<{ group: PaperGroup; size?: number }> = ({ group, size = 44 }) => {
  // The link that failed, not a flag: a new photo gets its own try
  const [failed, setFailed] = React.useState<string | null>(null);
  return (
    <span
      className="block shrink-0 overflow-hidden rounded-xl bg-muted"
      style={{ width: size, height: size }}
    >
      {group.image && group.image !== failed ? (
        <Image
          unoptimized
          width={88}
          height={88}
          className="h-full w-full object-cover"
          src={group.image}
          alt={group.name}
          onError={() => setFailed(group.image!)}
        />
      ) : (
        <PaperThumbnail artKey={groupArt(group)} alt={group.name} />
      )}
    </span>
  );
};

export { Avatar, AvatarImage, AvatarFallback, UserAvatar, GroupAvatar };
