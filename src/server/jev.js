import { z } from 'zod';

// Kept independent of server config so the evaluation script runs the same request and threshold.
export const criteria = {
  general: 'Unclear or no matching category',
  entertainment: 'Other entertainment or leisure',
  games: 'Video or board games',
  movies: 'Cinema, TV or video streaming',
  music: 'Music, concerts or audio streaming',
  sports: 'Sports, fitness or gym',
  food: 'Other food or snacks',
  diningOut: 'Restaurants, cafes, takeout or food delivery',
  groceries: 'Groceries, supermarkets or ingredients',
  liquor: 'Beer, wine or spirits',
  home: 'Other household costs',
  electronics: 'Devices and appliances',
  furniture: 'Furniture or furnishings',
  supplies: 'Household supplies',
  maintenance: 'Home repairs or upkeep',
  mortgage: 'Home loan payment',
  pets: 'Pet food, supplies or vet',
  rent: 'Housing rent',
  services: 'Home services',
  life: 'Other personal expenses',
  childcare: 'Daycare or babysitting',
  clothing: 'Clothes and shoes',
  education: 'School, tuition or books',
  gifts: 'Presents or donations',
  medical: 'Healthcare or pharmacy',
  taxes: 'Tax payments',
  travel: 'Other travel or lodging',
  bus: 'Bus or coach tickets',
  train: 'Rail or metro fares',
  car: 'Car rental, repairs or tolls',
  fuel: 'Vehicle fuel, gasoline or charging',
  parking: 'Parking fees',
  plane: 'Flights or airline fees',
  taxi: 'Taxi, cab or rideshare',
  utilities: 'Other utility bills',
  cleaning: 'Cleaning or laundry',
  electricity: 'Power bill',
  gas: 'Natural gas for heating or cooking',
  internet: 'Broadband or Wi-Fi',
  trash: 'Garbage collection',
  phone: 'Phone bill or mobile plan',
  water: 'Water or sewer bill',
};

/** @param {string} description */
export const categoryRequest = (description) => ({
  model: 'jev-latest',
  state: description,
  questions: {
    category: {
      type: 'choice',
      instructions: 'Which category best describes this expense? Prefer the most specific match.',
      criteria,
    },
  },
});

const choice = z.object({
  type: z.literal('choice'),
  choice: z.string().refine((key) => Object.hasOwn(criteria, key)),
  confidence: z.number().min(0.6).max(1),
  probabilities: z.record(z.number()),
});
const result = z.object({ answers: z.object({ category: choice }) });

/** @param {unknown} response */
export const categoryAnswer = (response) => {
  const parsed = result.safeParse(response);
  return parsed.success ? parsed.data.answers.category.choice : 'general';
};

/**
 * @param {object} request
 * @param {string} apiKey
 * @param {AbortSignal} signal
 * @returns {Promise<unknown>}
 */
export const askJev = async (request, apiKey, signal) => {
  const response = await fetch('https://api.typesafe.ai/v1/systemone', {
    method: 'POST',
    cache: 'no-store',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    signal,
  });
  if (!response.ok) throw new Error(`TypeSafe HTTP ${response.status}`);
  return response.json();
};

/**
 * @param {string} description
 * @param {string} apiKey
 * @param {AbortSignal} signal
 */
export const classifyExpense = async (description, apiKey, signal) =>
  categoryAnswer(await askJev(categoryRequest(description), apiKey, signal));
