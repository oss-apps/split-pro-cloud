/** Only root-relative destinations. Keep OAuth query parameters encoded as supplied. */
export const getSafeCallbackPath = (value: unknown) =>
  'string' === typeof value &&
  value.length <= 4096 &&
  value.startsWith('/') &&
  !value.startsWith('//') &&
  !/[\\\s\p{Cc}]/u.test(value)
    ? value
    : null;
