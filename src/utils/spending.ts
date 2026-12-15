import type { getSpending } from '~/server/api/services/spending';

type Spending = Awaited<ReturnType<typeof getSpending>>;

/** Hermes doesn't provide NumberFormat.formatToParts. Format whole units, then insert exact cents. */
export const formatSpending = (amount: bigint, locale?: string) => {
  const cents = amount < 0n ? -amount : amount;
  const fraction = (cents % 100n).toString().padStart(2, '0');
  const whole = cents / 100n;
  const formatter = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const formatted =
    whole <= Number.MAX_SAFE_INTEGER
      ? formatter.format(Number(whole))
      : `${whole}${formatter.format(0).slice(-3)}`;
  return `${amount < 0n ? '-' : ''}${formatted.slice(0, -2)}${fraction}`;
};

export const spendingMonth = (data: Spending, selected: string | undefined, locale?: string) => {
  const index = Math.max(
    0,
    data.months.findIndex(({ month }) => month === selected),
  );
  const current = data.months[index];
  if (!current) return null;

  return {
    label: new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(
      new Date(`${current.month}-01T12:00:00`),
    ),
    previous: data.months[index + 1]?.month,
    next: data.months[index - 1]?.month,
    currencies: current.currencies.map(({ currency, total, categories }) => {
      const magnitude = (n: bigint) => (n < 0n ? -n : n);
      const max = categories.reduce(
        (largest, { amount }) => (magnitude(amount) > largest ? magnitude(amount) : largest),
        1n,
      );
      return {
        currency,
        total: formatSpending(total, locale),
        categories: categories.map(({ category, amount }) => ({
          category,
          amount: formatSpending(amount, locale),
          width: `${Number((magnitude(amount) * 10000n) / max) / 100}%` as const,
        })),
      };
    }),
  };
};
