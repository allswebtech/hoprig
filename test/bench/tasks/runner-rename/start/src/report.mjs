import { allIds, fetchUser } from './users.mjs';

// One line per person.
export const report = () => allIds().map((id) => fetchUser(id).name).join('\n');
