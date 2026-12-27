-- Additive PIN hash storage. Existing plaintext columns remain temporarily
-- so the current production application keeps working during the migration.
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS pin_hash text;
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS owner_pin_hash text;
ALTER TABLE public.site_managers ADD COLUMN IF NOT EXISTS pin_hash text;

UPDATE public.users
SET pin_hash = crypt(pin, gen_salt('bf', 10))
WHERE pin IS NOT NULL AND btrim(pin) <> '' AND pin_hash IS NULL;

UPDATE public.tenants
SET owner_pin_hash = crypt(owner_pin, gen_salt('bf', 10))
WHERE owner_pin IS NOT NULL AND btrim(owner_pin) <> '' AND owner_pin_hash IS NULL;

UPDATE public.site_managers
SET pin_hash = crypt(pin, gen_salt('bf', 10))
WHERE pin IS NOT NULL AND btrim(pin) <> '' AND pin_hash IS NULL;

COMMENT ON COLUMN public.users.pin_hash IS 'Bcrypt hash of employee PIN; never expose to clients.';
COMMENT ON COLUMN public.tenants.owner_pin_hash IS 'Bcrypt hash of tenant owner PIN; never expose to clients.';
COMMENT ON COLUMN public.site_managers.pin_hash IS 'Bcrypt hash of site manager PIN; never expose to clients.';
