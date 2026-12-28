-- Run only in an empty disposable local DB after local_auth_stub.sql and
-- every migration through 0053. Holding hosts to their plan's limits: off
-- until switched on, every way in, what each person is told, and that nothing
-- is taken from anyone already over.
BEGIN;

-- Acts as one person through the granted functions, or as the owner with NULL.
CREATE FUNCTION pg_temp.be(p_user text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN p_user IS NULL THEN '' ELSE json_build_object('sub', p_user, 'role', 'authenticated')::text END, true);
END;
$$;
-- Runs a statement that must be refused with exactly these words.
CREATE FUNCTION pg_temp.refused(p_sql text, p_words text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_words text; v_code text;
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_words = MESSAGE_TEXT, v_code = RETURNED_SQLSTATE;
    IF v_words <> p_words OR v_code <> 'P0001' THEN RAISE EXCEPTION 'Wrong refusal (%): %', v_code, v_words; END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'Not refused: %', p_sql;
END;
$$;
-- Gives a host a plan, or changes it, without the store.
CREATE FUNCTION pg_temp.plan(p_user text, p_plan text, p_status text DEFAULT 'active') RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO commune_private.store_events (event_id, type, app_user_id, sandbox, outcome, event)
    VALUES ('seed-' || p_user, 'TEST', p_user, true, 'applied', '{}') ON CONFLICT DO NOTHING;
  INSERT INTO commune_private.host_plans (user_id, plan, status, store, product_id, period_ends_at, sandbox, event_at, last_event_id)
    VALUES (p_user, p_plan, p_status, 'TEST', 'test', now() + interval '20 days', true, now(), 'seed-' || p_user)
    ON CONFLICT (user_id) DO UPDATE SET plan = excluded.plan, status = excluded.status;
END;
$$;
-- Fills a commune with p_count members made up for the purpose, past the check.
CREATE FUNCTION pg_temp.fill(p_commune uuid, p_from integer, p_count integer) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  UPDATE commune_private.plan_settings SET enforce_limits = false;
  INSERT INTO public.commune_members (commune_id, user_id, role)
    SELECT p_commune, 'limit-crowd-' || i, 'member' FROM generate_series(p_from, p_from + p_count - 1) i;
  UPDATE commune_private.plan_settings SET enforce_limits = true;
END;
$$;
-- Starts a commune and sets how old it is, since one transaction has one time.
CREATE FUNCTION pg_temp.start(p_name text, p_age interval) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid := public.create_commune(p_name, 'household', 'GBP');
BEGIN
  UPDATE public.communes SET created_at = now() - p_age WHERE id = v_id;
  RETURN v_id;
END;
$$;

INSERT INTO neon_auth."user" (id, name, email, "emailVerified")
  SELECT 'limit-crowd-' || i, 'Crowd ' || i, 'crowd' || i || '@limits.test', true FROM generate_series(1, 130) i;
INSERT INTO neon_auth."user" (id, name, email, "emailVerified") VALUES
  ('limit-host-001', 'Hana', 'hana@limits.test', true), ('limit-admin-02', 'Ade', 'ade@limits.test', true),
  ('limit-new-0003', 'Nia', 'nia@limits.test', true), ('limit-other-04', 'Oz', 'oz@limits.test', true);

-- The switch: off as released, and out of clients' reach.
DO $$
BEGIN
  IF (SELECT enforce_limits FROM commune_private.plan_settings) THEN RAISE EXCEPTION 'The check was released switched on'; END IF;
  IF has_table_privilege('authenticated', 'commune_private.plan_settings', 'SELECT, INSERT, UPDATE, DELETE')
    OR has_function_privilege('authenticated', 'commune_private.commune_host(uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'commune_private.host_communes(text)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'commune_private.host_places(text, integer)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'commune_private.check_plan_limits()', 'EXECUTE') THEN
    RAISE EXCEPTION 'A client can reach the plan check';
  END IF;
END;
$$;

DO $$
DECLARE
  v_home uuid; v_trip uuid; v_third uuid; v_old uuid; v_extra uuid;
  v_link text; v_code text; v_personal uuid; v_request uuid; v jsonb;
BEGIN
  -- Off: a second commune and a ninth person with no plan, as today.
  PERFORM pg_temp.be('limit-host-001');
  v_home := pg_temp.start('Limit home', '10 days');
  v_trip := pg_temp.start('Limit trip', '9 days');
  INSERT INTO public.commune_members (commune_id, user_id, role)
    SELECT v_home, 'limit-crowd-' || i, 'member' FROM generate_series(1, 9) i;
  INSERT INTO public.commune_members (commune_id, user_id, role) VALUES (v_home, 'limit-admin-02', 'admin');

  -- On, with eleven people, two communes and no plan. Nothing is taken away,
  -- and nothing can grow.
  UPDATE commune_private.plan_settings SET enforce_limits = true;
  IF (SELECT count(*) FROM public.commune_members WHERE commune_id = v_home AND active) <> 11 THEN RAISE EXCEPTION 'Someone was removed'; END IF;
  PERFORM pg_temp.refused($q$SELECT public.create_commune('Third', 'trip', 'GBP')$q$,
    'Without a plan you can have 1 commune. Pro covers up to 3.');
  v_link := public.create_commune_invite(v_home, 'nia@limits.test', 'member');
  PERFORM pg_temp.be('limit-new-0003');
  PERFORM pg_temp.refused(format('SELECT public.accept_commune_invite(%L)', v_link),
    'This commune is full for now. Whoever pays for it can make room.');
  -- Bills, roles and leaving carry on.
  PERFORM pg_temp.be('limit-host-001');
  PERFORM public.manage_commune_member(v_home, 'limit-crowd-1', 'admin');
  PERFORM public.manage_commune_member(v_home, 'limit-crowd-1', 'member');
  PERFORM pg_temp.be('limit-crowd-9');
  PERFORM public.manage_commune_member(v_home, 'limit-crowd-9', 'leave');

  -- Pro: the same invitation still works, since the refusal undid itself.
  PERFORM pg_temp.plan('limit-host-001', 'pro');
  PERFORM pg_temp.be('limit-new-0003');
  IF public.accept_commune_invite(v_link) <> v_home THEN RAISE EXCEPTION 'The invitation was used up by the refusal'; END IF;
  -- Home 11, trip 1. A third commune fits, a fourth does not.
  PERFORM pg_temp.be('limit-host-001');
  v_third := pg_temp.start('Limit third', '8 days');
  PERFORM pg_temp.refused($q$SELECT public.create_commune('Fourth', 'trip', 'GBP')$q$, 'Your plan covers 3 communes. Collective covers up to 5.');

  -- Exactly thirty across the three: home 11, trip 18, third 1.
  PERFORM pg_temp.fill(v_trip, 20, 16);
  v := public.commune_plan(v_home);
  IF (v->>'peopleUsed')::int <> 29 OR (v->>'people')::int <> 11 THEN RAISE EXCEPTION 'Counting the pool: %', v; END IF;

  -- Every way in is taken once there is a place, and refused once there is not.
  v_link := public.create_commune_invite(v_third, 'oz@limits.test', 'member');
  PERFORM pg_temp.be('limit-other-04');
  PERFORM public.accept_commune_invite(v_link);
  v := NULL;
  PERFORM pg_temp.be('limit-host-001');
  IF (public.commune_plan(v_third)->>'peopleUsed')::int <> 30 THEN RAISE EXCEPTION 'The thirtieth place'; END IF;

  -- An emailed invitation, to a new person and to one in another of them: a
  -- person takes a place in each commune.
  v_link := public.create_commune_invite(v_third, 'nia@limits.test', 'member');
  PERFORM pg_temp.be('limit-new-0003');
  PERFORM pg_temp.refused(format('SELECT public.accept_commune_invite(%L)', v_link),
    'This commune is full for now. Whoever pays for it can make room.');
  -- An invitation inside the app.
  PERFORM pg_temp.be('limit-host-001');
  PERFORM public.create_personal_invite(v_third, 'Crowd', 'link');
  SELECT id INTO v_personal FROM public.commune_invites WHERE commune_id = v_third AND invitee_name = 'Crowd';
  INSERT INTO commune_private.invite_addressees (invite_id, user_id) VALUES (v_personal, 'limit-crowd-60');
  PERFORM pg_temp.be('limit-crowd-60');
  PERFORM pg_temp.refused(format('SELECT public.accept_my_invite(%L)', v_personal),
    'This commune is full for now. Whoever pays for it can make room.');
  IF (SELECT accepted_at FROM public.commune_invites WHERE id = v_personal) IS NOT NULL THEN RAISE EXCEPTION 'A refused invitation was used'; END IF;
  -- A join code: asking is allowed, and the answer needs a place. The host is
  -- told why; another admin is told only that it is full.
  PERFORM pg_temp.be('limit-host-001');
  PERFORM public.create_join_code(v_home, 'sticker', gen_random_uuid());
  SELECT token INTO v_code FROM public.commune_join_codes WHERE commune_id = v_home;
  PERFORM pg_temp.be('limit-crowd-60');
  v_request := (public.request_to_join(v_code, gen_random_uuid())->>'requestId')::uuid;
  PERFORM pg_temp.be('limit-host-001');
  PERFORM pg_temp.refused(format('SELECT public.decide_join_request(%L, ''approve'')', v_request),
    'Your plan has room for 30 people, and every place is taken. Collective has room for 100.');
  PERFORM pg_temp.be('limit-admin-02');
  PERFORM pg_temp.refused(format('SELECT public.decide_join_request(%L, ''approve'')', v_request),
    'This commune is full for now. Whoever pays for it can make room.');
  IF (SELECT status FROM public.commune_join_requests WHERE id = v_request) <> 'pending' THEN RAISE EXCEPTION 'A refused request was closed'; END IF;
  -- A code that lets people straight in.
  UPDATE public.communes SET join_mode = 'instant' WHERE id = v_home;
  PERFORM pg_temp.be('limit-crowd-61');
  PERFORM pg_temp.refused(format('SELECT public.request_to_join(%L, gen_random_uuid())', v_code),
    'This commune is full for now. Whoever pays for it can make room.');
  -- Coming back.
  PERFORM pg_temp.refused(format('UPDATE public.commune_members SET active = true WHERE commune_id = %L AND user_id = ''limit-crowd-9''', v_home),
    'This commune is full for now. Whoever pays for it can make room.');

  -- Someone leaving one commune makes room in another.
  PERFORM pg_temp.be('limit-other-04');
  PERFORM public.manage_commune_member(v_third, 'limit-other-04', 'leave');
  PERFORM pg_temp.be('limit-admin-02');
  PERFORM public.decide_join_request(v_request, 'approve');
  IF NOT EXISTS (SELECT 1 FROM public.commune_members WHERE commune_id = v_home AND user_id = 'limit-crowd-60' AND active) THEN
    RAISE EXCEPTION 'A freed place was not given out';
  END IF;

  -- Collective: five communes and a hundred people.
  PERFORM pg_temp.plan('limit-host-001', 'collective');
  PERFORM pg_temp.be('limit-host-001');
  v_old := pg_temp.start('Limit fourth', '7 days');
  v_extra := pg_temp.start('Limit fifth', '6 days');
  PERFORM pg_temp.refused($q$SELECT public.create_commune('Sixth', 'trip', 'GBP')$q$, 'Your plan covers 5 communes.');
  PERFORM pg_temp.fill(v_extra, 63, 67);
  v := public.commune_plan(v_home);
  IF (v->>'peopleUsed')::int <> 99 THEN RAISE EXCEPTION 'Ninety-nine: %', v; END IF;
  INSERT INTO public.commune_members (commune_id, user_id, role) VALUES (v_extra, 'limit-other-04', 'member');
  PERFORM pg_temp.refused(format('INSERT INTO public.commune_members (commune_id, user_id, role) VALUES (%L, ''limit-new-0003'', ''member'')', v_extra),
    'Your plan has room for 100 people, and every place is taken.');

  -- Down to Pro with five communes: all five stay, the two newest are not
  -- covered, and nobody joins them.
  PERFORM pg_temp.plan('limit-host-001', 'pro');
  IF (public.commune_plan(v_extra)->>'covered')::boolean OR NOT (public.commune_plan(v_third)->>'covered')::boolean
    OR (public.commune_plan(v_extra)->>'people')::int <> 69 THEN RAISE EXCEPTION 'After moving down'; END IF;
  PERFORM pg_temp.refused(format('INSERT INTO public.commune_members (commune_id, user_id, role) VALUES (%L, ''limit-new-0003'', ''member'')', v_old),
    'This commune isn''t covered. Your plan covers 3 communes.');

  -- Leaving a commune takes it off the plan, and the next one moves up. The
  -- admin who has been in it longest is its host now, with no plan of their
  -- own, so it is past the size they are held to and nobody new gets in.
  UPDATE public.commune_members SET joined_at = now() - interval '5 days' WHERE commune_id = v_home AND user_id = 'limit-admin-02';
  PERFORM public.manage_commune_member(v_home, 'limit-host-001', 'leave');
  IF NOT (public.commune_plan(v_old)->>'covered')::boolean THEN RAISE EXCEPTION 'The next commune did not move up'; END IF;
  PERFORM pg_temp.be('limit-admin-02');
  v := public.commune_plan(v_home);
  IF (v->>'covered')::boolean OR v->>'hostUserId' <> 'limit-admin-02' OR NOT (v->>'youAreHost')::boolean THEN RAISE EXCEPTION 'After the host left: %', v; END IF;
  PERFORM public.create_join_code(v_home, 'now', gen_random_uuid());
  SELECT token INTO v_code FROM public.commune_join_codes WHERE commune_id = v_home AND created_by = 'limit-admin-02';
  PERFORM pg_temp.be('limit-crowd-62');
  PERFORM pg_temp.refused(format('SELECT public.request_to_join(%L, gen_random_uuid())', v_code),
    'This commune is full for now. Whoever pays for it can make room.');
  -- With Standard and a commune of their own, theirs comes first and this one
  -- is not covered. With Pro both are, and people can join again.
  PERFORM pg_temp.plan('limit-admin-02', 'standard');
  PERFORM pg_temp.be('limit-admin-02');
  UPDATE commune_private.plan_settings SET enforce_limits = false;
  v_extra := public.create_commune('Ade home', 'household', 'GBP');
  UPDATE commune_private.plan_settings SET enforce_limits = true;
  IF NOT (public.commune_plan(v_extra)->>'covered')::boolean OR (public.commune_plan(v_home)->>'covered')::boolean THEN
    RAISE EXCEPTION 'A commune passed on pushed out their own';
  END IF;
  PERFORM pg_temp.plan('limit-admin-02', 'pro');
  PERFORM pg_temp.be('limit-crowd-62');
  IF public.request_to_join(v_code, gen_random_uuid())->>'status' <> 'joined' THEN RAISE EXCEPTION 'The new host''s plan did not cover it'; END IF;

  -- A plan that ended: held to Standard's size, everything still there.
  PERFORM pg_temp.plan('limit-host-001', 'pro', 'lapsed');
  PERFORM pg_temp.be('limit-host-001');
  PERFORM pg_temp.refused($q$SELECT public.create_commune('Again', 'trip', 'GBP')$q$, 'Without a plan you can have 1 commune. Pro covers up to 3.');
  -- And off again.
  UPDATE commune_private.plan_settings SET enforce_limits = false;
  PERFORM public.create_commune('Again', 'trip', 'GBP');
END;
$$;

-- A new host with no plan: one commune of eight, then the ninth is refused.
DO $$
DECLARE v_id uuid;
BEGIN
  UPDATE commune_private.plan_settings SET enforce_limits = true;
  PERFORM pg_temp.be('limit-other-04');
  v_id := public.create_commune('Oz home', 'household', 'GBP');
  INSERT INTO public.commune_members (commune_id, user_id, role)
    SELECT v_id, 'limit-crowd-' || i, 'member' FROM generate_series(1, 7) i;
  PERFORM pg_temp.refused(format('INSERT INTO public.commune_members (commune_id, user_id, role) VALUES (%L, ''limit-crowd-8'', ''member'')', v_id),
    'Without a plan there is room for 8 people, and every place is taken. Pro has room for 30.');
  PERFORM pg_temp.plan('limit-other-04', 'standard', 'trial');
  PERFORM pg_temp.refused(format('INSERT INTO public.commune_members (commune_id, user_id, role) VALUES (%L, ''limit-crowd-8'', ''member'')', v_id),
    'Your plan has room for 8 people, and every place is taken. Pro has room for 30.');
  PERFORM pg_temp.refused($q$SELECT public.create_commune('Two', 'trip', 'GBP')$q$, 'Your plan covers 1 commune. Pro covers up to 3.');
END;
$$;

ROLLBACK;
