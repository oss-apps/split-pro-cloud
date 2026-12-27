// Refetching these would re-seed the form and wipe what the user entered, e.g. after switching apps.
export const SEED_QUERY_OPTIONS = {
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
} as const;

/** For what an edit starts from. Always asks the server, even for an expense loaded just now. */
export const EDIT_SEED_QUERY_OPTIONS = { ...SEED_QUERY_OPTIONS, staleTime: 0 } as const;

/**
 * What the server sent since the form opened, never a cached copy: that can predate the last edit
 * (yours or a friend's), and saving would then undo it.
 */
export const freshSeed = <T>(query: {
  data: T | undefined;
  isSuccess: boolean;
  isFetchedAfterMount: boolean;
}) => (query.isSuccess && query.isFetchedAfterMount ? query.data : undefined);
