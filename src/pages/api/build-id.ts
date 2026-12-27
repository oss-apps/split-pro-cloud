import { type NextApiRequest, type NextApiResponse } from 'next';

/** The build this server runs, for open tabs to notice a deploy (see src/hooks/useNewBuild.ts). */
export default function handler(_req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ buildId: process.env.APP_BUILD_ID });
}
