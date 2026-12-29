const SIGNATURES = [
  ['image/jpeg', [0xff, 0xd8, 0xff]],
  ['image/png', [0x89, 0x50, 0x4e, 0x47]],
] as const;

/** How many bytes `getPhotoType` needs. */
export const PHOTO_TYPE_BYTES = 4;

/** What a file really is, from its first bytes. `undefined` for anything but a JPEG or PNG. */
export const getPhotoType = (bytes: ArrayLike<number>) =>
  SIGNATURES.find(([, signature]) => signature.every((byte, index) => byte === bytes[index]))?.[0];
