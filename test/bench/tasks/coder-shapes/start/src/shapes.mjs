// Areas of simple shapes. A size must be a number that is not negative.
export function square(side) {
  if (typeof side !== 'number' || !Number.isFinite(side) || side < 0) throw new RangeError('size must be a non-negative number');
  return side * side;
}

export function rectangle(width, height) {
  if (typeof width !== 'number' || !Number.isFinite(width) || width < 0) throw new RangeError('size must be a non-negative number');
  if (typeof height !== 'number' || !Number.isFinite(height) || height < 0) throw new RangeError('size must be a non-negative number');
  return width * height;
}

export function circle(radius) {
  if (typeof radius !== 'number' || !Number.isFinite(radius) || radius < 0) throw new RangeError('size must be a non-negative number');
  return Math.PI * radius * radius;
}
