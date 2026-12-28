-- Holds each host to their plan's limits (0052) when a commune is started or
-- someone joins one. SWITCHED OFF by this migration: until payments open
-- nobody can have a plan, so nobody is refused. Turn it on, as the owner, with
--
--   UPDATE commune_private.plan_settings SET enforce_limits = true;
--
-- and off again the same way. No client can read or change it.
--
-- The check is a trigger on commune_members, so every way in passes through it:
-- starting a commune, an emailed or personal invitation, an invitation inside
-- the app, a join code, an admin's yes, someone coming back, and any way added
-- later. A refusal undoes the whole command, so the invitation or request that
-- led to it stays open and works again once there is room.
--
-- Only growth is refused. Nobody is removed, and a host over their limit (a
-- smaller plan, or a plan that ended) keeps every commune, person and record.
-- Leaving, roles, bills and settling up are never checked.
--
-- Who the host is. The person who started a commune, while they are in it.
-- Once they leave, the admin who has been in it longest, so a commune always
-- has somebody who can pay for it. If the first host comes back it is theirs
-- again. A plan covers the communes a host started first, oldest first, and
-- then any passed to them, so being passed one never pushes out their own.
-- A host with no current plan is held to Standard's size. That is a limit on
-- size, not a free plan: 0054 pauses a commune nobody pays for.
--
-- What people are told. The host is told what their plan covers. Anyone else
-- learns only that this commune is full, never the host's plan or their other
-- communes.
--
-- Joins for one host are taken one at a time by a lock on the host, after the
-- commune's own row lock, which every caller already holds. Nothing else is
-- locked after it, so two joins cannot wait on each other.
--
-- Local only until it is released. Clients need no change: a refusal is P0001
-- with its own words, which every joining and starting screen already shows.
BEGIN;

CREATE TABLE commune_private.plan_settings (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  enforce_limits boolean NOT NULL DEFAULT false
);
REVOKE ALL ON commune_private.plan_settings FROM PUBLIC;
INSERT INTO commune_private.plan_settings DEFAULT VALUES;

-- Whose plan a commune is on: see the top.
CREATE FUNCTION commune_private.commune_host(p_commune_id uuid)
RETURNS text LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT m.user_id FROM public.commune_members m JOIN public.communes c ON c.id = m.commune_id
  WHERE m.commune_id = p_commune_id AND m.active
  ORDER BY m.user_id = c.created_by DESC, m.role = 'admin' DESC, m.joined_at, m.user_id
  LIMIT 1;
$$;

-- The communes on a host's plan in the order it covers them: the first
-- plan_limits(plan).communes of these.
CREATE FUNCTION commune_private.host_communes(p_host text)
RETURNS TABLE (commune_id uuid, place bigint) LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT c.id, row_number() OVER (ORDER BY c.created_by = p_host DESC, c.created_at, c.id)
  FROM public.commune_members m JOIN public.communes c ON c.id = m.commune_id
  WHERE m.user_id = p_host AND m.active AND commune_private.commune_host(c.id) = p_host;
$$;

-- Places taken across the first p_communes of them: one for each active member
-- of each commune.
CREATE FUNCTION commune_private.host_places(p_host text, p_communes integer)
RETURNS bigint LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT count(*) FROM commune_private.host_communes(p_host) h
  JOIN public.commune_members m ON m.commune_id = h.commune_id AND m.active
  WHERE h.place <= p_communes;
$$;

