const PEOPLE = new Map([[1, { id: 1, name: 'Asha', admin: true }], [2, { id: 2, name: 'Ravi', admin: false }]]);

// One person by id, or null.
export function fetchUser(id) {
  return PEOPLE.get(id) || null;
}

export const allIds = () => [...PEOPLE.keys()];
