// An email account's small settings and cursors in the store's account_state (the system view): the aliases, the block
// list, how far each mailbox was read, what a queued mail carries beside its text, what was sent.
import { SYSTEM } from '../store.mjs';

export function stateOf(store, number) {
  const sys = () => store.view(SYSTEM);
  return {
    get(key, fallback = null) {
      const row = sys().get('SELECT value FROM account_state WHERE number_id = ? AND key = ? AND number_id IN (SELECT id FROM seen)', number, key);
      return row ? JSON.parse(row.value) : fallback;
    },
    set(key, value) {
      sys().run('INSERT INTO account_state (number_id, key, value) SELECT ?, ?, ? WHERE ? IN (SELECT id FROM seen) ON CONFLICT (number_id, key) DO UPDATE SET value = excluded.value', number, key, JSON.stringify(value), number);
    },
    drop(key) {
      sys().run('DELETE FROM account_state WHERE number_id = ? AND key = ? AND number_id IN (SELECT id FROM seen)', number, key);
    },
  };
}
