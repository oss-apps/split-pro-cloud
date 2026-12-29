import { PHOTO_REFUSED_MESSAGE } from '~/lib/constants';

/** Longest side in pixels: a group's photo fills the header, 402 points wide on phones. */
export const GROUP_PHOTO_SIZE = 1200;
/** The largest avatar is 56 points wide. */
export const PROFILE_PHOTO_SIZE = 512;

/** Uploads a photo that's already small enough. Returns the key to save it with. */
export const uploadPhoto = async <Type extends string>(
  photo: Blob & { type: Type },
  getUploadUrl: (file: { type: Type; size: number }) => Promise<{ url: string; key: string }>,
) => {
  // Storage only takes exactly what is declared here
  const { url, key } = await getUploadUrl({ type: photo.type, size: photo.size });
  const response = await fetch(url, { method: 'PUT', body: photo }).catch(() => null);
  if (!response?.ok) throw new Error(PHOTO_REFUSED_MESSAGE);
  return key;
};
