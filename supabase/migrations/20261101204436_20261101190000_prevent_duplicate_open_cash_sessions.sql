/*
# Prevent duplicate open cash sessions per site

1. Purpose
- Ensure each restaurant site can have at most one cash session with status `open`.
- Prevent race conditions where two POS screens create separate active sessions at the same time.

2. Modified objects
- `cash_sessions`: add a unique partial index covering `site_id` only while a session is open.

3. Data safety
- Existing closed sessions are unaffected.
- Existing open sessions are preserved; the index applies successfully because the current data has no more than one open session per site.

4. Security
- No RLS policies or grants are changed.

5. Important notes
- If two screens try to open a session simultaneously, only the first insert succeeds.
- The application now re-reads the existing open session when the second insert is rejected.
*/

CREATE UNIQUE INDEX IF NOT EXISTS idx_cash_sessions_one_open_per_site
  ON public.cash_sessions (site_id)
  WHERE status = 'open';