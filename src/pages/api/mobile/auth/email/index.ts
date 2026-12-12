import { z } from 'zod';

import { getEmailClientIp } from '~/server/clientIp';
import { MobileAuthError, mobileAuthRoute, parseInput, sendEmailCode } from '~/server/mobileAuth';
import { classifyPlatform } from '~/server/platformActivity';

const bodySchema = z.object({ email: z.string().max(320) });

export default mobileAuthRoute('POST', async (req, res) => {
  // The shipped apps use native HTTP stacks. This screens out browsers, not forged headers;
  // the same Postgres quotas as the web still apply.
  const platform = classifyPlatform(req.headers['user-agent']);
  if ('IOS' !== platform && 'ANDROID' !== platform) {
    throw new MobileAuthError(403, 'Please request a code in the SplitPro app or on the sign-in page.');
  }
  const { email } = parseInput(bodySchema, req.body);

  await sendEmailCode(email, getEmailClientIp(req));
  res.status(200).json({ ok: true });
});
