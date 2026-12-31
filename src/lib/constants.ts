export const FILE_SIZE_LIMIT = 5 * 1024 * 1024;

export const RECEIPT_DAY_LIMIT_MESSAGE =
  "You've reached today's receipt upload limit. Try again tomorrow.";
export const RECEIPT_MONTH_LIMIT_MESSAGE =
  "You've reached this month's receipt upload limit. Try again later.";
export const RECEIPTS_PAUSED_MESSAGE = 'Receipt uploads are paused for now. Try again later.';

/** Group photos: the clients shrink them first, so storage only takes the exact file declared. */
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const IMAGE_SIZE_LIMIT = 2 * 1024 * 1024;

export const PHOTO_REFUSED_MESSAGE = "Couldn't upload this photo. Try again or choose another one.";
export const PHOTO_LIMIT_MESSAGE = "You've reached the photo upload limit. Try again later.";
export const PHOTOS_PAUSED_MESSAGE = 'Photo uploads are paused for now. Try again later.';

export const INVITE_LIMIT_MESSAGE =
  "You've reached the limit for invite emails, so they weren't added. Try again later, or add them without sending an email.";

/** An expense note, trimmed. */
export const NOTE_MAX_LENGTH = 500;
export const NOTE_LIMIT_MESSAGE = 'Too many notes added. Try again later.';
