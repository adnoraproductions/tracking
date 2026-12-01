-- 011: Manually entered "salary processed" per employee per month.
-- When set, this is the actual salary paid and is what Finance counts.
-- When empty, the calculated net pay is used (as before).
-- Safe to re-run. Does not change any existing data.

ALTER TABLE public.payroll_records
  ADD COLUMN IF NOT EXISTS paid_amount NUMERIC(12,2);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_records_paid_amount_check') THEN
    ALTER TABLE public.payroll_records
      ADD CONSTRAINT payroll_records_paid_amount_check CHECK (paid_amount IS NULL OR paid_amount >= 0);
  END IF;
END $$;

COMMENT ON COLUMN public.payroll_records.paid_amount IS
  'Actual salary processed, entered by an admin. Overrides net_pay when not null.';
