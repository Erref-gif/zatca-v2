# P1-B-FIX-01 Specification

## Scope
Fix two security and data-integrity gaps in `P1-B` via an incremental migration (`supabase/migrations/0003_p1b_fix01_invoice_files.sql`), without modifying `supabase/migrations/0002_xml_check_runs_draft.sql` (already applied on Staging):

1. **Close direct client writes on `public.invoice_files`:**
   - Drop the v7 INSERT policy `"Owners and accountants can insert invoice files"` on `public.invoice_files`.
   - Revoke `INSERT`, `UPDATE`, and `DELETE` on `public.invoice_files` from `public`, `anon`, and `authenticated`.
   - Preserve the existing v7 `SELECT` policy (`"Members can view invoice files"`) and `GRANT SELECT` to `authenticated`, keeping organization isolation unchanged.
   - Keep `upload-xml` Edge Function / `service_role` as the sole writer for `public.invoice_files`, with minimal least-privilege `service_role` REST grants (`SELECT, INSERT, UPDATE, DELETE` on `public.invoice_files`; `SELECT, UPDATE` on `public.xml_check_runs`; `SELECT` on `public.organization_members`), while all other tables remain accessed via `SECURITY DEFINER` RPCs with no `GRANT ALL` or broad direct grants.

2. **Bind `persist_check_result` file validation to `run_id`:**
   - Update `public.persist_check_result` so its existence check on `public.invoice_files` requires `f.run_id = v_run.id` alongside `f.organization_id = v_run.organization_id`, `f.sha256 = v_run.sha256`, `f.deleted_at is null`, and `f.upload_status = 'uploaded'`.

3. **Out of scope:**
   - Applying migrations to Staging/Production (`supabase db push` / `migration up`), deploying Edge Functions, modifying `0002_xml_check_runs_draft.sql`, or modifying frontend/application code.

## Acceptance Criteria
1. **No direct client writes on `public.invoice_files` and least-privilege `service_role` REST grants:**
   - Policy `"Owners and accountants can insert invoice files"` is dropped, no `INSERT`/`UPDATE`/`DELETE` policies exist for `anon`/`authenticated`, and `INSERT`/`UPDATE`/`DELETE` privileges on `public.invoice_files` are revoked from `public`, `anon`, and `authenticated`, while `SELECT` for organization members remains intact.
   - `service_role` receives only the minimal REST table grants needed by `upload-xml` (`SELECT, INSERT, UPDATE, DELETE` on `public.invoice_files`; `SELECT, UPDATE` on `public.xml_check_runs`; `SELECT` on `public.organization_members`), with no `GRANT ALL`.
2. **`persist_check_result` enforces `run_id` ownership:**
   - Calling `persist_check_result` for a supported result fails with `SUPPORTED_RESULT_REQUIRES_UPLOADED_FILE` if an active `'uploaded'` row exists for `(organization_id, sha256)` under a different `run_id`, and succeeds only when an active `'uploaded'` row exists for `v_run.id` itself.
3. **Targeted automated tests pass:**
   - `node --test tests/p0b2-edge.test.mjs tests/p1b-fixpack.test.mjs` passes with targeted assertions covering policy removal, `REVOKE` of write privileges, cross-run rejection, and same-run acceptance.
