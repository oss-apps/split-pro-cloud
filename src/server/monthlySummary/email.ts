/**
 * Renders the monthly summary email: subject, HTML, plain text and the unsubscribe headers. Pure
 * (no env or db), so tests and the preview script can render it. Wording comes from `copy.ts`.
 *
 * The HTML is table-based with inline styles, so Gmail, Outlook and Apple Mail all show it the
 * same. Apple Mail and other clients that support `prefers-color-scheme` get the dark palette
 * from the <style> block; Gmail web ignores it and keeps the light one.
 */
import { MONTHLY_SUMMARY_COPY as COPY } from './copy';
import { type MonthKey, monthName, monthNameWithYear } from './month';
import { type Money, type MonthlySummary, type SummaryLine } from './summary';

/**
 * The app's colour tokens (mobile/src/theme/palette.ts, src/styles/globals.css) as hex, for
 * inline CSS. Green is money owed to you, red money you owe; the button is the signal orange with
 * ink text, as in the app.
 */
export const EMAIL_COLORS = {
  light: {
    page: '#e9ebea',
    card: '#f8f9f8',
    inset: '#e1e3e1',
    separator: '#d2d4d3',
    label: '#202221',
    secondary: '#5c615e',
    positive: '#226746',
    negative: '#b03411',
    link: '#ad3b0d',
  },
  dark: {
    page: '#242626',
    card: '#323534',
    inset: '#414543',
    separator: '#535755',
    label: '#f6f7f5',
    secondary: '#b7bbb8',
    positive: '#98d2b4',
    negative: '#ff8762',
    link: '#ff8762',
  },
  signal: '#ff602a',
  ink: '#202221',
} as const;

export type MonthlySummaryRecipient = {
  name: string | null;
  /** Never signed in: a friend added them. */
  invited: boolean;
  /** Who added them, for the invited intro. */
  addedBy?: string | null;
};

export type MonthlySummaryLinks = {
  /** Opens the app if installed (universal / app link), the website otherwise. */
  open: string;
  unsubscribePage: string;
  unsubscribeOneClick: string;
  /** A PNG; SVG doesn't show in Gmail. */
  logo: string;
};

export type RenderedEmail = {
  subject: string;
  html: string;
  text: string;
  /** RFC 2369 / RFC 8058: lets Gmail and Apple Mail show their own "Unsubscribe". */
  headers: Record<string, string>;
};

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** "USD 1,234.56", like the app (code, not symbol: "$" is ambiguous). Always unsigned. */
export const formatMoney = ({ currency, amount }: Money) =>
  `${currency.toUpperCase()} ${(Math.abs(amount) / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const lineName = (line: SummaryLine) => {
  if ('deleted-person' === line.kind) {
    return COPY.deletedUser;
  }
  if ('left-group' === line.kind) {
    return COPY.groupYouLeft;
  }
  return line.name ?? COPY.deletedUser;
};

/** A line's amounts by direction (owed to the reader first), each with its label once. */
const directions = (line: SummaryLine) =>
  [
    line.amounts.filter((money) => 0 < money.amount),
    line.amounts.filter((money) => 0 > money.amount),
  ]
    .filter((amounts) => amounts.length)
    .map((amounts) => ({ label: amountLabel(line, amounts[0]!), amounts }));

const amountLabel = (line: SummaryLine, money: Money) => {
  const isGroup = 'group' === line.kind || 'left-group' === line.kind;
  if (0 < money.amount) {
    return isGroup ? COPY.groupOwedToYou : COPY.friendOwesYou;
  }
  return isGroup ? COPY.groupYouOwe : COPY.youOweFriend;
};

export const monthlySummarySubject = (summary: MonthlySummary, month: MonthKey) => {
  const name = monthName(month);
  const [only, ...rest] = summary.totals;
  if (!only) {
    return COPY.subject.settled(name);
  }
  if (rest.length) {
    return COPY.subject.mixed(name);
  }
  return 0 < only.amount
    ? COPY.subject.owed(name, formatMoney(only))
    : COPY.subject.owe(name, formatMoney(only));
};

const introFor = (recipient: MonthlySummaryRecipient, month: MonthKey) =>
  recipient.invited
    ? COPY.invitedIntro(recipient.addedBy ?? null, monthName(month))
    : COPY.intro(monthName(month));

const whyFor = (recipient: MonthlySummaryRecipient) =>
  recipient.invited ? COPY.footer.whyInvited(recipient.addedBy ?? null) : COPY.footer.why;

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const L = EMAIL_COLORS.light;
const D = EMAIL_COLORS.dark;

/** Dark palette for clients that support it; classes carry it since inline styles win otherwise. */
const STYLE = `
:root { color-scheme: light dark; supported-color-schemes: light dark; }
body { margin: 0; padding: 0; }
a { text-decoration: none; }
@media (prefers-color-scheme: dark) {
  .bg-page { background-color: ${D.page} !important; }
  .bg-card { background-color: ${D.card} !important; }
  .bg-inset { background-color: ${D.inset} !important; }
  .c-label { color: ${D.label} !important; }
  .c-secondary { color: ${D.secondary} !important; }
  .c-positive { color: ${D.positive} !important; }
  .c-negative { color: ${D.negative} !important; }
  .c-link { color: ${D.link} !important; }
  .b-sep { border-color: ${D.separator} !important; }
}
@media (max-width: 480px) {
  .pad-card { padding: 20px 16px !important; }
  .amount-big { font-size: 22px !important; }
}`;

const moneyClass = (amount: number) => (0 < amount ? 'c-positive' : 'c-negative');
const moneyColor = (amount: number) => (0 < amount ? L.positive : L.negative);

const totalsHtml = (summary: MonthlySummary) => {
  if (!summary.totals.length) {
    const line = summary.hasBalances ? COPY.allSquare : COPY.settledUp;
    return `<p class="c-label" style="margin:0 0 20px;font-size:16px;line-height:24px;color:${L.label};font-weight:600;">${escapeHtml(line)}</p>`;
  }

  const block = (label: string, amounts: Money[]) =>
    amounts.length
      ? `<tr><td style="padding:0 0 12px;">
