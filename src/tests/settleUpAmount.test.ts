import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { SettleUpPayment } from '~/components/Friend/SettleUpPayment';
import { readSettleUpAmount } from '~/utils/settleUp';

import { AMOUNT_CASES, CASE_LOCALES, expectedIn } from './fixtures/amountCases';

const renderAmountInput = (amount: string) => {
  const html = renderToStaticMarkup(
    React.createElement(SettleUpPayment, {
      currentUser: { id: 1, name: 'Ana' },
      friend: { id: 2, name: 'Ben' },
      isCurrentUserPaying: true,
      currency: 'EUR',
      amount,
      onAmountChange: () => undefined,
      date: '',
      onDateChange: () => undefined,
    }),
  );
  const input = /<input[^>]*inputMode="decimal"[^>]*>/i.exec(html)?.[0];
  assert.ok(input, 'the amount field is there');
  return input;
};

void describe('settle up amount', () => {
  void it('is a text field, as a number field drops the comma of 12,50 in English', () => {
    const input = renderAmountInput('12,50');
    assert.match(input, /type="text"/);
    assert.match(input, /value="12,50"/);
    assert.match(input, /aria-invalid="false"/);
  });

  void it('reads every amount like the add form', () => {
    AMOUNT_CASES.forEach((amountCase) =>
      CASE_LOCALES.forEach((locale, index) => {
        const { text, currency } = amountCase;
        const expected = expectedIn(amountCase, index);
        assert.deepEqual(
          readSettleUpAmount(text, { currency, locale }),
          { value: expected ?? 0, isInvalid: null === expected },
          `${text} ${currency} in ${locale}`,
        );
      }),
    );
  });

  void it('accepts every key on the way to 1234,56', () => {
    const text = '1234,56';
    [...text].forEach((_, index) => {
      const typed = text.slice(0, index + 1);
      assert.match(renderAmountInput(typed), /aria-invalid="false"/, typed);
    });
  });

  void it('reads its own currency and refuses another one', () => {
    ['EUR 12,50', '12,50 €'].forEach((text) =>
      assert.equal(readSettleUpAmount(text, { currency: 'EUR' }).value, 12.5, text),
    );
    ['USD 12,50', '12.50 USD', '$12.50'].forEach((text) => {
      assert.equal(readSettleUpAmount(text, { currency: 'EUR' }).value, 0, text);
      assert.match(renderAmountInput(text), /aria-invalid="true"/, text);
    });
  });

  void it('refuses a payment that is negative, too large or not an amount', () => {
    ['-5', '21474836.48', '1e3', '1,2,3', '12,50 x', ','].forEach((text) => {
      assert.equal(readSettleUpAmount(text, { currency: 'EUR' }).value, 0, text);
      assert.match(renderAmountInput(text), /aria-invalid="true"/, text);
    });
  });

  void it('has nothing to save while empty, without marking it', () => {
    assert.deepEqual(readSettleUpAmount('', { currency: 'EUR' }), { value: 0, isInvalid: false });
  });
});
