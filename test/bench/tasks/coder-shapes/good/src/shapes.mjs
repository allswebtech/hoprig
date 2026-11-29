// Areas of simple shapes. A size must be a number that is not negative.
function size(x) {
  if (typeof x !== 'number' || !Number.isFinite(x) || x < 0) throw new RangeError('size must be a non-negative number');
  return x;
}

export const square = (side) => size(side) * size(side);

export const rectangle = (width, height) => size(width) * size(height);

export const circle = (radius) => Math.PI * size(radius) * size(radius);
