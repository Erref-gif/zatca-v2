/**
 * Workspace onboarding helpers.
 *
 * The only privileged operation here is the existing SECURITY DEFINER RPC
 * `fn_bootstrap_organization(text)`, which validates auth.uid() itself and
 * creates the organization, the owner membership, and the 7-day trial in one
 * transaction. The browser never receives service_role credentials.
 *
 * This module is intentionally country/language agnostic: it only needs a
 * workspace name. No SAR, Saudi rules, or Arabic-only values are hardcoded.
 */

const MESSAGES = {
  noUser: 'انتهت الجلسة أو لم يكتمل إنشاء الحساب. سجّل الدخول ثم أعد المحاولة.',
  missingName: 'لم نجد اسم مساحة المكتب. أعد التسجيل باسم واضح للمكتب أو تواصل مع الدعم.',
  membershipRead: 'تعذر التحقق من عضوية المكتب. تحقق من اتصالك ثم أعد المحاولة.',
  unavailable: 'تهيئة مساحة المكتب غير متاحة حاليًا. أعد المحاولة أو تواصل مع الدعم.',
  failed: 'تعذر تجهيز مساحة المكتب. لم يتم إنشاء بيانات جزئية، ويمكنك إعادة المحاولة.',
};

function result(overrides) {
  return {
    ok: false,
    code: 'unknown',
    message: MESSAGES.failed,
    membership: null,
    organizationId: null,
    created: false,
    error: null,
    ...overrides,
  };
}

/** Read the workspace name collected at signup. */
export function getWorkspaceNameFromUser(user) {
  const name = user && user.user_metadata ? user.user_metadata.name : null;
  if (typeof name !== 'string') return '';
  return name.trim();
}

/** The RPC raises this when a concurrent/retried call already created a membership. */
export function isAlreadyMemberError(error) {
  const message = String((error && error.message) || '').toLowerCase();
  return message.includes('already belongs to an organization')
    || message.includes('user already belongs');
}

/** PostgREST returns PGRST202 when the function is missing from the schema cache. */
export function isMissingFunctionError(error) {
  const message = String((error && error.message) || '').toLowerCase();
  return (error && error.code === 'PGRST202')
    || message.includes('could not find the function')
    || message.includes('fn_bootstrap_organization');
}

/** Returns the user's membership, or null when the user has no workspace yet. */
export async function fetchMembership(supabase, userId) {
  if (!supabase || !userId) {
    return { membership: null, error: null };
  }

  const { data, error } = await supabase
    .from('organization_members')
    .select('organization_id, role')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    return { membership: null, error };
  }

  return { membership: data || null, error: null };
}

/**
 * Idempotent workspace bootstrap.
 *
 * 1. Reuse an existing membership if present.
 * 2. Otherwise call the existing SECURITY DEFINER RPC once.
 * 3. If a retry/concurrent call already created it, re-read and reuse.
 *
 * The RPC performs its own duplicate check under an advisory lock, so a reload
 * or a double click cannot create a second organization.
 */
export async function ensureWorkspace(supabase, user) {
  if (!supabase || !user || !user.id) {
    return result({ code: 'no-user', message: MESSAGES.noUser });
  }

  const first = await fetchMembership(supabase, user.id);
  if (first.membership) {
    return result({
      ok: true,
      code: 'existing',
      message: '',
      membership: first.membership,
      organizationId: first.membership.organization_id,
    });
  }
  if (first.error) {
    return result({
      code: 'membership-read-failed',
      message: MESSAGES.membershipRead,
      error: first.error,
    });
  }

  const workspaceName = getWorkspaceNameFromUser(user);
  if (!workspaceName) {
    return result({ code: 'missing-workspace-name', message: MESSAGES.missingName });
  }

  const { data, error } = await supabase.rpc('fn_bootstrap_organization', {
    p_org_name: workspaceName,
  });

  if (!error && data) {
    const organizationId = String(data);
    return result({
      ok: true,
      code: 'created',
      message: '',
      membership: { organization_id: organizationId, role: 'owner' },
      organizationId,
      created: true,
    });
  }

  if (error && isAlreadyMemberError(error)) {
    const retry = await fetchMembership(supabase, user.id);
    if (retry.membership) {
      return result({
        ok: true,
        code: 'existing-after-retry',
        message: '',
        membership: retry.membership,
        organizationId: retry.membership.organization_id,
      });
    }
    return result({
      code: 'membership-read-failed',
      message: MESSAGES.membershipRead,
      error: retry.error || error,
    });
  }

  return result({
    code: error && isMissingFunctionError(error) ? 'bootstrap-unavailable' : 'bootstrap-failed',
    message: error && isMissingFunctionError(error) ? MESSAGES.unavailable : MESSAGES.failed,
    error: error || null,
  });
}
