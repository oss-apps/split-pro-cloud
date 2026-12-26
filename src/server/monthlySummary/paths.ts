/** Where the monthly summary email's unsubscribe links go. Kept apart so pages can import them. */

/** The page the footer link opens; it asks before unsubscribing, so link scanners can't. */
export const UNSUBSCRIBE_PAGE_PATH = '/unsubscribe';
/** RFC 8058 one-click endpoint for the List-Unsubscribe header (POST only). */
export const UNSUBSCRIBE_API_PATH = '/api/email/unsubscribe';
