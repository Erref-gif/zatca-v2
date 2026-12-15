import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ensureWorkspace,
  getWorkspaceNameFromUser,
  isAlreadyMemberError,
  isMissingFunctionError,
} from '../lib/onboarding.mjs';

const user = {
  id: 'user-1',
  email: 'owner@office.example',
  user_metadata: { name: '  مكتب الاختبار  ' },
};

function fakeSupabase({ memberships = [], rpc = async () => ({ data: null, error: null }), rpcCalls } = {}) {
  let index = 0;
  return {
    from() {
      return {
        select() { return this; },
        eq() { return this; },
        async maybeSingle() {
          const membership = memberships[Math.min(index, memberships.length - 1)] ?? null;
          index += 1;
          return { data: membership, error: null };
        },
      };
    },
    async rpc(name, params) {
      if (rpcCalls) rpcCalls.push({ name, params });
      return rpc(name, params);
    },
  };
}

test('workspace name comes from user metadata and is trimmed', () => {
  assert.equal(getWorkspaceNameFromUser(user), 'مكتب الاختبار');
  assert.equal(getWorkspaceNameFromUser({ user_metadata: { name: 42 } }), '');
  assert.equal(getWorkspaceNameFromUser(null), '');
});

test('existing membership is reused without calling bootstrap', async () => {
  const calls = [];
  const supabase = fakeSupabase({
    memberships: [{ organization_id: 'org-existing', role: 'owner' }],
    rpcCalls: calls,
    rpc: async () => { throw new Error('RPC must not be called'); },
  });

  const result = await ensureWorkspace(supabase, user);
  assert.equal(result.ok, true);
  assert.equal(result.created, false);
  assert.equal(result.organizationId, 'org-existing');
  assert.equal(calls.length, 0);
});

test('new user creates exactly one organization through the existing RPC', async () => {
  const calls = [];
  const supabase = fakeSupabase({
    memberships: [null],
    rpcCalls: calls,
    rpc: async () => ({ data: 'org-new', error: null }),
  });

  const result = await ensureWorkspace(supabase, user);
  assert.equal(result.ok, true);
  assert.equal(result.created, true);
  assert.equal(result.organizationId, 'org-new');
  assert.equal(result.membership.role, 'owner');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    name: 'fn_bootstrap_organization',
    params: { p_org_name: 'مكتب الاختبار' },
  });
});

test('a retried call that already created the membership is reused, not duplicated', async () => {
  const supabase = fakeSupabase({
    memberships: [null, { organization_id: 'org-raced', role: 'owner' }],
    rpc: async () => ({
      data: null,
      error: { code: 'P0001', message: 'User already belongs to an organization.' },
    }),
  });

  const result = await ensureWorkspace(supabase, user);
  assert.equal(result.ok, true);
  assert.equal(result.created, false);
  assert.equal(result.organizationId, 'org-raced');
});

test('missing database function produces a clear, non-misleading error', async () => {
  const supabase = fakeSupabase({
    memberships: [null],
    rpc: async () => ({
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function public.fn_bootstrap_organization' },
    }),
  });

  const result = await ensureWorkspace(supabase, user);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'bootstrap-unavailable');
  assert.match(result.message, /غير متاحة/);
});

test('an empty workspace name is rejected before touching the database', async () => {
  const calls = [];
  const supabase = fakeSupabase({
    memberships: [null],
    rpcCalls: calls,
    rpc: async () => ({ data: 'should-not-run', error: null }),
  });

  const result = await ensureWorkspace(supabase, { id: 'user-2', user_metadata: {} });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'missing-workspace-name');
  assert.equal(calls.length, 0);
});

test('error classifiers match the real RPC responses', () => {
  assert.equal(isAlreadyMemberError({ message: 'User already belongs to an organization.' }), true);
  assert.equal(isAlreadyMemberError({ message: 'other' }), false);
  assert.equal(isMissingFunctionError({ code: 'PGRST202', message: 'x' }), true);
  assert.equal(isMissingFunctionError({ message: 'Could not find the function public.fn_bootstrap_organization' }), true);
  assert.equal(isMissingFunctionError({ message: 'other' }), false);
});
