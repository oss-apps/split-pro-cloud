import { PrismaClient } from '@prisma/client';

import { env } from '~/env';
import { signedImageUrl } from '~/server/imageLinks';

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

/**
 * Photos are read as signed links in `image`, wherever a group or user is loaded, so a storage key
 * never reaches a client. Filters and writes still take the key; read it with raw SQL. Same types
 * either way.
 */
const withImageLinks = (client: PrismaClient) =>
  client
    .$extends({
      result: {
        group: {
          image: { needs: { image: true }, compute: ({ image }) => signedImageUrl(image) },
        },
        user: {
          image: {
            needs: { image: true, photo: true },
            compute: ({ image, photo }) => signedImageUrl(photo) ?? image,
          },
        },
      },
    })
    // After `image`, which still gets the key
    .$extends({
      result: { user: { photo: { needs: { photo: true }, compute: () => null } } },
    }) as unknown as PrismaClient;

export const db =
  globalForPrisma.prisma ??
  withImageLinks(
    new PrismaClient({
      log: env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
    }),
  );

if (env.NODE_ENV !== 'production') globalForPrisma.prisma = db;
