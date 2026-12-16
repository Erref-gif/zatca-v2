import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const v7SqlSource = readFileSync(
  new URL('../supabase/migrations/0001_initial_schema_draft_v7.sql', import.meta.url),
  'utf8',
);
const sqlSource = readFileSync(
  new URL('../supabase/migrations/0002_xml_check_runs_draft.sql', import.meta.url),
  'utf8',
);
const fix01SqlSource = readFileSync(
  new URL('../supabase/migrations/0003_p1b_fix01_invoice_files.sql', import.meta.url),
  'utf8',
);
const edgeSource = readFileSync(
  new URL('../supabase/functions/upload-xml/index.ts', import.meta.url),
  'utf8',
);
const toPersistSource = readFileSync(
  new URL('../lib/xml/to-persist.mjs', import.meta.url),
  'utf8',
);

function functionBody(name, source = sqlSource) {
  const start = source.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `missing function ${name}`);
  const end = source.indexOf('$function$;', start);
  assert.ok(end > start, `missing function end for ${name}`);
  return source.slice(start, end);
}

test('P1-B Fix Pack 1: rule_set_version_text is authoritative, legacy integers deprecated and kept', () => {
  assert.match(
    sqlSource,
    /comment on column public\.invoice_checks\.rule_set_version is\s+'DEPRECATED[^']*rule_set_version_text[^']*'/,
  );
  assert.match(
    sqlSource,
    /comment on column public\.reports\.rule_set_version is\s+'DEPRECATED[^']*rule_set_version_text[^']*'/,
  );
  assert.doesNotMatch(sqlSource, /drop\s+column\s+(if\s+exists\s+)?rule_set_version\b/i);

  const persist = functionBody('persist_check_result');
  assert.match(persist, /v_rule_set_version_text\s*:=\s*trim\(p_rule_set_version\)/);
  assert.match(persist, /rule_set_version_text[\s\S]*?v_rule_set_version_text/);
  assert.match(persist, /insert into public\.reports[\s\S]*?v_rule_set_version_text/);
  assert.match(persist, /v_rule_set_version_text is null or length\(v_rule_set_version_text\) = 0/);
  assert.match(sqlSource, /chk_invoice_checks_rule_set_version_text[\s\S]*?length\(trim\(rule_set_version_text\)\) > 0/);
  assert.match(sqlSource, /chk_reports_rule_set_version_text[\s\S]*?length\(trim\(rule_set_version_text\)\) > 0/);

  assert.match(edgeSource, /rule_set_version_text:\s*payload\.rule_set_version/);
  assert.doesNotMatch(edgeSource, /\brule_set_version:\s*payload\.rule_set_version/);
  assert.match(toPersistSource, /rule_set_version_text/);
});

test('P1-B Fix Pack 2: attach contract is removed from SQL and Edge is sole invoice_files owner', () => {
  assert.doesNotMatch(sqlSource, /attach_uploaded_file/);
  assert.doesNotMatch(sqlSource, /create or replace function public\.attach_/);
  assert.doesNotMatch(edgeSource, /rpc\/attach_uploaded_file/);
  assert.match(edgeSource, /\/rest\/v1\/invoice_files/);
  assert.match(sqlSource, /upload-xml Edge Function is the sole owner of invoice_files/);
  assert.match(sqlSource, /There is no separate attach RPC/);
});

test('P1-B Fix Pack 3: DEFINER server guard uses only auth.role() and session_user, never current_user', () => {
  assert.doesNotMatch(sqlSource, /current_user/);
  for (const name of ['persist_check_result', 'complete_cleanup']) {
    const body = functionBody(name);
    assert.match(body, /coalesce\(auth\.role\(\), ''\) <> 'service_role'/);
    assert.match(body, /session_user <> 'service_role'/);
    assert.match(body, /NOT_SERVER_ONLY/);
    assert.doesNotMatch(body, /current_user/);
  }
});

test('P1-B-FIX-01: migration 0003 closes direct invoice_files writes, preserves member SELECT, and binds persist_check_result to run_id', () => {
  assert.match(
    v7SqlSource,
    /create policy "Owners and accountants can insert invoice files"\s+on public\.invoice_files for insert/i,
  );
  assert.match(
    fix01SqlSource,
    /drop policy if exists "Owners and accountants can insert invoice files"\s+on public\.invoice_files;/i,
  );
  assert.doesNotMatch(
    fix01SqlSource,
    /create policy[\s\S]*on public\.invoice_files\s+for\s+(insert|update|delete)/i,
  );
  assert.doesNotMatch(
    fix01SqlSource,
    /drop policy[\s\S]*"Members can view invoice files"/i,
  );
  assert.match(
    fix01SqlSource,
    /revoke insert, update, delete on public\.invoice_files from public, anon, authenticated;/i,
  );
  assert.match(
    fix01SqlSource,
    /grant select on public\.invoice_files to authenticated;/i,
  );
  assert.match(
    fix01SqlSource,
    /grant select, insert, update, delete on public\.invoice_files to service_role;/i,
  );
  assert.match(
    fix01SqlSource,
    /grant select, update on public\.xml_check_runs to service_role;/i,
  );
  assert.match(
    fix01SqlSource,
    /grant select on public\.organization_members to service_role;/i,
  );
  assert.doesNotMatch(
    fix01SqlSource,
    /grant\s+all\b/i,
  );

  const persist0003 = functionBody('persist_check_result', fix01SqlSource);
  assert.match(
    persist0003,
    /from public\.invoice_files f[\s\S]*?where f\.organization_id = v_run\.organization_id[\s\S]*?and f\.run_id = v_run\.id[\s\S]*?and f\.sha256 = v_run\.sha256[\s\S]*?and f\.deleted_at is null[\s\S]*?and f\.upload_status = 'uploaded'/,
  );
  assert.match(persist0003, /NOT_SERVER_ONLY/);
  assert.doesNotMatch(persist0003, /current_user/);
  assert.match(
    fix01SqlSource,
    /revoke all on function public\.persist_check_result\(uuid, uuid, uuid, text, text, text, text, text, timestamptz, jsonb, jsonb, jsonb, jsonb\) from public, anon, authenticated;/,
  );
  assert.match(
    fix01SqlSource,
    /grant execute on function public\.persist_check_result\(uuid, uuid, uuid, text, text, text, text, text, timestamptz, jsonb, jsonb, jsonb, jsonb\) to service_role;/,
  );
});
