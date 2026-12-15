import { createHash } from 'node:crypto';
import { env } from '~/env';
import { classifyExpense } from './jev';
import { consumeRateLimit } from './rateLimit';

const rule = { name: 'category-suggestion', limit: 60, windowSeconds: 60 };
const cache = new Map<string, { category: string; expires: number }>();

export const suggestCategory = async (userId: number, description: string) => {
  const apiKey = env.TYPESAFE_API_KEY;
  const text = description.trim();
  if (!apiKey || text.length < 3 || text.length > 500) return 'general';

  // Bound the entire lookup, including the rate-limit check, before the write transaction.
  const signal = AbortSignal.timeout(1500);
  const lookup = async () => {
    const { allowed } = await consumeRateLimit(rule, String(userId));
    if (!allowed || signal.aborted) return 'general';
    const key = createHash('sha256').update(`${userId}:${text}`).digest('hex');
    const cached = cache.get(key);
    if (cached && cached.expires > Date.now()) return cached.category;

    const category = await classifyExpense(text, apiKey, signal);
    if (cache.size >= 1000) cache.clear();
    cache.set(key, { category, expires: Date.now() + 60_000 });
    return category;
  };
  const timeout = new Promise<string>((resolve) =>
    signal.addEventListener('abort', () => resolve('general'), { once: true }),
  );
  return Promise.race([lookup(), timeout]).catch(() => 'general');
};
