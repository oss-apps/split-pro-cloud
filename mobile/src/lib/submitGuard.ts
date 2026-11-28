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
