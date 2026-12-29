-- Passing a repair to somebody outside Commune (0061): what their link shows,
-- what it can do, and when it stops. Runs on the stub database
-- (local_auth_stub.sql and every migration).
BEGIN;

CREATE FUNCTION pg_temp.act(p_user text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true) $$;
CREATE FUNCTION pg_temp.is(p_ok boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'Failed: %', p_what; END IF; END; $$;
CREATE FUNCTION pg_temp.refused(p_sql text, p_state text, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE <> p_state THEN RAISE EXCEPTION '%: expected %, got % (%)', p_what, p_state, SQLSTATE, SQLERRM; END IF;
    RETURN;
  END;
  RAISE EXCEPTION '% was allowed', p_what;
END;
$$;
CREATE FUNCTION pg_temp.phone(p_user text) RETURNS text LANGUAGE sql AS $$ SELECT format('ExponentPushToken[%s]', rpad(p_user, 22, 'x')) $$;
-- Who has an alert waiting, and forgets it.
CREATE FUNCTION pg_temp.queued() RETURNS text LANGUAGE sql AS $$
  WITH gone AS (DELETE FROM commune_private.phone_alerts RETURNING token)
  SELECT coalesce(string_agg(p.user_id, ' ' ORDER BY p.user_id), '') FROM gone JOIN commune_private.phones p USING (token) $$;

INSERT INTO neon_auth."user" (id, name, email, "emailVerified") VALUES
  ('alex', 'Alex Reed', 'alex@maple.test', true), ('homer', 'Homer Homes', 'homer@maple.test', true), ('rita', 'Rita Repairs', 'rita@maple.test', true), ('rival', 'Rival Agent', 'rival@other.test', true),
  ('maya', 'Maya Reyes', 'maya@example.test', true), ('theo', 'Theo Park', 'theo@example.test', true);

DO $$
DECLARE v_operator uuid; v_commune uuid; v_repair uuid; v_file uuid; v_token text; v_next text; v_job jsonb; v_a jsonb; v_person text; v_request uuid := gen_random_uuid(); v_today date := commune_private.uk_today();
BEGIN
  PERFORM pg_temp.act('rival');
  PERFORM public.start_operator('Rival Lets', 'company', '07654321', NULL, NULL, NULL, gen_random_uuid());
  PERFORM pg_temp.act('alex');
  v_operator := (public.start_operator('Maple Housing', 'company', '01234567', NULL, NULL, NULL, gen_random_uuid()) ->> 'id')::uuid;
  UPDATE commune_private.operators SET status = 'approved';
  INSERT INTO commune_private.operator_staff (operator_id, user_id, role) VALUES (v_operator, 'homer', 'homes'), (v_operator, 'rita', 'repairs');
  PERFORM public.add_operator_homes('[{"reference":"P-1","building":"North","email":"maya@example.test"}]', gen_random_uuid());
  PERFORM pg_temp.act('maya');
  v_commune := (public.answer_home_invite((public.my_home_invites() -> 'homes' -> 0 ->> 'id')::uuid, true, NULL, 'Maple Terrace', NULL, gen_random_uuid()) ->> 'communeId')::uuid;
  INSERT INTO public.commune_members (commune_id, user_id, role) VALUES (v_commune, 'theo', 'member');
  PERFORM pg_temp.act('theo');
  v_file := public.new_home_file('repair', 'image/jpeg', 1000);
  PERFORM commune_private.home_file_stored(v_file);
  v_repair := (public.send_home_repair(v_commune, 'No hot water', 'The boiler shows F28.', true, v_file, gen_random_uuid()) ->> 'id')::uuid;

  -- Only the people who deal with repairs pass one on.
  FOREACH v_person IN ARRAY ARRAY['theo', 'homer', 'rival'] LOOP
    PERFORM pg_temp.act(v_person);
    PERFORM pg_temp.refused(format('SELECT public.pass_home_repair(%L, ''Dave'', NULL, gen_random_uuid())', v_repair), '42501', v_person || ' passing it on');
  END LOOP;
  PERFORM pg_temp.act('rita');
  PERFORM pg_temp.refused(format('SELECT public.pass_home_repair(%L, '' '', NULL, gen_random_uuid())', v_repair), '22023', 'to nobody');
  PERFORM pg_temp.refused(format('SELECT public.pass_home_repair(%L, ''Dave'', repeat(''x'', 301), gen_random_uuid())', v_repair), '22023', 'with too long a note');
  v_token := public.pass_home_repair(v_repair, ' Dave''s  Plumbing ', 'Keys at the desk.', v_request) ->> 'token';
  PERFORM pg_temp.is(v_token ~ '^[0-9a-f]{64}$' AND public.pass_home_repair(v_repair, 'Dave''s Plumbing', NULL, v_request) ->> 'token' = v_token, 'one link, however often it is sent');
  v_a := public.operator_work() -> 'repairs' -> 0 -> 'job';
  PERFORM pg_temp.is(v_a @> jsonb_build_object('to', 'Dave''s Plumbing', 'note', 'Keys at the desk.', 'token', v_token, 'endsOn', v_today + 30), 'the team can send it again');

  -- What the link shows: the job, and nothing about the people.
  v_job := commune_private.repair_job(v_token);
  PERFORM pg_temp.is((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(v_job) k)
    = ARRAY['bookedFrom', 'bookedOn', 'building', 'detail', 'note', 'operator', 'photo', 'reference', 'sentAt', 'status', 'title', 'to', 'today', 'urgent', 'version'], 'these things and no others');
  PERFORM pg_temp.is(v_job::text !~* 'theo|maya|maple terrace' AND position(v_commune::text IN v_job::text) = 0, 'nobody who lives there');
  PERFORM pg_temp.is(v_job #>> '{photo,id}' = v_file::text, 'with its photo');
  PERFORM pg_temp.is(commune_private.repair_job(repeat('0', 64)) IS NULL AND commune_private.repair_job(NULL) IS NULL, 'a made-up link');
  PERFORM pg_temp.act('theo');
  PERFORM pg_temp.is(public.my_home_work(v_commune) -> 'repairs' -> 0 ->> 'passedTo' = 'Dave''s Plumbing' AND position(v_token IN public.my_home_work(v_commune)::text) = 0, 'the residents see who has it, and not the link');

  -- They say when they are coming, signed in to nothing.
  FOREACH v_person IN ARRAY ARRAY['alex', 'homer', 'rita', 'theo'] LOOP
    PERFORM pg_temp.act(v_person);
    PERFORM public.keep_phone(pg_temp.phone(v_person), 'ios', ARRAY['home', 'landlord']);
  END LOOP;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM pg_temp.refused(format('SELECT commune_private.answer_repair_job(%L, 1, false, %L, 9::smallint)', v_token, v_today - 1), '22023', 'coming yesterday');
  PERFORM pg_temp.refused(format('SELECT commune_private.answer_repair_job(%L, 9, true, NULL, NULL)', v_token), 'P0001', 'answering an old version');
  PERFORM pg_temp.refused(format('SELECT commune_private.answer_repair_job(%L, 1, true, NULL, NULL)', repeat('0', 64)), 'P0002', 'a made-up link');
  v_job := commune_private.answer_repair_job(v_token, 1, false, v_today + 1, 9::smallint);
  PERFORM pg_temp.is(v_job ->> 'status' = 'booked' AND (v_job ->> 'bookedOn')::date = v_today + 1 AND (v_job ->> 'version')::int = 2, 'booked');
  PERFORM pg_temp.is((SELECT string_agg(DISTINCT title || ' / ' || body, ' | ' ORDER BY title || ' / ' || body) FROM commune_private.phone_alerts) LIKE 'About your repair / No hot water: %9am to 11am. | Booked: P-1 / Dave''s Plumbing: No hot water', 'what each side hears');
  PERFORM pg_temp.is(pg_temp.queued() = 'alex rita theo', 'the home, and who deals with repairs');
  PERFORM pg_temp.is(EXISTS (SELECT 1 FROM public.notifications WHERE recipient_user_id = 'theo' AND notice_kind = 'home_repair' AND detail LIKE 'No hot water: %'), 'and it is in the app');
  PERFORM pg_temp.act('rita');
  PERFORM pg_temp.is(public.operator_account() -> 'log' -> 0 @> '{"kind": "job_booked", "home": "P-1", "detail": "Dave''s Plumbing: No hot water", "by": null}', 'in the landlord''s list too');

  -- Fixed: it says so and shows no more. Still broken: the same link opens again.
  v_job := commune_private.answer_repair_job(v_token, 2, true, NULL, NULL);
  PERFORM pg_temp.is((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(v_job) k) = ARRAY['fixedOn', 'operator', 'status', 'title', 'to', 'today', 'version'], 'a done job forgets the address');
  PERFORM pg_temp.refused(format('SELECT commune_private.answer_repair_job(%L, 3, true, NULL, NULL)', v_token), 'P0001', 'fixing it twice');
  PERFORM pg_temp.refused(format('SELECT public.pass_home_repair(%L, ''Someone'', NULL, gen_random_uuid())', v_repair), 'P0001', 'passing on a done job');
  PERFORM pg_temp.act('theo');
  PERFORM public.change_home_repair(v_repair, 'still_broken', 3);
  PERFORM pg_temp.is(commune_private.repair_job(v_token) ->> 'status' = 'new' AND commune_private.repair_job(v_token) ->> 'reference' = 'P-1', 'back again');

  -- Passing it to someone else ends the last link, and so does ending it.
  PERFORM pg_temp.act('alex');
  v_next := public.pass_home_repair(v_repair, 'Sparks', NULL, gen_random_uuid()) ->> 'token';
  PERFORM pg_temp.is(commune_private.repair_job(v_token) IS NULL AND commune_private.repair_job(v_next) ->> 'to' = 'Sparks', 'one pair of hands');
  PERFORM pg_temp.refused(format('SELECT commune_private.answer_repair_job(%L, 4, true, NULL, NULL)', v_token), 'P0002', 'the old link');
  v_a := public.operator_work() -> 'repairs' -> 0 -> 'job';
  PERFORM pg_temp.act('rival');
  PERFORM pg_temp.refused(format('SELECT public.end_repair_job(%L)', v_a ->> 'id'), 'P0001', 'another landlord ending it');
  PERFORM pg_temp.act('rita');
  PERFORM public.end_repair_job((v_a ->> 'id')::uuid);
  PERFORM pg_temp.is(commune_private.repair_job(v_next) IS NULL AND public.operator_work() -> 'repairs' -> 0 ->> 'job' IS NULL, 'ended');

  -- Its time runs out, later when they are booked for later.
  v_token := public.pass_home_repair(v_repair, 'Sparks', NULL, gen_random_uuid()) ->> 'token';
  UPDATE commune_private.repair_jobs SET passed_at = now() - interval '31 days' WHERE token = v_token;
  PERFORM pg_temp.is(commune_private.repair_job(v_token) IS NULL, 'a month');
  UPDATE commune_private.home_repairs SET status = 'booked', booked_on = v_today - 7, booked_from = 9 WHERE id = v_repair;
  PERFORM pg_temp.is(commune_private.repair_job(v_token) IS NOT NULL, 'a week after the day booked');
  UPDATE commune_private.home_repairs SET booked_on = v_today - 8 WHERE id = v_repair;
  PERFORM pg_temp.is(commune_private.repair_job(v_token) IS NULL, 'and no longer');
  -- A new one can still be made after that.
  v_token := public.pass_home_repair(v_repair, 'Sparks', NULL, gen_random_uuid()) ->> 'token';
  UPDATE commune_private.operators SET status = 'closed' WHERE id = v_operator;
  PERFORM pg_temp.is(commune_private.repair_job(v_token) IS NULL, 'a landlord who has gone');
END;
$$;

DO $$
BEGIN
  PERFORM pg_temp.act('theo');
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.refused('SELECT * FROM commune_private.repair_jobs', '42501', 'reading links');
  PERFORM pg_temp.refused('SELECT commune_private.repair_job(NULL)', '42501', 'opening one without the worker');
  PERFORM pg_temp.refused('SELECT commune_private.answer_repair_job(NULL, 1, true, NULL, NULL)', '42501', 'answering one without the worker');
END;
$$;
ROLLBACK;
