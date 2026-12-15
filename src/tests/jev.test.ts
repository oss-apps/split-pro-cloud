import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CATEGORIES } from '~/lib/categories';
import { categoryAnswer, categoryRequest } from '~/server/jev';

void test('Jev receives one choice with only the description as state and all stored keys', () => {
  const body = categoryRequest('Weekly groceries');
  assert.equal(body.model, 'jev-latest');
  assert.equal(body.state, 'Weekly groceries');
  assert.deepEqual(Object.keys(body.questions), ['category']);
  assert.equal(body.questions.category.type, 'choice');
  const expected = Object.entries(CATEGORIES).flatMap(([key, items]) =>
    items.map((item) => (item === 'other' ? key : item)),
  );
  assert.deepEqual(
    Object.keys(body.questions.category.criteria).sort(),
    ['general', ...expected].sort(),
  );
});

void test('System One choice maps by question name, category key and confidence, not probability', () => {
  // https://docs.typesafe.ai/api/system-one — 200 response, Choice example.
  const sample = {
    model: 'jev-latest',
    answers: {
      tone: {
        type: 'choice',
        choice: 'calm',
        confidence: 0.7,
        probabilities: { angry: 0.15, calm: 0.8, excited: 0.05 },
      },
    },
    usage: { input_tokens: 120, output_tokens: 12 },
  };
  assert.equal(categoryAnswer(sample), 'general');
  const answer = {
    ...sample.answers.tone,
    choice: 'groceries',
    probabilities: { food: 0.15, groceries: 0.8, general: 0.05 },
  };
  const read = (changes: Partial<typeof answer>) =>
    categoryAnswer({ ...sample, answers: { category: { ...answer, ...changes } } });
  assert.equal(read({}), 'groceries');
  assert.equal(read({ confidence: 0.6 }), 'groceries');
  assert.equal(read({ confidence: 0.59 }), 'general');
  assert.equal(read({ choice: 'unknown' }), 'general');
  assert.equal(read({ choice: 'constructor' }), 'general');
  assert.equal(categoryAnswer(null), 'general');
});
