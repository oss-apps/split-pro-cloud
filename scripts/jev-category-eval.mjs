// TYPESAFE_API_KEY must be in the environment. Only synthetic descriptions go to Jev.
import { classifyExpense } from '../src/server/jev.js';

const apiKey = process.env.TYPESAFE_API_KEY;
if (!apiKey) throw new Error('Set TYPESAFE_API_KEY before running this evaluation.');

const examples = [
  ['Weekly groceries', 'groceries'],
  ['Grocery run at Aldi', 'groceries'],
  ['Milk, bread and eggs', 'groceries'],
  ['supermercado', 'groceries'],
  ['Lebensmittel', 'groceries'],
  ['December rent', 'rent'],
  ['Miete', 'rent'],
  ['Alquiler del piso', 'rent'],
  ['Uber to the airport', 'taxi'],
  ['Lyft home', 'taxi'],
  ['Taxi a la estación', 'taxi'],
  ['Flight to Lisbon', 'plane'],
  ['Airline baggage fee', 'plane'],
  ['Netflix', 'movies'],
  ['Cinema tickets', 'movies'],
  ['Spotify family plan', 'music'],
  ['Dinner', 'diningOut'],
  ['Sunday brunch', 'diningOut'],
  ['Uber Eats pizza', 'diningOut'],
  ['chai', 'diningOut'],
  ['Café con leche', 'diningOut'],
  ['Electricity bill', 'electricity'],
  ['Stromrechnung', 'electricity'],
  ['बिजली बिल', 'electricity'],
  ['Home internet', 'internet'],
  ['Water bill', 'water'],
  ['Phone recharge', 'phone'],
  ['Gas station fill up', 'fuel'],
  ['Parking garage', 'parking'],
  ['Eurostar tickets', 'train'],
  ['Bus pass', 'bus'],
  ['Hotel in Rome', 'travel'],
  ['Birthday present', 'gifts'],
  ['Vet checkup', 'pets'],
  ['Pharmacy prescription', 'medical'],
  ['Gym membership', 'sports'],
  ['New jeans', 'clothing'],
  ['Babysitter', 'childcare'],
  ['IKEA sofa', 'furniture'],
  ['Laundry service', 'cleaning'],
];

let correct = 0;
let errors = 0;
const times = [];
for (const [description, expected] of examples) {
  const start = performance.now();
  let actual;
  try {
    actual = await classifyExpense(description, apiKey, AbortSignal.timeout(1500));
  } catch (error) {
    errors++;
    actual = 'general';
    console.error(description, error.name, error.message);
  }
  times.push(performance.now() - start);
  if (actual === expected) correct++;
  else console.log(`${description}: expected ${expected}, got ${actual}`);
}
times.sort((a, b) => a - b);
console.log(
  `Accuracy: ${correct}/${examples.length} (${(100 * correct) / examples.length}%), ${errors} errors`,
);
console.log(
  `Median ${Math.round(times[times.length / 2])} ms, p95 ${Math.round(times[Math.ceil(times.length * 0.95) - 1])} ms`,
);
if (errors) process.exitCode = 1;
