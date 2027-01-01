import { z } from 'zod';

// Allow a display name, but reject line breaks before trimming the header value.
export const monthlySummarySender = z
  .string()
  .regex(/^[^\r\n]+$/, 'MONTHLY_SUMMARY_FROM_EMAIL must be a single line')
  .trim()
  .min(1, 'MONTHLY_SUMMARY_FROM_EMAIL must not be blank');
