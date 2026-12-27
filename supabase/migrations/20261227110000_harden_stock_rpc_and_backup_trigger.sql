-- Harden privileged stock and backup functions without changing application data.
-- Component stock deductions are callable by authenticated clients, so enforce
-- site ownership and positive quantities inside the SECURITY DEFINER function.
-- Component stock restoration is an internal helper used by the sale-cancellation
-- function and must not be exposed as a direct PostgREST RPC.
-- Backup pruning is trigger-only and must not be callable by API roles.

ALTER FUNCTION public.prune_old_backups()
  SET search_path = public;

REVOKE ALL ON FUNCTION public.prune_old_backups()
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.check_and_deduct_component_stock(
  p_site_id uuid,
  p_items jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_item jsonb;
  v_product_id uuid;
  v_qty numeric;
  v_drink_component_id uuid;
  v_comp_record RECORD;
  v_agg RECORD;
  v_consumptions jsonb := '[]'::jsonb;
  v_item_index integer := 0;
BEGIN
  IF auth.uid() IS NULL
     OR p_site_id IS NULL
     OR NOT private.user_owns_site(p_site_id) THEN
    RAISE EXCEPTION 'Accès refusé au site demandé'
      USING ERRCODE = '42501';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'Liste d’articles invalide'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_array_length(p_items) = 0 THEN
    RETURN jsonb_build_object('success', true, 'consumptions', '[]'::jsonb);
  END IF;

  DROP TABLE IF EXISTS pg_temp._needed;
  CREATE TEMP TABLE _needed (
    component_id uuid PRIMARY KEY,
    total_qty numeric
  ) ON COMMIT DROP;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_product_id := (v_item->>'product_id')::uuid;
    v_qty := (v_item->>'quantity')::numeric;
    v_drink_component_id := NULLIF(v_item->>'drink_component_id', '')::uuid;

    IF v_product_id IS NULL OR v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'Article ou quantité invalide'
        USING ERRCODE = '22023';
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.products p
      WHERE p.id = v_product_id
        AND p.site_id = p_site_id
    ) THEN
      RAISE EXCEPTION 'Produit introuvable ou non autorisé pour ce site'
        USING ERRCODE = '42501';
    END IF;

    INSERT INTO _needed (component_id, total_qty)
    SELECT pc.component_id, pc.quantity_per_unit * v_qty
    FROM public.product_compositions pc
    WHERE pc.product_id = v_product_id
      AND pc.site_id = p_site_id
      AND pc.is_drink = false
    ON CONFLICT (component_id)
    DO UPDATE SET total_qty = _needed.total_qty + EXCLUDED.total_qty;

    INSERT INTO _needed (component_id, total_qty)
    SELECT pc.component_id, pc.quantity_per_unit * v_qty
    FROM public.product_compositions pc
    WHERE pc.product_id = v_product_id
      AND pc.site_id = p_site_id
      AND pc.is_drink = true
      AND (
        (v_drink_component_id IS NOT NULL AND pc.component_id = v_drink_component_id)
        OR
        (v_drink_component_id IS NULL AND pc.drink_choice = 'fixed')
      )
    ON CONFLICT (component_id)
    DO UPDATE SET total_qty = _needed.total_qty + EXCLUDED.total_qty;
  END LOOP;

  FOR v_agg IN SELECT component_id, total_qty FROM _needed
  LOOP
    SELECT id, name, stock INTO v_comp_record
    FROM public.product_components
    WHERE id = v_agg.component_id
      AND site_id = p_site_id
    FOR UPDATE;

    IF NOT FOUND THEN
      DROP TABLE IF EXISTS pg_temp._needed;
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Component not found',
        'component_id', v_agg.component_id
      );
    END IF;

    IF v_comp_record.stock < v_agg.total_qty THEN
      DROP TABLE IF EXISTS pg_temp._needed;
      RETURN jsonb_build_object(
        'success', false,
        'error', 'insufficient_stock',
        'component_name', v_comp_record.name,
        'needed', v_agg.total_qty,
        'available', v_comp_record.stock
      );
    END IF;
  END LOOP;

  FOR v_agg IN SELECT component_id, total_qty FROM _needed
  LOOP
    UPDATE public.product_components
    SET stock = stock - v_agg.total_qty,
        updated_at = now()
    WHERE id = v_agg.component_id
      AND site_id = p_site_id;

    INSERT INTO public.component_stock_movements (
      site_id, component_id, movement_type, quantity,
      stock_before, stock_after, reason, reference_type
    )
    SELECT p_site_id, v_agg.component_id, 'out', v_agg.total_qty,
      stock + v_agg.total_qty, stock, 'Vente', 'sale'
    FROM public.product_components
    WHERE id = v_agg.component_id
      AND site_id = p_site_id;
  END LOOP;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_product_id := (v_item->>'product_id')::uuid;
    v_qty := (v_item->>'quantity')::numeric;
    v_drink_component_id := NULLIF(v_item->>'drink_component_id', '')::uuid;

    FOR v_comp_record IN
      SELECT pc.component_id, pc.quantity_per_unit, pc.is_drink,
        pc.drink_choice, comp.name
      FROM public.product_compositions pc
      JOIN public.product_components comp
        ON comp.id = pc.component_id
       AND comp.site_id = p_site_id
      WHERE pc.product_id = v_product_id
        AND pc.site_id = p_site_id
        AND (
          pc.is_drink = false
          OR (v_drink_component_id IS NOT NULL AND pc.component_id = v_drink_component_id)
          OR (v_drink_component_id IS NULL AND pc.drink_choice = 'fixed')
        )
    LOOP
      v_consumptions := v_consumptions || jsonb_build_object(
        'item_index', v_item_index,
        'component_id', v_comp_record.component_id,
        'component_name', v_comp_record.name,
        'quantity_consumed', v_comp_record.quantity_per_unit * v_qty
      );
    END LOOP;

    v_item_index := v_item_index + 1;
  END LOOP;

  DROP TABLE IF EXISTS pg_temp._needed;

  RETURN jsonb_build_object(
    'success', true,
    'consumptions', v_consumptions
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.check_and_deduct_component_stock(uuid, jsonb)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_and_deduct_component_stock(uuid, jsonb)
  TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.restore_component_stock(uuid[])
  FROM PUBLIC, anon, authenticated;
