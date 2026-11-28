/**
 * Blocks a second submit until the first one finishes. A mutation's `isLoading` only changes on
 * the next render, so two quick taps on Save would both pass it; this flag is set synchronously.
 */
export interface SubmitGuard {
  /** Whether a submit is in progress. */
  readonly busy: boolean;
  /** Starts a submit. `false` when one is already in progress: skip this one. */
  acquire: () => boolean;
  /** Ends the submit, e.g. after a validation alert or an error, so Save works again. */
  release: () => void;
}

export const createSubmitGuard = (): SubmitGuard => {
  let busy = false;

  return {
    get busy() {
      return busy;
    },
    acquire: () => {
      if (busy) {
        return false;
      }

      busy = true;
      return true;
    },
    release: () => {
      busy = false;
    },
  };
};

/**
 * Runs one submit under `guard`, e.g. a Save handler. Skipped while another is in progress.
 * `submit` returns `true` only once it has saved and closed the screen: the guard then stays held,
 * so a tap during the closing animation can't save twice. Every other outcome releases it:
 * returning `false` (e.g. after a validation alert), throwing while preparing, a rejected
 * mutation, or a failed close. Errors go to `onError` instead of being thrown.
 */
export const runGuarded = async (
  guard: SubmitGuard,
  submit: () => boolean | Promise<boolean>,
  onError: (error: unknown) => void = console.error,
): Promise<boolean> => {
  if (!guard.acquire()) {
    return false;
  }

  let completed = false;
  try {
    completed = await submit();
  } catch (error) {
    onError(error);
  } finally {
    if (!completed) {
      guard.release();
    }
  }
  return completed;
};

/** The message of a thrown error, e.g. a tRPC error, or `fallback`. */
export const getErrorMessage = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;
