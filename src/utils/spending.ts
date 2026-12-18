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
