import { Prisma } from '@prisma/client';

import { db } from '~/server/db';
import { getCanonicalTimeZone } from '~/utils/recurrence';

/**
 * Browsers report some zones by their old names (Chrome: "Asia/Calcutta"), and a PostgreSQL built
 * on Debian's tzdata no longer knows them: `AT TIME ZONE 'Asia/Calcutta'` fails. These are the
 * zones whose ICU name differs from the current IANA one.
 */
const CURRENT_NAMES: Record<string, string> = {
  'Africa/Asmera': 'Africa/Asmara',
  'America/Buenos_Aires': 'America/Argentina/Buenos_Aires',
  'America/Catamarca': 'America/Argentina/Catamarca',
  'America/Coral_Harbour': 'America/Atikokan',
  'America/Cordoba': 'America/Argentina/Cordoba',
  'America/Godthab': 'America/Nuuk',
  'America/Indianapolis': 'America/Indiana/Indianapolis',
  'America/Jujuy': 'America/Argentina/Jujuy',
  'America/Louisville': 'America/Kentucky/Louisville',
  'America/Mendoza': 'America/Argentina/Mendoza',
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Atlantic/Faeroe': 'Atlantic/Faroe',
  'Australia/Currie': 'Australia/Hobart',
  'Europe/Kiev': 'Europe/Kyiv',
  'Europe/Uzhgorod': 'Europe/Kyiv',
  'Europe/Zaporozhye': 'Europe/Kyiv',
  'Pacific/Enderbury': 'Pacific/Kanton',
  'Pacific/Ponape': 'Pacific/Pohnpei',
  'Pacific/Truk': 'Pacific/Chuuk',
};

let known: Promise<Set<string>> | null = null;
const knownZones = () =>
  (known ??= db.$queryRaw<{ name: string }[]>`SELECT name FROM pg_timezone_names`
    .then((rows) => new Set(rows.map(({ name }) => name)))
    .catch((error: unknown) => {
      known = null;
      throw error;
    }));

/** Minutes east of UTC in a zone at an instant. */
const offsetMinutes = (timeZone: string, at: Date) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    })
      .formatToParts(at)
      .map(({ type, value }) => [type, Number(value)]),
  ) as Partial<Record<string, number>>;
  const { year = 1970, month = 1, day = 1, hour = 0, minute = 0 } = parts;
  const local = Date.UTC(year, month - 1, day, hour, minute);
  return Math.round((local - Math.floor(at.getTime() / 60_000) * 60_000) / 60_000);
};

/**
 * A zone for `AT TIME ZONE`: the name if the database knows it (or its current name), else the
 * zone's offset today, so a zone the database lacks still groups by the right day.
 */
export const pgTimeZone = async (timeZone: string): Promise<Prisma.Sql> => {
  const zones = await knownZones();
  const canonical = getCanonicalTimeZone(timeZone) ?? timeZone;
  const name = [timeZone, canonical, CURRENT_NAMES[canonical], CURRENT_NAMES[timeZone]].find(
    (candidate) => candidate && zones.has(candidate),
  );
  if (name) return Prisma.sql`${name}`;
  return Prisma.sql`make_interval(mins => ${offsetMinutes(canonical, new Date())}::int)`;
};
