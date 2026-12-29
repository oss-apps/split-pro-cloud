import { randomUUID } from 'expo-crypto';
import { File } from 'expo-file-system';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';

import { IMAGE_SIZE_LIMIT, PHOTO_REFUSED_MESSAGE } from '~/lib/constants';

import { PHOTO_TYPE_BYTES, getPhotoType } from './photoType';

/**
 * The installed apps can resize a photo, but not choose how much to compress it: iOS writes a
 * full-quality JPEG and Android a PNG. So a photo heavier than this is resized again, smaller.
 */
const GOOD_BYTES = 1024 * 1024;

/** Resizes a photo to fit `maxSize` pixels a side, into a file in expo-image's cache. */
const resize = async (uri: string, maxSize: number) => {
  const image = await Image.loadAsync(uri, { maxWidth: maxSize, maxHeight: maxSize });
  try {
    const cacheKey = `https://splitpro.app/photos/${randomUUID()}`;
    await Image.writeToCacheAsync(image, cacheKey);
    const path = await Image.getCachePathAsync(cacheKey);
    if (!path) throw new Error('The resized photo is gone');
    return path.startsWith('file://') ? path : `file://${path}`;
  } finally {
    image.release();
  }
};

export type ChosenPhoto = { uri: string; blob: Blob & { type: 'image/jpeg' | 'image/png' } };

/** Lets the person choose a photo from the library. `undefined` if they don't. */
export const choosePhoto = async (maxSize: number): Promise<ChosenPhoto | undefined> => {
  const { assets } = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    quality: 1,
    // iOS: a HEIC or raw photo as a JPEG. expo-image writes a photo in the format it came in.
    preferredAssetRepresentationMode:
      ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
  });
  const asset = assets?.[0];
  if (!asset) return undefined;

  try {
    let uri = '';
    for (const scale of [1, 0.75, 0.5]) {
      uri = await resize(asset.uri, Math.round(maxSize * scale));
      if (new File(uri).size <= GOOD_BYTES) break;
    }
    const handle = new File(uri).open();
    const type = getPhotoType(await handle.readBytes(PHOTO_TYPE_BYTES));
    handle.close();
    const blob = await (await fetch(uri)).blob();
    // On iOS a GIF or TIFF comes back as one, perhaps as large as it was and with its location
    if (!type || blob.size > IMAGE_SIZE_LIMIT) throw new Error('Not a small JPEG or PNG');
    // The upload's Content-Type comes from the blob, and the file has no extension to tell it from
    return { uri, blob: blob.slice(0, blob.size, type) as ChosenPhoto['blob'] };
  } catch (error) {
    console.warn('Could not resize a photo:', error);
    throw new Error(PHOTO_REFUSED_MESSAGE);
  }
};
