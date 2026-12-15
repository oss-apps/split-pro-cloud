import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { defaultArt, keywordArt, scenes } from '~/utils/paperArt';
import { askJev } from './jev';

const criteria = {
  ...Object.fromEntries(scenes.map(({ id, title }) => [id, title])),
  none: 'No clear match, including personal names',
};
const answer = z.object({
  answers: z.object({
    scene: z.object({
      type: z.literal('choice'),
      choice: z.string(),
      confidence: z.number().min(0.7).max(1),
    }),
  }),
});

export const requestScene = (name: string, key: string, signal: AbortSignal) =>
  askJev(
    {
      model: 'jev-latest',
      state: name,
      questions: {
        scene: {
          type: 'choice',
          instructions: 'Which illustration best fits this group name? Choose none if unsure.',
          criteria,
        },
      },
    },
    key,
    signal,
  );

type Lookup = (name: string) => Promise<unknown>;
export const liveLookup =
  (userId: number): Lookup =>
  async (name) => {
    const key = process.env.TYPESAFE_API_KEY?.trim();
    if (!key) return;
    const { consumeRateLimit } = await import('./rateLimit');
    const signal = AbortSignal.timeout(1500);
    const { allowed } = await consumeRateLimit(
      { name: 'group-art', limit: 30, windowSeconds: 60 },
      String(userId),
    );
    if (allowed && !signal.aborted) return requestScene(name, key, signal);
  };

/** Resolve before acquiring any database locks. An unmatched group needs its generated id. */
export const matchArt = async (name: string, lookup?: Lookup) => {
  const keyword = keywordArt(name);
  if (keyword) return { artKey: keyword, artSource: 'keyword' as const };
  if (lookup && name.trim() && name.length <= 500) {
    try {
      const parsed = answer.safeParse(await lookup(name));
      if (parsed.success) {
        const id = parsed.data.answers.scene.choice;
        if (id !== 'none' && Object.hasOwn(criteria, id)) {
          return { artKey: `scenes/${id}`, artSource: 'jev' as const };
        }
      }
    } catch {
      // Artwork is optional. Never fail a group write or log a private name.
    }
  }
  return null;
};

export const seededArt = (id: number) => ({
  artKey: defaultArt(id),
  artSource: 'default' as const,
});

export const createGroupWithArt = async (
  tx: Prisma.TransactionClient,
  data: Prisma.GroupUncheckedCreateInput,
  art: Awaited<ReturnType<typeof matchArt>>,
) => {
  const group = await tx.group.create({ data: { ...data, ...art } });
  return art ? group : tx.group.update({ where: { id: group.id }, data: seededArt(group.id) });
};
