import { type QueryClient } from '@tanstack/react-query';

/** `meta` of the save that makes the picked currency the default. */
export const DEFAULT_CURRENCY_SAVE = { save: 'default-currency' };

/**
 * Gives a save that still waits for the connection the latest value, and returns whether there was
 * one. Waiting saves are sent one by one, oldest first: a new one could be sent before it, and the
 * older value would win.
 */
export const updateWaitingSave = (
  queryClient: QueryClient,
  { save }: { save: string },
  variables: unknown,
) => {
  const waiting = queryClient
    .getMutationCache()
    .find({ predicate: ({ meta, state }) => state.isPaused && save === meta?.save });
  // It reads its variables only when it is sent
  waiting?.setState({ ...waiting.state, variables });
  return !!waiting;
};
