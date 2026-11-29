import { memo } from './memo.mjs';
import { RATES } from './rates.mjs';

const BASE = { tea: 4, cake: 6 };

// The price of an item in a currency, rounded to cents.
export const priceFor = memo((item, currency) => Math.round((BASE[item] / RATES[currency]) * 100) / 100);
