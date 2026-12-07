/** Whether to show the photo: there is one, and it isn't the URL that already failed to load. */
export const shouldShowImage = (
  image: string | null | undefined,
  failedImage: string | null,
): image is string => !!image && image !== failedImage;
