-- Keep PIN hashes outside the exposed public schema.
CREATE SCHEMA IF NOT EXISTS private;

CREATE TABLE IF NOT EXISTS private.pin_credentials (
  credential_type text NOT NULL CHECK (credential_type IN ('employee', 'tenant_owner', 'site_manager')),
  subject_id uuid NOT NULL,
  pin_hash text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (credential_type, subject_id)
);

INSERT INTO private.pin_credentials (credential_type, subject_id, pin_hash)
SELECT 'employee', id, pin_hash FROM public.users WHERE pin_hash IS NOT NULL
ON CONFLICT (credential_type, subject_id) DO UPDATE
SET pin_hash = EXCLUDED.pin_hash, updated_at = now();

INSERT INTO private.pin_credentials (credential_type, subject_id, pin_hash)
SELECT 'tenant_owner', id, owner_pin_hash FROM public.tenants WHERE owner_pin_hash IS NOT NULL
ON CONFLICT (credential_type, subject_id) DO UPDATE
SET pin_hash = EXCLUDED.pin_hash, updated_at = now();

INSERT INTO private.pin_credentials (credential_type, subject_id, pin_hash)
SELECT 'site_manager', id, pin_hash FROM public.site_managers WHERE pin_hash IS NOT NULL
ON CONFLICT (credential_type, subject_id) DO UPDATE
SET pin_hash = EXCLUDED.pin_hash, updated_at = now();

REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA private TO service_role;
REVOKE ALL ON TABLE private.pin_credentials FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE private.pin_credentials TO service_role;

ALTER TABLE public.users DROP COLUMN IF EXISTS pin_hash;
ALTER TABLE public.tenants DROP COLUMN IF EXISTS owner_pin_hash;
ALTER TABLE public.site_managers DROP COLUMN IF EXISTS pin_hash;