import { type NextPage } from 'next';
import { type User } from 'next-auth';
import { z } from 'zod';

import { MAX_SPLITWISE_BALANCES, MAX_SPLITWISE_GROUP_MEMBERS } from '~/server/api/inputLimits';
import { type api } from '~/utils/api';

// eslint-disable-next-line @typescript-eslint/ban-types
export type NextPageWithUser<T = {}> = NextPage<{ user: User } & T> & {
  auth: boolean;
  /**
   * Starts the page's queries while _app waits for the session. Must match the useQuery calls that
   * run on opening the page. The address comes as its parts: ['', 'groups', '61'].
   */
  prefetch?: (utils: ReturnType<typeof api.useUtils>, path: string[]) => void;
};

/** A page outside sign-in that still shows in the user's language (the rest of the site is English). */
export type TranslatedPage = { translated?: boolean };

export type PushMessage = { title: string; message: string };

export type SplitwisePicture = {
  small: string;
  medium: string;
  large: string;
};

export type SplitwiseBalance = {
  currency_code: string;
  amount: string;
};

export type SplitwiseUser = {
  id: number;
  first_name: string;
  last_name: string | null;
  email: string;
  balance: SplitwiseBalance[];
  picture: SplitwisePicture;
};

export type SplitwiseGroup = {
  id: number;
  name: string;
  members: SplitwiseUser[];
};

/** Lengths far beyond anything Splitwise exports, so a request can't carry huge strings. */
const MAX_SPLITWISE_NAME = 500;
const MAX_SPLITWISE_URL = 2000;

const SplitwisePictureSchema = z.object({
  small: z.string().max(MAX_SPLITWISE_URL),
  medium: z.string().max(MAX_SPLITWISE_URL),
  large: z.string().max(MAX_SPLITWISE_URL),
});

const SplitwiseBalanceSchema = z.object({
  currency_code: z.string().max(10),
  amount: z.string().max(50),
});

export const SplitwiseUserSchema = z.object({
  id: z.number(),
  first_name: z.string().max(MAX_SPLITWISE_NAME),
  last_name: z.string().max(MAX_SPLITWISE_NAME).nullable(),
  email: z.string().max(320).email(),
  balance: z.array(SplitwiseBalanceSchema).max(MAX_SPLITWISE_BALANCES),
  picture: SplitwisePictureSchema,
});

export const SplitwiseGroupSchema = z.object({
  id: z.number(),
  name: z.string().max(MAX_SPLITWISE_NAME),
  members: z.array(SplitwiseUserSchema).max(MAX_SPLITWISE_GROUP_MEMBERS),
});