<div class="c-secondary" style="font-size:13px;line-height:18px;color:${L.secondary};">${escapeHtml(label)}</div>
${amounts
  .map(
    (money) =>
      `<div class="amount-big ${moneyClass(money.amount)}" style="font-size:26px;line-height:34px;font-weight:700;color:${moneyColor(money.amount)};font-variant-numeric:tabular-nums;">${escapeHtml(formatMoney(money))}</div>`,
  )
  .join('\n')}
</td></tr>`
      : '';

  const owed = summary.totals.filter((money) => 0 < money.amount);
  const owe = summary.totals.filter((money) => 0 > money.amount);

  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="bg-inset" style="background-color:${L.inset};border-radius:12px;margin:0 0 24px;">
<tr><td style="padding:16px 16px 4px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
${block(COPY.youAreOwed, owed)}
${block(COPY.youOwe, owe)}
</table>
</td></tr>
</table>`;
};

const linesHtml = (title: string, lines: SummaryLine[], more: number) => {
  if (!lines.length) {
    return '';
  }
  const rows = lines
    .map(
      (line) => `<tr>
<td class="c-label b-sep" valign="top" style="padding:10px 12px 10px 0;border-top:1px solid ${L.separator};font-size:15px;line-height:22px;color:${L.label};">${escapeHtml(lineName(line))}</td>
<td class="b-sep" align="right" valign="top" style="padding:10px 0;border-top:1px solid ${L.separator};font-size:15px;line-height:22px;white-space:nowrap;">${directions(
        line,
      )
        .flatMap(({ label, amounts }) =>
          amounts.map(
            (money, index) =>
              `<div>${0 === index ? `<span class="c-secondary" style="color:${L.secondary};">${escapeHtml(label)}</span> ` : ''}<span class="${moneyClass(money.amount)}" style="color:${moneyColor(money.amount)};font-weight:600;font-variant-numeric:tabular-nums;">${escapeHtml(formatMoney(money))}</span></div>`,
          ),
        )
        .join('')}</td>
</tr>`,
    )
    .join('\n');
  const moreRow = more
    ? `<tr><td colspan="2" class="c-secondary b-sep" style="padding:10px 0 0;border-top:1px solid ${L.separator};font-size:14px;line-height:20px;color:${L.secondary};">${escapeHtml(COPY.andMore(more))}</td></tr>`
    : '';

  return `<div class="c-secondary" style="margin:0 0 4px;font-size:13px;line-height:18px;font-weight:600;letter-spacing:0.04em;text-transform:uppercase;color:${L.secondary};">${escapeHtml(title)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px;">
${rows}
${moreRow}
</table>`;
};

