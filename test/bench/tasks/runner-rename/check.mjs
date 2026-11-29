import { readWork, runCheck } from '../../checklib.mjs';

runCheck(import.meta.url, (work) => ['src/users.mjs', 'src/report.mjs', 'src/admin.mjs'].filter((f) => readWork(work, f).includes('fetchUser')).map((f) => `the old name is still in ${f}`));
