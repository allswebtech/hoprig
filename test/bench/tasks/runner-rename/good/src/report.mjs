import { allIds, loadUser } from './users.mjs';

// One line per person.
export const report = () => allIds().map((id) => loadUser(id).name).join('\n');
