import { adminApiRoute } from '~/server/adminApi';
import { clientIpDetails } from '~/server/clientIp';

export const config = { api: { bodyParser: false } };

export default adminApiRoute(['GET'], async (req, res) => {
  res.status(200).json(clientIpDetails(req));
});
