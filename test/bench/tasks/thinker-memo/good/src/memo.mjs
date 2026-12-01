// Keeps the answers of a function that is slow and always answers the same for the same arguments.
export function memo(fn) {
  const kept = new Map();
  return (...args) => {
    const key = JSON.stringify(args);
    if (!kept.has(key)) kept.set(key, fn(...args));
    return kept.get(key);
  };
}
