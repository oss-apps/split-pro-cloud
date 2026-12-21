import { z } from 'zod/v4';

import { submitFeedback } from '~/server/api/services/feedbackService';

import { defineOperation } from '../operation';
import { consumeFeedbackLimit } from '../rateLimits';

const THANKS = 'Thanks, we read everything and reply by email.';

/**
 * Feedback from the signed-in person to the SplitPro team, saved like feedback sent in the app.
 * Read access is enough: it touches no money data.
 */
export const sendFeedback = defineOperation({
  name: 'send_feedback',
  title: 'Send feedback to SplitPro',
  description:
    "Sends feedback (a bug, an idea, a question) from the user to the SplitPro team, who reply by email to the user's account email. Before calling it, show the user the exact message you will send and call it only after they say yes. Write it in the user's own words. Don't include other people's names, amounts or expense details unless the user asked you to. At most 5 an hour.",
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
        .describe('The feedback, exactly as the user approved it'),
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
