import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectStaffSignIn } from './vmms-vercel-identity-preflight.mjs';

const table = { attempts_present: true, attempts_read: true, attempts_insert: true,
  attempts_update: true, attempts_delete: true, attempts_no_rls: true };

test('staff sign-in preflight checks all function and attempt-counter privileges', async () => {
  const client = { async query(sql, args) {
    if (sql.includes('unnest')) {
      assert.ok(args[0].includes('public.create_oidc_login_transaction(text,text,text,text,text,text)'));
      return { rows: args[0].map(signature => ({ signature, executable: true })) };
    }
    return { rows: [table] };
  } };
  assert.equal((await inspectStaffSignIn(client)).ready, true);
});

test('staff sign-in preflight fails closed for missing permissions', async () => {
  const client = { async query(sql) {
    return sql.includes('unnest')
      ? { rows: [{ signature: 'public.expire_oidc_login_transactions()', executable: false }] }
      : { rows: [{ ...table, attempts_update: false }] };
  } };
  const result = await inspectStaffSignIn(client);
  assert.equal(result.ready, false);
  assert.deepEqual(result.unavailableFunctions, ['public.expire_oidc_login_transactions()']);
});