-- As 0052, but with the host and their communes read the same way as the check.
CREATE OR REPLACE FUNCTION public.commune_plan(p_commune_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_host text;
  v_is_host boolean;
  v_plan commune_private.host_plans;
  v_paid boolean;
  v_place bigint;
  v_limits record;
  v_people bigint;
  v_used bigint;
BEGIN
  IF NOT public.is_commune_member(p_commune_id) THEN
    RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501';
  END IF;
  v_host := commune_private.commune_host(p_commune_id);
  v_is_host := v_host = commune_private.data_api_user_id();
  SELECT * INTO v_plan FROM commune_private.host_plans WHERE user_id = v_host;
  v_paid := v_plan.user_id IS NOT NULL AND commune_private.plan_covers(v_plan.status, v_plan.period_ends_at);
  SELECT * INTO v_limits FROM commune_private.plan_limits(v_plan.plan);
  SELECT h.place INTO v_place FROM commune_private.host_communes(v_host) h WHERE h.commune_id = p_commune_id;
  SELECT count(*) INTO v_people FROM public.commune_members WHERE commune_id = p_commune_id AND active;
  IF v_is_host AND v_paid THEN
    v_used := commune_private.host_places(v_host, v_limits.communes);
  END IF;
  RETURN jsonb_build_object(
    'hostUserId', v_host,
    'hostName', commune_private.member_name(v_host),
    'youAreHost', v_is_host,
    'plan', v_plan.plan,
    'status', coalesce(CASE WHEN v_plan.user_id IS NOT NULL AND NOT v_paid THEN 'lapsed' ELSE v_plan.status END, 'none'),
    'endsAt', v_plan.period_ends_at,
    'covered', coalesce(v_paid AND v_place <= v_limits.communes, false),
    'people', v_people,
    'peopleUsed', v_used,
    'peopleLimit', v_limits.people,
    'communeLimit', v_limits.communes);
END;
$$;

-- Runs once the member is in, so the counts include them; a refusal takes them
-- out again with the rest of the command.
CREATE FUNCTION commune_private.check_plan_limits()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_host text;
  v_plan text;
  v_limits record;
  v_place bigint;
  -- The next plan up, and nothing on the biggest.
  v_bigger text;
  v_next record;
  v_covers text;
  v_reason text;
BEGIN
  IF NOT coalesce((SELECT enforce_limits FROM commune_private.plan_settings), false) THEN
    RETURN NULL;
  END IF;
  v_host := commune_private.commune_host(NEW.commune_id);
  PERFORM pg_advisory_xact_lock(hashtextextended('plan-limits:' || v_host, 0));

  SELECT h.place INTO v_place FROM commune_private.host_communes(v_host) h WHERE h.commune_id = NEW.commune_id;
  SELECT p.plan INTO v_plan FROM commune_private.host_plans p
    WHERE p.user_id = v_host AND commune_private.plan_covers(p.status, p.period_ends_at);
  SELECT * INTO v_limits FROM commune_private.plan_limits(coalesce(v_plan, 'standard'));
  v_bigger := CASE coalesce(v_plan, 'standard') WHEN 'standard' THEN 'Pro' WHEN 'pro' THEN 'Collective' END;
  SELECT * INTO v_next FROM commune_private.plan_limits(lower(v_bigger));
  v_covers := format('%s %s commune%s', CASE WHEN v_plan IS NULL THEN 'Without a plan you can have' ELSE 'Your plan covers' END,
    v_limits.communes, CASE WHEN v_limits.communes = 1 THEN '' ELSE 's' END);

  -- One commune too many: the host starting or rejoining one, or anyone joining
  -- one the plan does not reach.
  IF v_place > v_limits.communes
    OR (NEW.user_id = v_host AND (SELECT count(*) FROM commune_private.host_communes(v_host)) > v_limits.communes) THEN
    v_reason := CASE
      WHEN NEW.user_id <> v_host THEN format('This commune isn''t covered. %s.', v_covers)
      ELSE format('%s.%s', v_covers, ' ' || v_bigger || ' covers up to ' || v_next.communes || '.') END;
  ELSIF commune_private.host_places(v_host, v_limits.communes) > v_limits.people THEN
    v_reason := format('%s for %s people, and every place is taken.%s',
      CASE WHEN v_plan IS NULL THEN 'Without a plan there is room' ELSE 'Your plan has room' END, v_limits.people,
      ' ' || v_bigger || ' has room for ' || v_next.people || '.');
  ELSE
    RETURN NULL;
  END IF;
  IF commune_private.data_api_user_id() IS DISTINCT FROM v_host THEN
    v_reason := 'This commune is full for now. Whoever pays for it can make room.';
  END IF;
  RAISE EXCEPTION '%', v_reason USING ERRCODE = 'P0001';
END;
$$;

CREATE TRIGGER plan_limits_join AFTER INSERT ON public.commune_members
  FOR EACH ROW WHEN (NEW.active) EXECUTE FUNCTION commune_private.check_plan_limits();
CREATE TRIGGER plan_limits_return AFTER UPDATE OF active ON public.commune_members
  FOR EACH ROW WHEN (NEW.active AND NOT OLD.active) EXECUTE FUNCTION commune_private.check_plan_limits();

REVOKE ALL ON FUNCTION commune_private.commune_host(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION commune_private.host_communes(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION commune_private.host_places(text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION commune_private.check_plan_limits() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.commune_plan(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.commune_plan(uuid) TO authenticated;

COMMIT;
