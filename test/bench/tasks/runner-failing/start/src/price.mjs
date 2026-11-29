// Prices in a currency with cents.
export const withTax = (net, rate) => net * (1 + rate);

// Rounds an amount to whole cents.
export const roundCents = (amount) => Math.floor(amount * 100) / 100;

export const sum = (lines) => lines.reduce((a, l) => a + l.qty * l.price, 0);
