-- Alerts on a phone (0060): who can register one, and what queues for whom.
-- Runs on the stub database (local_auth_stub.sql and every migration).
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
-- Who has something waiting, and forgets it.
CREATE FUNCTION pg_temp.queued() RETURNS text LANGUAGE sql AS $$
  WITH gone AS (DELETE FROM commune_private.phone_alerts RETURNING token)
  SELECT coalesce(string_agg(p.user_id, ' ' ORDER BY p.user_id), '') FROM gone JOIN commune_private.phones p USING (token) $$;

INSERT INTO neon_auth."user" (id, name, email, "emailVerified") VALUES
  ('alex', 'Alex Reed', 'alex@maple.test', true), ('bill', 'Bill Ing', 'bill@maple.test', true), ('homer', 'Homer Homes', 'homer@maple.test', true), ('rita', 'Rita Repairs', 'rita@maple.test', true),
  ('maya', 'Maya Reyes', 'maya@example.test', true), ('theo', 'Theo Park', 'theo@example.test', true), ('away', 'Ade Away', 'ade@example.test', true), ('mei', 'Mei Other', 'mei@example.test', true);

DO $$
DECLARE v_operator uuid; v_home uuid; v_commune uuid; v_repair uuid; v_visit uuid; v_person text; v_alert commune_private.phone_alerts; v_today date := commune_private.uk_today();
BEGIN
  PERFORM pg_temp.act('alex');
  v_operator := (public.start_operator('Maple Housing', 'company', '01234567', NULL, NULL, NULL, gen_random_uuid()) ->> 'id')::uuid;
  UPDATE commune_private.operators SET status = 'approved';
  INSERT INTO commune_private.operator_staff (operator_id, user_id, role) VALUES (v_operator, 'bill', 'billing'), (v_operator, 'homer', 'homes'), (v_operator, 'rita', 'repairs');
  PERFORM public.add_operator_homes('[{"reference":"P-1","building":"North","email":"maya@example.test"}]', gen_random_uuid());
  v_home := (public.operator_account() -> 'homes' -> 0 ->> 'id')::uuid;
  PERFORM pg_temp.act('maya');
  v_commune := (public.answer_home_invite((public.my_home_invites() -> 'homes' -> 0 ->> 'id')::uuid, true, NULL, 'Maple Terrace', NULL, gen_random_uuid()) ->> 'communeId')::uuid;
  INSERT INTO public.commune_members (commune_id, user_id, role) VALUES (v_commune, 'theo', 'member'), (v_commune, 'away', 'member');
  PERFORM public.set_lives_here(v_commune, 'away', false);

  -- With no phones, nothing queues.
  PERFORM pg_temp.act('theo');
  PERFORM public.send_home_repair(v_commune, 'Drip', '', true, NULL, gen_random_uuid());
  PERFORM pg_temp.is(NOT EXISTS (SELECT 1 FROM commune_private.phone_alerts), 'nobody has a phone');

  -- Registering one.
  PERFORM pg_temp.refused($q$SELECT public.keep_phone('not a token', 'ios', ARRAY['home'])$q$, '22023', 'an address that isn''t Expo''s');
  PERFORM pg_temp.refused(format('SELECT public.keep_phone(%L, ''web'', ARRAY[''home''])', pg_temp.phone('theo')), '22023', 'a browser');
  PERFORM pg_temp.refused(format('SELECT public.keep_phone(%L, ''ios'', ARRAY[''bills''])', pg_temp.phone('theo')), '22023', 'a kind there isn''t');
  PERFORM pg_temp.refused(format('SELECT public.keep_phone(%L, ''ios'', ARRAY[NULL]::text[])', pg_temp.phone('theo')), '22023', 'no kind');
  FOREACH v_person IN ARRAY ARRAY['alex', 'bill', 'homer', 'rita', 'maya', 'theo', 'away', 'mei'] LOOP
    PERFORM pg_temp.act(v_person);
    PERFORM public.keep_phone(pg_temp.phone(v_person), 'ios', ARRAY['landlord', 'home', 'home']);
    PERFORM public.keep_phone(pg_temp.phone(v_person), 'ios', ARRAY['home', 'landlord']);
  END LOOP;
  PERFORM pg_temp.is((SELECT count(*) FROM commune_private.phones) = 8, 'one row for each phone');

  -- An urgent repair goes to the people who deal with repairs, and says nothing of who sent it.
  PERFORM pg_temp.act('theo');
  PERFORM public.send_home_repair(v_commune, 'Lamp', '', false, NULL, gen_random_uuid());
  PERFORM pg_temp.is(pg_temp.queued() = '', 'an ordinary repair waits to be read');
  v_repair := (public.send_home_repair(v_commune, 'No hot water', 'Theo here.', true, NULL, gen_random_uuid()) ->> 'id')::uuid;
  SELECT * INTO v_alert FROM commune_private.phone_alerts LIMIT 1;
  PERFORM pg_temp.is(v_alert.title = 'Urgent repair: P-1' AND v_alert.body = 'No hot water' AND v_alert.opens = '/landlord/repairs' AND v_alert.urgent AND v_alert.commune_id IS NULL, 'what it says');
  PERFORM pg_temp.is(pg_temp.queued() = 'alex rita', 'the owner and repairs');

  -- The answer goes to the people who live there.
  PERFORM pg_temp.act('rita');
  PERFORM public.answer_home_repair(v_repair, 1, false, v_today + 1, 9::smallint, NULL);
  SELECT * INTO v_alert FROM commune_private.phone_alerts LIMIT 1;
  PERFORM pg_temp.is(v_alert.title = 'About your repair' AND v_alert.body LIKE 'No hot water: %9am to 11am.' AND v_alert.opens = '/your-home' AND v_alert.commune_id = v_commune, 'when they are coming');
  PERFORM pg_temp.is(pg_temp.queued() = 'maya theo', 'nobody who lives elsewhere');

  -- A visit, both ways.
  v_visit := (public.ask_home_visit(v_home, 'Gas safety check', v_today + 3, 10::smallint, NULL, gen_random_uuid()) ->> 'id')::uuid;
  PERFORM pg_temp.is((SELECT bool_and(title = 'About a visit' AND body LIKE 'Maple Housing asks to visit: Gas safety check.%') FROM commune_private.phone_alerts), 'why and when');
  PERFORM pg_temp.is(pg_temp.queued() = 'maya theo', 'asked');
  PERFORM pg_temp.act('maya');
  PERFORM public.answer_home_visit(v_visit, NULL, NULL, 1);
  PERFORM pg_temp.is((SELECT bool_and(title = 'P-1 said yes to your visit' AND opens = '/landlord/visits' AND body = 'Gas safety check') FROM commune_private.phone_alerts), 'the home''s answer');
  PERFORM pg_temp.is(pg_temp.queued() = 'alex homer rita', 'everyone who deals with visits');

  -- A notice, for those who haven't turned this kind off.
  PERFORM pg_temp.act('theo');
  PERFORM public.keep_phone(pg_temp.phone('theo'), 'ios', ARRAY['landlord']);
  PERFORM pg_temp.act('homer');
  PERFORM public.send_home_notice(NULL, 'Bin day moves', 'Wednesday now.', gen_random_uuid());
  PERFORM pg_temp.is((SELECT bool_and(title = 'Notice from Maple Housing' AND body = 'Bin day moves' AND queued_by = 'homer') FROM commune_private.phone_alerts), 'its title only');
  PERFORM pg_temp.is(pg_temp.queued() = 'maya', 'not the one who turned it off');

  -- Handing the phone on, signing out and too many phones.
  PERFORM public.send_home_notice(NULL, 'Lift is out', 'Until Friday.', gen_random_uuid());
  PERFORM pg_temp.act('mei');
  PERFORM public.keep_phone(pg_temp.phone('maya'), 'android', ARRAY['home']);
  PERFORM pg_temp.is(NOT EXISTS (SELECT 1 FROM commune_private.phone_alerts), 'the next person on a phone doesn''t get the last one''s');
  PERFORM pg_temp.is((SELECT user_id = 'mei' AND platform = 'android' FROM commune_private.phones WHERE token = pg_temp.phone('maya')), 'it is theirs now');
  PERFORM public.forget_phone(pg_temp.phone('rita'));
  PERFORM pg_temp.is(EXISTS (SELECT 1 FROM commune_private.phones WHERE token = pg_temp.phone('rita')), 'nobody takes away someone else''s');
  PERFORM public.forget_phone(pg_temp.phone('maya'));
  PERFORM pg_temp.is(NOT EXISTS (SELECT 1 FROM commune_private.phones WHERE token = pg_temp.phone('maya')), 'signed out');
  FOR i IN 1..13 LOOP PERFORM public.keep_phone(pg_temp.phone('mei' || i), 'ios', ARRAY['home']); END LOOP;
  PERFORM pg_temp.is((SELECT count(*) FROM commune_private.phones WHERE user_id = 'mei') = 10 AND EXISTS (SELECT 1 FROM commune_private.phones WHERE token = pg_temp.phone('mei13')), 'the newest ten');
END;
$$;

DO $$
BEGIN
  PERFORM pg_temp.act('mei');
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.refused('SELECT * FROM commune_private.phones', '42501', 'reading phones');
  PERFORM pg_temp.refused('SELECT * FROM commune_private.phone_alerts', '42501', 'reading alerts');
  PERFORM pg_temp.refused($q$SELECT commune_private.queue_phone_alerts(ARRAY['alex'], 'home', 'a', 'b', '/', NULL, false)$q$, '42501', 'alerting anybody');
END;
$$;
ROLLBACK;
