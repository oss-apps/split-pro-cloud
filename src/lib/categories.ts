/**
 * Expense categories as picked when adding an expense, grouped. `other` stores the group key
 * itself. Each key is translated as `categories.<key>`.
 */
export const CATEGORIES = {
  entertainment: ['games', 'movies', 'music', 'sports', 'other'],
  food: ['diningOut', 'groceries', 'liquor', 'other'],
  home: [
    'electronics',
    'furniture',
    'supplies',
    'maintenance',
    'mortgage',
    'pets',
    'rent',
    'services',
    'other',
  ],
  life: ['childcare', 'clothing', 'education', 'gifts', 'medical', 'taxes', 'other'],
  travel: ['bus', 'train', 'car', 'fuel', 'parking', 'plane', 'taxi', 'other'],
  utilities: ['cleaning', 'electricity', 'gas', 'internet', 'trash', 'phone', 'water', 'other'],
};

const CATEGORY_KEYS = new Set([
  'general',
  ...Object.entries(CATEGORIES).flatMap(([group, items]) => [
    group,
    ...items.filter((key) => 'other' !== key),
  ]),
]);

/** The translation key for a stored category, e.g. `categories.diningOut`; null if unknown. */
export const getCategoryLabelKey = (category: string) =>
  CATEGORY_KEYS.has(category) ? `categories.${category}` : null;
