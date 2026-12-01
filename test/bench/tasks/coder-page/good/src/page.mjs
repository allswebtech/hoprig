// One page of a list. Pages are counted from 1.
export function pageOf(items, page, size) {
  if (!Number.isInteger(page) || page < 1) throw new RangeError('page starts at 1');
  const from = (page - 1) * size;
  return items.slice(from, from + size);
}

export const pageCount = (items, size) => Math.ceil(items.length / size);
