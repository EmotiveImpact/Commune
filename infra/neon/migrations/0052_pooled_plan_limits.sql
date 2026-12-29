-- One shared total of people for each plan, in place of a limit per commune.
--
--   Standard    1 commune,  8 people
--   Pro         3 communes, 30 people shared between them
--   Collective  5 communes, 100 people shared between them
--
-- A place is one active member of one covered commune, the host included.
-- Someone in two of the host's communes takes two places. An invitation takes
-- none until it is accepted, and leaving gives the place back. As before, a
-- plan covers the host's oldest communes first, up to its number of communes.
--
-- commune_plan keeps every field it had. peopleLimit is now the plan's shared
-- total. people is still the count in this commune alone. The new peopleUsed
-- is the count across every covered commune, and only the host is given it: to
-- anyone else it is null, since it would tell them about communes they are not in.
--
-- Like 0049 this reports and enforces nothing. Nobody is refused or removed.
--
-- Local only until it is released. Earlier clients keep working: they read
-- people and peopleLimit, and ignore the new field.
BEGIN;

CREATE OR REPLACE FUNCTION commune_private.plan_limits(p_plan text)
RETURNS TABLE (communes integer, people integer) LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE p_plan WHEN 'standard' THEN 1 WHEN 'pro' THEN 3 WHEN 'collective' THEN 5 END,
         CASE p_plan WHEN 'standard' THEN 8 WHEN 'pro' THEN 30 WHEN 'collective' THEN 100 END;
$$;

-- For any member: whose plan covers the commune, and how full it is. The
-- plan's use across the host's other communes is for the host alone.
CREATE OR REPLACE FUNCTION public.commune_plan(p_commune_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_host text;
  v_is_host boolean;
  v_plan commune_private.host_plans;
  v_paid boolean;
  v_rank integer;
  v_limits record;
  v_people integer;
  v_used integer;
BEGIN
  IF NOT public.is_commune_member(p_commune_id) THEN
    RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501';
  END IF;
  SELECT created_by INTO v_host FROM public.communes WHERE id = p_commune_id;
  v_is_host := v_host = commune_private.data_api_user_id();
  SELECT * INTO v_plan FROM commune_private.host_plans WHERE user_id = v_host;
  v_paid := v_plan.user_id IS NOT NULL AND commune_private.plan_covers(v_plan.status, v_plan.period_ends_at);
  SELECT * INTO v_limits FROM commune_private.plan_limits(v_plan.plan);
  SELECT n INTO v_rank FROM (SELECT c.id, row_number() OVER (ORDER BY c.created_at, c.id) n
    FROM public.communes c WHERE c.created_by = v_host) x WHERE x.id = p_commune_id;
  SELECT count(*) INTO v_people FROM public.commune_members WHERE commune_id = p_commune_id AND active;
  IF v_is_host AND v_paid THEN
    SELECT count(*) INTO v_used
    FROM (SELECT c.id FROM public.communes c WHERE c.created_by = v_host
      ORDER BY c.created_at, c.id LIMIT v_limits.communes) covered
    JOIN public.commune_members m ON m.commune_id = covered.id AND m.active;
  END IF;
  RETURN jsonb_build_object(
    'hostUserId', v_host,
    'hostName', commune_private.member_name(v_host),
    'youAreHost', v_is_host,
    'plan', v_plan.plan,
    'status', coalesce(CASE WHEN v_plan.user_id IS NOT NULL AND NOT v_paid THEN 'lapsed' ELSE v_plan.status END, 'none'),
    'endsAt', v_plan.period_ends_at,
    'covered', coalesce(v_paid AND v_rank <= v_limits.communes, false),
    'people', v_people,
    'peopleUsed', v_used,
    'peopleLimit', v_limits.people,
    'communeLimit', v_limits.communes);
END;
$$;

REVOKE ALL ON FUNCTION commune_private.plan_limits(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.commune_plan(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.commune_plan(uuid) TO authenticated;

COMMIT;
