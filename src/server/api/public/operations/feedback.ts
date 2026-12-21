import { z } from 'zod/v4';

import { submitFeedback } from '~/server/api/services/feedbackService';

import { defineOperation } from '../operation';
import { consumeFeedbackLimit } from '../rateLimits';

const THANKS = 'Sent to the SplitPro team.';

/**
 * Feedback from the signed-in person to the SplitPro team, saved like feedback sent in the app.
 * Read access is enough: it touches no money data.
 */
export const sendFeedback = defineOperation({
  name: 'send_feedback',
  title: 'Send feedback to SplitPro',
  description:
    "Send feedback to the SplitPro team. Show the user the exact message first and send only after they say yes. Use their own words, and leave out other people's names, amounts, or expense details unless they asked.",
  scope: 'read',
  readOnly: false,
  destructive: false,
  input: z
    .object({
      message: z
        .string()
        .trim()
        .min(1)
        .max(4000)
        .describe('The exact feedback message the user approved, up to 4,000 characters.'),
    })
    .strict(),
  output: z.object({ id: z.string(), message: z.string() }),
  rest: { method: 'POST', path: '/feedback' },
  summarize: (output) => output.message,
  handler: async ({ principal }, input) => {
    await consumeFeedbackLimit(principal.user.id);
    const { credential } = principal;
    const { id } = await submitFeedback(
      principal.user,
      {
        feedback: input.message,
        sourceName: 'oauth' === credential.kind ? credential.name : `API key "${credential.name}"`,
      },
      'oauth' === credential.kind ? 'mcp' : 'api',
    );
    return { id, message: THANKS };
  },
});
