// Loads every id at once (not one after another) and gives the results in the order of the ids.
export async function loadAll(ids, get) {
  return Promise.all(ids.map((id) => get(id)));
}