export const renderMonthlySummaryEmail = ({
  summary,
  month,
  recipient,
  links,
}: {
  summary: MonthlySummary;
  month: MonthKey;
  recipient: MonthlySummaryRecipient;
  links: MonthlySummaryLinks;
}): RenderedEmail => {
  const subject = monthlySummarySubject(summary, month);
  const name = monthName(month);
  const activity = COPY.activity(name, summary.activity.expenses, summary.activity.settlements);
  const greeting = COPY.greeting(recipient.name);
  const intro = introFor(recipient, month);
  const why = whyFor(recipient);

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(subject)}</title>
<style>${STYLE}</style>
</head>
<body class="bg-page" style="margin:0;padding:0;background-color:${L.page};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(COPY.preheader(name))}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="bg-page" style="background-color:${L.page};font-family:${FONT};">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
<tr><td style="padding:0 4px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="middle" style="width:40px;"><img src="${escapeHtml(links.logo)}" width="32" height="32" alt="" style="display:block;border:0;border-radius:8px;"></td>
<td valign="middle" class="c-label" style="font-size:17px;line-height:24px;font-weight:700;color:${L.label};">SplitPro</td>
<td valign="middle" align="right" class="c-secondary" style="font-size:14px;line-height:20px;color:${L.secondary};">${escapeHtml(monthNameWithYear(month))}</td>
</tr></table>
</td></tr>
<tr><td class="bg-card pad-card" style="background-color:${L.card};border-radius:16px;padding:28px 24px;">
<p class="c-label" style="margin:0 0 8px;font-size:16px;line-height:24px;color:${L.label};">${escapeHtml(greeting)}</p>
<p class="c-label" style="margin:0 0 20px;font-size:16px;line-height:24px;color:${L.label};">${escapeHtml(intro)}</p>
${totalsHtml(summary)}
${linesHtml(COPY.people, summary.people, summary.morePeople)}
${linesHtml(COPY.groups, summary.groups, summary.moreGroups)}
${activity ? `<p class="c-secondary" style="margin:0 0 24px;font-size:15px;line-height:22px;color:${L.secondary};">${escapeHtml(activity)}</p>` : ''}
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td align="center" style="border-radius:10px;background-color:${EMAIL_COLORS.signal};">
<a href="${escapeHtml(links.open)}" target="_blank" style="display:inline-block;padding:13px 26px;font-size:16px;line-height:22px;font-weight:600;color:${EMAIL_COLORS.ink};text-decoration:none;border-radius:10px;">${escapeHtml(COPY.button)}</a>
</td></tr></table>
</td></tr>
<tr><td align="center" class="c-secondary" style="padding:20px 16px 8px;font-size:13px;line-height:19px;color:${L.secondary};">
${escapeHtml(why)}<br>
<a href="${escapeHtml(links.unsubscribePage)}" class="c-link" style="color:${L.link};text-decoration:underline;">${escapeHtml(COPY.footer.unsubscribe)}</a> &middot; ${escapeHtml(COPY.footer.settingsHint)}
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

  const textLines = (title: string, lines: SummaryLine[], more: number) =>
    lines.length
      ? [
          title,
          ...lines.map(
            (line) =>
              `- ${lineName(line)}: ${directions(line)
                .map(({ label, amounts }) => `${label} ${amounts.map(formatMoney).join(' + ')}`)
                .join('; ')}`,
          ),
          ...(more ? [`- ${COPY.andMore(more)}`] : []),
          '',
        ]
      : [];

  const owed = summary.totals.filter((money) => 0 < money.amount).map(formatMoney);
  const owe = summary.totals.filter((money) => 0 > money.amount).map(formatMoney);
  const text = [
    greeting,
    '',
    intro,
    '',
    ...(summary.totals.length
      ? [
          ...(owed.length ? [`${COPY.youAreOwed}: ${owed.join(', ')}`] : []),
          ...(owe.length ? [`${COPY.youOwe}: ${owe.join(', ')}`] : []),
        ]
      : [summary.hasBalances ? COPY.allSquare : COPY.settledUp]),
    '',
    ...textLines(COPY.people, summary.people, summary.morePeople),
    ...textLines(COPY.groups, summary.groups, summary.moreGroups),
    ...(activity ? [activity, ''] : []),
    `${COPY.button}: ${links.open}`,
    '',
    '--',
    why,
    `${COPY.footer.unsubscribe}: ${links.unsubscribePage}`,
    COPY.footer.settingsHint,
  ].join('\n');

  return {
    subject,
    html,
    text,
    headers: {
      'List-Unsubscribe': `<${links.unsubscribeOneClick}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
};
