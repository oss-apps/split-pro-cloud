/** Whether to show the photo: there is one, and it isn't the URL that already failed to load. */
export const shouldShowImage = (
  image: string | null | undefined,
  failedImage: string | null,
): image is string => !!image && image !== failedImage;

/** Links to uploaded photos are signed again every day. The file stays the same, so keep it. */
export const imageSource = (uri: string) =>
  uri.includes('X-Amz-Signature=') ? { uri, cacheKey: uri.split('?')[0] } : { uri };
