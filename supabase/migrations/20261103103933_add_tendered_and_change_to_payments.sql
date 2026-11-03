ALTER TABLE payments ADD COLUMN IF NOT EXISTS amount_tendered numeric;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS change_given numeric NOT NULL DEFAULT 0;