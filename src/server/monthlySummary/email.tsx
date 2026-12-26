/**
 * The monthly summary email as one React Email component, rendered to HTML and plain text with
 * the unsubscribe headers. Pure (no env or db), so tests and the preview script can render it.
 * Wording comes from `copy.ts`.
 *
 * Light by default; mail apps that support `prefers-color-scheme` (Apple Mail, iOS Mail, Outlook
 * on Mac) get the dark palette from the <style> block. Gmail web ignores it and keeps the light one.
 */
// Imported for scripts and tests run with tsx, which compile JSX to React.createElement.
import React from 'react';
import {
  Body,
  Button,
  Column,
  Container,
  Head,
  Html,
  Img,
  Link,
  Preview,
  Row,
  Section,
  Text,
  render,
  toPlainText,
} from 'react-email';

import { MONTHLY_SUMMARY_COPY as COPY } from './copy';
import { type MonthKey, monthName, monthNameWithYear } from './month';
import { type Money, type MonthlySummary, type SummaryLine } from './summary';

/**
 * The app's colour tokens (mobile/src/theme/palette.ts, src/styles/globals.css) as hex. Green is
 * money owed to you, red money you owe; the button is the signal orange with ink text, as in the app.
 */
export const EMAIL_COLORS = {
  light: {
    page: '#e9ebea',
    card: '#f8f9f8',
    inset: '#e1e3e1',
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
    label: '#f6f7f5',
    secondary: '#b7bbb8',
    positive: '#98d2b4',
    negative: '#ff8762',
    link: '#ff8762',
  },
  signal: '#ff602a',
  ink: '#202221',
} as const;

export type MonthlySummaryRecipient = { name: string | null };

