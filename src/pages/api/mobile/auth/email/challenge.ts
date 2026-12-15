import { z } from 'zod';

import { getClientIp } from '~/server/clientIp';
import { issueEmailChallenge, nativePlatform } from '~/server/emailAttestation';
import { mobileAuthRoute, parseInput } from '~/server/mobileAuth';

const bodySchema = z.object({ email: z.string().min(1).max(320) });

export default mobileAuthRoute('POST', async (req, res) => {
  const platform = nativePlatform(req.headers['user-agent']);
  const { email } = parseInput(bodySchema, req.body);
  res.status(200).json({ challenge: await issueEmailChallenge(platform, email, getClientIp(req)) });
});
