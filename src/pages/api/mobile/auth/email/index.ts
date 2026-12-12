import { z } from 'zod';

import { getClientIp } from '~/server/clientIp';
import { MobileAuthError, mobileAuthRoute, parseInput, sendEmailCode } from '~/server/mobileAuth';
import { classifyPlatform } from '~/server/platformActivity';

const bodySchema = z.object({ email: z.string().max(320) });

export default mobileAuthRoute('POST', async (req, res) => {
  // User-Agent is spoofable. Until the next store build adds App Attest / Play Integrity,
  // native signup attempts have a tighter cap inside the shared web + app budget.
  const platform = classifyPlatform(req.headers['user-agent']);
  if ('IOS' !== platform && 'ANDROID' !== platform) {
    throw new MobileAuthError(403, 'Please request a code in the SplitPro app or on the sign-in page.');
  }
  const { email } = parseInput(bodySchema, req.body);

  await sendEmailCode(email, getClientIp(req));
  res.status(200).json({ ok: true });
});
