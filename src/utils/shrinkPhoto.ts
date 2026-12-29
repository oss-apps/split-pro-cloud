import { PHOTO_REFUSED_MESSAGE } from '~/lib/constants';

export type ShrunkPhoto = Blob & { type: 'image/jpeg' };

/** Scales a photo down to at most `maxSize` pixels a side, as a JPEG the right way up. */
export const shrinkPhoto = async (file: File, maxSize: number) => {
  const image = new Image();
  image.src = URL.createObjectURL(file);
  try {
    await image.decode();
    const scale = Math.min(1, maxSize / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d')!;
    // JPEG has no transparency: it would turn black
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.8),
    );
    if (!blob) throw new Error(PHOTO_REFUSED_MESSAGE);
    return blob as ShrunkPhoto;
  } catch {
    throw new Error(PHOTO_REFUSED_MESSAGE);
  } finally {
    URL.revokeObjectURL(image.src);
  }
};