export type MonthlySummaryLinks = {
  /** https://splitpro.app/balances. */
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

/** "USD 1,234.56", like the app (code, not symbol: "$" is ambiguous). Always unsigned. */
export const formatMoney = ({ currency, amount }: Money) =>
  `${currency.toUpperCase()} ${(Math.abs(amount) / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const amountLabel = (money: Money) => (0 < money.amount ? COPY.friendOwesYou : COPY.youOweFriend);

/** A line's amounts by direction (owed to the reader first), each with its label once. */
const directions = (line: SummaryLine) =>
  [
    line.amounts.filter((money) => 0 < money.amount),
    line.amounts.filter((money) => 0 > money.amount),
  ]
    .filter((amounts) => amounts.length)
    .map((amounts) => ({ label: amountLabel(amounts[0]!), amounts }));

export const monthlySummarySubject = (summary: MonthlySummary, month: MonthKey) => {
  const name = monthName(month);
  const [only, ...rest] = summary.totals;
  if (!only && !summary.hasBalances) {
    return COPY.subject.settled(name);
  }
  // Several currencies, or balances that cancel out: no one amount says it, and nobody's settled.
  if (!only || rest.length) {
    return COPY.subject.mixed(name);
  }
  return 0 < only.amount
    ? COPY.subject.owed(name, formatMoney(only))
    : COPY.subject.owe(name, formatMoney(only));
};

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const L = EMAIL_COLORS.light;
const D = EMAIL_COLORS.dark;

/** Dark palette for clients that support it; classes carry it since inline styles win otherwise. */
const STYLE = `
:root { color-scheme: light dark; supported-color-schemes: light dark; }
@media (prefers-color-scheme: dark) {
  /* <Body> repeats its background on the cell it wraps the email in. */
  .bg-page, .bg-page > table > tbody > tr > td { background-color: ${D.page} !important; }
  .bg-card { background-color: ${D.card} !important; }
  .bg-inset { background-color: ${D.inset} !important; }
  .c-label { color: ${D.label} !important; }
  .c-secondary { color: ${D.secondary} !important; }
  .c-positive { color: ${D.positive} !important; }
  .c-negative { color: ${D.negative} !important; }
  .c-link { color: ${D.link} !important; }
}
@media (max-width: 480px) {
  .pad-card { padding: 20px 16px !important; }
  .amount-big { font-size: 22px !important; }
}`;

const moneyClass = (amount: number) => (0 < amount ? 'c-positive' : 'c-negative');
const moneyColor = (amount: number) => (0 < amount ? L.positive : L.negative);

const paragraph = { margin: '0 0 8px', fontSize: '16px', lineHeight: '24px', color: L.label };

const Totals = ({ summary }: { summary: MonthlySummary }) => {
  if (!summary.totals.length) {
    return (
      <Text className="c-label" style={{ ...paragraph, margin: '0 0 20px', fontWeight: 600 }}>
        {summary.hasBalances ? COPY.allSquare : COPY.settledUp}
      </Text>
    );
  }

  const blocks = [
    { label: COPY.youAreOwed, amounts: summary.totals.filter((money) => 0 < money.amount) },
    { label: COPY.youOwe, amounts: summary.totals.filter((money) => 0 > money.amount) },
  ].filter((block) => block.amounts.length);

  return (
    <Section
      className="bg-inset"
      style={{ backgroundColor: L.inset, borderRadius: '12px', margin: '12px 0 24px' }}
    >
      <Row>
        <Column style={{ padding: '16px 16px 4px' }}>
          {blocks.map((block) => (
            <div key={block.label} style={{ padding: '0 0 12px' }}>
              <div
                className="c-secondary"
                style={{ fontSize: '13px', lineHeight: '18px', color: L.secondary }}
              >
                {block.label}
              </div>
              {block.amounts.map((money) => (
                <div
                  key={money.currency}
                  className={`amount-big ${moneyClass(money.amount)}`}
                  style={{
                    fontSize: '26px',
                    lineHeight: '34px',
                    fontWeight: 700,
                    color: moneyColor(money.amount),
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {formatMoney(money)}
                </div>
              ))}
            </div>
          ))}
        </Column>
      </Row>
    </Section>
  );
};

/** The people behind the totals: no rules between rows, just spacing. */
const People = ({ summary }: { summary: MonthlySummary }) => {
  if (!summary.people.length) {
    return null;
  }
  return (
    <Section style={{ margin: '0 0 20px' }}>
      <Text
        className="c-secondary"
        style={{
          margin: '0 0 2px',
          fontSize: '13px',
          lineHeight: '18px',
          fontWeight: 600,
          letterSpacing: '0.04em',
          textTransform: 'uppercase',
          color: L.secondary,
        }}
      >
        {COPY.people}
      </Text>
      {summary.people.map((line, index) => (
        <Row key={`${line.name}-${index}`}>
          <Column
            className="c-label"
            valign="top"
            style={{
              padding: '6px 12px 6px 0',
              fontSize: '15px',
              lineHeight: '22px',
              color: L.label,
            }}
          >
            {line.name}
          </Column>
          <Column
            align="right"
            valign="top"
            style={{ padding: '6px 0', fontSize: '15px', lineHeight: '22px', whiteSpace: 'nowrap' }}
          >
            {directions(line).flatMap(({ label, amounts }) =>
              amounts.map((money, position) => (
                <div key={`${label}-${money.currency}`}>
                  {0 === position ? (
                    <span className="c-secondary" style={{ color: L.secondary }}>
                      {label}{' '}
                    </span>
                  ) : null}
                  <span
                    className={moneyClass(money.amount)}
                    style={{
                      color: moneyColor(money.amount),
                      fontWeight: 600,
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    {formatMoney(money)}
                  </span>
                </div>
              )),
            )}
          </Column>
        </Row>
      ))}
      {summary.morePeople ? (
        <Text
          className="c-secondary"
          style={{ margin: '6px 0 0', fontSize: '14px', lineHeight: '20px', color: L.secondary }}
        >
          {COPY.andMore(summary.morePeople)}
        </Text>
      ) : null}
    </Section>
  );
};

export type MonthlySummaryEmailProps = {
  summary: MonthlySummary;
  month: MonthKey;
  recipient: MonthlySummaryRecipient;
  links: MonthlySummaryLinks;
};

export const MonthlySummaryEmail = ({
  summary,
  month,
  recipient,
  links,
}: MonthlySummaryEmailProps) => {
  const name = monthName(month);
  const activity = COPY.activity(name, summary.activity.expenses, summary.activity.settlements);

  return (
    <Html lang="en">
      <Head>
        <meta name="color-scheme" content="light dark" />
        <meta name="supported-color-schemes" content="light dark" />
        <style dangerouslySetInnerHTML={{ __html: STYLE }} />
      </Head>
      <Preview>{COPY.preheader(name)}</Preview>
      <Body
        className="bg-page"
        style={{ margin: 0, padding: 0, backgroundColor: L.page, fontFamily: FONT }}
      >
        <Container style={{ maxWidth: '560px', padding: '24px 12px' }}>
          <Section style={{ padding: '0 4px 16px' }}>
            <Row>
              <Column style={{ width: '40px' }} valign="middle" data-skip-in-text="true">
                <Img
                  src={links.logo}
                  width="32"
                  height="32"
                  alt=""
                  style={{ display: 'block', border: 0, borderRadius: '8px' }}
                />
              </Column>
              <Column
                className="c-label"
                valign="middle"
                style={{ fontSize: '17px', lineHeight: '24px', fontWeight: 700, color: L.label }}
              >
                SplitPro
              </Column>
              <Column
                className="c-secondary"
                align="right"
                valign="middle"
                style={{ fontSize: '14px', lineHeight: '20px', color: L.secondary }}
              >
                {monthNameWithYear(month)}
              </Column>
            </Row>
          </Section>

          <Section
            className="pad-card bg-card"
            style={{ backgroundColor: L.card, borderRadius: '16px', padding: '28px 24px' }}
          >
            <Text className="c-label" style={paragraph}>
              {COPY.greeting(recipient.name)}
            </Text>
            <Text className="c-label" style={{ ...paragraph, margin: '0 0 12px' }}>
              {COPY.intro(name)}
            </Text>
            <Totals summary={summary} />
            <People summary={summary} />
            {activity ? (
              <Text
                className="c-secondary"
                style={{
                  margin: '0 0 24px',
                  fontSize: '15px',
                  lineHeight: '22px',
                  color: L.secondary,
                }}
              >
                {activity}
              </Text>
            ) : null}
            <Button
              href={links.open}
              style={{
                backgroundColor: EMAIL_COLORS.signal,
                color: EMAIL_COLORS.ink,
                borderRadius: '10px',
                padding: '13px 26px',
                fontSize: '16px',
                lineHeight: '22px',
                fontWeight: 600,
              }}
            >
              {COPY.button}
            </Button>
          </Section>

          <Section style={{ padding: '20px 16px 8px', textAlign: 'center' }}>
            <Text
              className="c-secondary"
              style={{ margin: 0, fontSize: '13px', lineHeight: '19px', color: L.secondary }}
            >
              {COPY.footer.why}
              <br />
              <Link
                href={links.unsubscribePage}
                className="c-link"
                style={{ color: L.link, textDecoration: 'underline' }}
              >
                {COPY.footer.unsubscribe}
              </Link>{' '}
              &middot; {COPY.footer.settingsHint}
            </Text>
          </Section>
        </Container>
      </Body>
    </Html>
  );
};

/** Subject, HTML, plain text (from the same component) and the unsubscribe headers. */
export const renderMonthlySummaryEmail = async (
  props: MonthlySummaryEmailProps,
): Promise<RenderedEmail> => {
  const html = await render(<MonthlySummaryEmail {...props} />);
  return {
    subject: monthlySummarySubject(props.summary, props.month),
    html,
    text: toPlainText(html),
    headers: {
      'List-Unsubscribe': `<${props.links.unsubscribeOneClick}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
};
