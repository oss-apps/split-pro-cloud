/** Has no message, so `translatePhotoError` shows the general one in the person's language. */
class TimeLimitError extends Error {}

/** Long enough for a photo on a slow connection. */
const SAVE_LIMIT_MS = 60_000;

/**
 * Fails a step of a save that takes too long, so a screen that can't be closed meanwhile isn't
 * stuck on a dead connection: Expo's fetch never times out. The step may still go through later,
 * so only use it where saving again does no harm.
 */
export const withTimeLimit = async <T>(task: Promise<T>, limitMs = SAVE_LIMIT_MS) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeLimitError()), limitMs);
  });
  try {
    return await Promise.race([task, limit]);
  } finally {
    clearTimeout(timer);
  }
};
