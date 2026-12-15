-- ============================================================================
-- SURVEM cloud migration 0016 — batch7 least-squares traverse adjustment
-- ============================================================================
-- PREPARED, NOT YET APPLIED. Apply live only on the owner's word, from
-- the Supabase dashboard SQL editor (or `supabase db push`), after
-- 0001-0015. Until this is applied, least-squares traverse runs stay
-- pending in the local sync outbox (held by name client-side) — the
-- adjustment_method CHECK below is what refuses them today, and no
-- record is lost: the local record + outbox intent remain and push
-- after applying. Compass runs are unaffected before and after.
--
-- Constraint name is the Postgres default from the inline CHECK in
-- 0004 (<table>_<column>_check); DROP IF EXISTS keeps this
-- re-runnable. Existing values are all preserved (widening only).

ALTER TABLE public.traverses
  DROP CONSTRAINT IF EXISTS traverses_adjustment_method_check;
ALTER TABLE public.traverses
  ADD CONSTRAINT traverses_adjustment_method_check
  CHECK (adjustment_method IN ('compass', 'least-squares'));

-- Least-squares statistics (sigmas, chi-square test, residuals) as
-- computed locally; NULL on compass runs. The client omits the
-- column for compass runs, so their payloads are unchanged.
ALTER TABLE public.traverses
  ADD COLUMN IF NOT EXISTS lsq_stats jsonb;

-- Computed content stays immutable (0004 rule, extended with
-- lsq_stats): only status may move, computed -> applied once.
CREATE OR REPLACE FUNCTION public.enforce_traverse_update_rules()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (OLD.dataset_id, OLD.name, OLD.type, OLD.start_point_code,
      OLD.backsight_point_code, OLD.start_azimuth, OLD.closing_point_code,
      OLD.closing_azimuth, OLD.closing_station_angle_deg, OLD.legs,
      OLD.angular_misclosure, OLD.linear_misclosure_e,
      OLD.linear_misclosure_n, OLD.linear_misclosure,
      OLD.relative_precision, OLD.exceeds_tolerance, OLD.corrections,
      OLD.adjusted_coordinates, OLD.unadjusted_coordinates,
      OLD.created_by, OLD.created_at, OLD.dataset_version, OLD.crs,
      OLD.units, OLD.adjustment_method, OLD.lsq_stats, OLD.computed_at)
     IS DISTINCT FROM
     (NEW.dataset_id, NEW.name, NEW.type, NEW.start_point_code,
      NEW.backsight_point_code, NEW.start_azimuth, NEW.closing_point_code,
      NEW.closing_azimuth, NEW.closing_station_angle_deg, NEW.legs,
      NEW.angular_misclosure, NEW.linear_misclosure_e,
      NEW.linear_misclosure_n, NEW.linear_misclosure,
      NEW.relative_precision, NEW.exceeds_tolerance, NEW.corrections,
      NEW.adjusted_coordinates, NEW.unadjusted_coordinates,
      NEW.created_by, NEW.created_at, NEW.dataset_version, NEW.crs,
      NEW.units, NEW.adjustment_method, NEW.lsq_stats, NEW.computed_at)
  THEN
    RAISE EXCEPTION 'traverse run %: computed content is immutable; only status may change', OLD.id;
  END IF;
  IF OLD.status = 'applied' AND NEW.status <> 'applied' THEN
    RAISE EXCEPTION 'traverse run % is already applied', OLD.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_traverses_update_rules ON public.traverses;
CREATE TRIGGER trg_traverses_update_rules
  BEFORE UPDATE ON public.traverses
  FOR EACH ROW EXECUTE FUNCTION public.enforce_traverse_update_rules();

-- Verification (run after applying):
--   SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--   WHERE conname = 'traverses_adjustment_method_check';
-- ============================================================================
-- End of migration 0016 (prepared — not applied).
-- ============================================================================

-- Marker the client probes to hold least-squares runs by name
-- while this migration is pending (the batch5/PS-13 M1 pattern; a
-- CHECK widening alone is not detectable from PostgREST).
CREATE TABLE IF NOT EXISTS public.schema_markers (
  marker text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.schema_markers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS schema_markers_select_authenticated
  ON public.schema_markers;
CREATE POLICY schema_markers_select_authenticated
  ON public.schema_markers
  FOR SELECT TO authenticated USING (true);
INSERT INTO public.schema_markers (marker)
VALUES ('0016_traverse_lsq')
ON CONFLICT (marker) DO NOTHING;
