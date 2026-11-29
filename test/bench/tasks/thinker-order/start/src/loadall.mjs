// Loads every id at once (not one after another) and gives the results.
export async function loadAll(ids, get) {
  const results = [];
  await Promise.all(ids.map(async (id) => {
    const value = await get(id);
    results.push(value);
  }));
  return results;
}
