import { z } from 'zod';

import { getClientIp } from '~/server/clientIp';
import { emailProof, nativePlatform, verifyEmailProof } from '~/server/emailAttestation';
import { mobileAuthRoute, parseInput, sendEmailCode } from '~/server/mobileAuth';

const bodySchema = z.object({ email: z.string().max(320), proof: emailProof.optional() }).strict();

export default mobileAuthRoute('POST', async (req, res) => {
  const platform = nativePlatform(req.headers['user-agent']);
  const { email, proof } = parseInput(bodySchema, req.body);
  if (proof) await verifyEmailProof(platform, email, proof);

  await sendEmailCode(email, getClientIp(req), !!proof);
  res.status(200).json({ ok: true });
});
