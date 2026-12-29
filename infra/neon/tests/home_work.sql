-- What passes between an operator and a home (0058): repairs, visits, notices,
-- certificates, home packs and files, and who can read or change each. Runs on
-- the stub database (local_auth_stub.sql and every migration).
BEGIN;

CREATE FUNCTION pg_temp.act(p_user text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true) $$;
-- Runs a statement that has to be refused with this SQLSTATE.
CREATE FUNCTION pg_temp.refused(p_sql text, p_state text, p_what text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_message text;
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE <> p_state THEN RAISE EXCEPTION '%: expected %, got % (%)', p_what, p_state, SQLSTATE, SQLERRM; END IF;
    RETURN SQLERRM;
  END;
  RAISE EXCEPTION '% was allowed', p_what;
END;
$$;
CREATE FUNCTION pg_temp.is(p_ok boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'Failed: %', p_what; END IF; END; $$;
CREATE FUNCTION pg_temp.home(p_reference text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT h FROM jsonb_array_elements(public.operator_account() -> 'homes') h WHERE h ->> 'reference' = p_reference $$;
CREATE FUNCTION pg_temp.invite(p_reference text, p_email text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.invite_to_homes(jsonb_build_array(jsonb_build_object('homeId', pg_temp.home(p_reference) ->> 'id', 'email', p_email)), gen_random_uuid()) $$;

CREATE FUNCTION pg_temp.file(p_user text, p_kind text, p_type text DEFAULT 'image/jpeg') RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  PERFORM pg_temp.act(p_user);
  v_id := public.new_home_file(p_kind, p_type, 1000);
  PERFORM pg_temp.is(commune_private.home_file_access(v_id, p_user, true) IS NOT NULL AND commune_private.home_file_access(v_id, p_user || 'x', true) IS NULL, 'only its sender stores a file');
  PERFORM commune_private.home_file_stored(v_id);
  PERFORM pg_temp.is(commune_private.home_file_access(v_id, p_user, true) IS NULL, 'and only once');
  RETURN v_id;
END;
$$;
CREATE FUNCTION pg_temp.who_can_open(p_file uuid) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(u.id, ' ' ORDER BY u.id) FROM neon_auth."user" u WHERE commune_private.home_file_access(p_file, u.id, false) IS NOT NULL $$;

INSERT INTO neon_auth."user" (id, name, email, "emailVerified") VALUES
  ('approver', 'Jo Approver', 'jo@example.test', true),
  ('alex', 'Alex Reed', 'alex@maple.test', true), ('bill', 'Bill Ing', 'bill@maple.test', true), ('homer', 'Homer Homes', 'homer@maple.test', true), ('rita', 'Rita Repairs', 'rita@maple.test', true),
  ('rival', 'Rival Agent', 'rival@other.test', true),
  ('maya', 'Maya Reyes', 'maya@example.test', true), ('theo', 'Theo Park', 'theo@example.test', true),
  ('mei', 'Mei Newcomer', 'mei@example.test', true), ('nina', 'Nina Next', 'nina@example.test', true);
INSERT INTO commune_private.admin_team (user_id, role) VALUES ('approver', 'checks');

DO $$
DECLARE
  v_operator uuid; v_home uuid; v_other uuid; v_commune uuid; v_other_commune uuid; v_file uuid; v_doc uuid; v_id uuid; v_visit uuid; v_request uuid := gen_random_uuid(); v_a jsonb; v_text text; v_name text;
  v_today date := commune_private.uk_today();
BEGIN
  -- A landlord signs up with a document, which only they and an approver can open.
  v_doc := pg_temp.file('alex', 'document', 'application/pdf');
  PERFORM pg_temp.is(pg_temp.who_can_open(v_doc) = 'alex', 'a file nobody has used is its sender''s');
  PERFORM pg_temp.act('rival');
  PERFORM pg_temp.refused(format('SELECT public.start_operator(''Rival'', ''landlord'', NULL, NULL, NULL, %L, gen_random_uuid())', v_doc), '22023', 'using someone else''s document');
  PERFORM public.start_operator('Rival Lets', 'company', '07654321', NULL, NULL, NULL, gen_random_uuid());
  PERFORM pg_temp.act('alex');
  v_operator := (public.start_operator('Maple Housing', 'landlord', NULL, NULL, NULL, v_doc, gen_random_uuid()) ->> 'id')::uuid;
  PERFORM pg_temp.is(pg_temp.who_can_open(v_doc) = 'alex approver', 'the document is for them and the approver');
  UPDATE commune_private.operators SET status = 'approved';
  INSERT INTO commune_private.operator_staff (operator_id, user_id, role) VALUES (v_operator, 'bill', 'billing'), (v_operator, 'homer', 'homes'), (v_operator, 'rita', 'repairs');
  PERFORM public.add_operator_homes('[{"reference":"P-1","building":"North","email":"maya@example.test"},{"reference":"P-2","building":"South","email":"mei@example.test"},{"reference":"P-3","building":"North"}]', gen_random_uuid());
  v_home := (pg_temp.home('P-1') ->> 'id')::uuid; v_other := (pg_temp.home('P-2') ->> 'id')::uuid;
  PERFORM pg_temp.refused(format('SELECT public.ask_home_visit(%L, ''Gas check'', %L, 10::smallint, NULL, gen_random_uuid())', v_home, v_today + 3), 'P0001', 'asking to visit a home that hasn''t said yes');
  PERFORM pg_temp.act('maya');
  v_commune := (public.answer_home_invite((public.my_home_invites() -> 'homes' -> 0 ->> 'id')::uuid, true, NULL, 'Maple Terrace', NULL, gen_random_uuid()) ->> 'communeId')::uuid;
  INSERT INTO public.commune_members (commune_id, user_id, role) VALUES (v_commune, 'theo', 'member');
  PERFORM pg_temp.act('mei');
  v_other_commune := (public.answer_home_invite((public.my_home_invites() -> 'homes' -> 0 ->> 'id')::uuid, true, NULL, 'South Side', NULL, gen_random_uuid()) ->> 'communeId')::uuid;

  -- Repairs --------------------------------------------------------------------------------
  PERFORM pg_temp.refused(format('SELECT public.send_home_repair(%L, ''Broken'', '''', false, NULL, gen_random_uuid())', v_commune), '42501', 'a stranger sending a repair for a home');
  v_file := pg_temp.file('theo', 'repair');
  PERFORM pg_temp.refused($q$SELECT public.new_home_file('repair', 'application/pdf', 100)$q$, '22023', 'a PDF as a photo');
  PERFORM pg_temp.refused($q$SELECT public.new_home_file('repair', 'image/svg+xml', 100)$q$, '22023', 'a file that can carry a script');
  PERFORM pg_temp.refused($q$SELECT public.new_home_file('repair', 'image/jpeg', 9000000)$q$, '22023', 'a file that is too big');
  v_id := (public.send_home_repair(v_commune, 'No hot water', 'The boiler shows F28.', true, v_file, v_request) ->> 'id')::uuid;
  PERFORM pg_temp.is((public.send_home_repair(v_commune, 'No hot water', 'The boiler shows F28.', true, v_file, v_request) ->> 'id')::uuid = v_id, 'sending twice is once');
  PERFORM pg_temp.refused(format('SELECT public.send_home_repair(%L, ''Again'', '''', false, %L, gen_random_uuid())', v_commune, v_file), '22023', 'one photo on two repairs');
  PERFORM pg_temp.is(pg_temp.who_can_open(v_file) = 'alex homer maya rita theo', 'the photo is for the home and the people who deal with it');
  PERFORM pg_temp.act('rita');
  v_a := public.operator_work() -> 'repairs' -> 0;
  PERFORM pg_temp.is(v_a ->> 'title' = 'No hot water' AND (v_a ->> 'urgent')::boolean AND v_a ->> 'status' = 'new', 'the operator has it');
  FOREACH v_name IN ARRAY ARRAY['alex', 'homer', 'rita'] LOOP
    PERFORM pg_temp.act(v_name);
    v_text := public.operator_work()::text || coalesce(public.operator_account() ->> 'log', '');
    PERFORM pg_temp.is(v_text !~ 'theo|Theo|Maple Terrace' AND position(v_commune::text IN v_text) = 0, v_name || ' is not told who sent it');
  END LOOP;
  PERFORM pg_temp.act('bill');
  PERFORM pg_temp.refused('SELECT public.operator_work()', '42501', 'billing reading repairs');
  PERFORM pg_temp.refused(format('SELECT public.answer_home_repair(%L, 1, true, NULL, NULL, NULL)', v_id), '42501', 'billing answering a repair');
  PERFORM pg_temp.act('homer');
  PERFORM pg_temp.refused(format('SELECT public.answer_home_repair(%L, 1, true, NULL, NULL, NULL)', v_id), '42501', 'homes answering a repair');
  PERFORM pg_temp.act('rival');
  PERFORM pg_temp.is(public.operator_work() -> 'repairs' = '[]'::jsonb, 'another operator sees none of it');
  PERFORM pg_temp.refused(format('SELECT public.answer_home_repair(%L, 1, true, NULL, NULL, NULL)', v_id), '42501', 'another operator answering it');
  PERFORM pg_temp.act('mei');
  PERFORM pg_temp.is(public.my_home_work(v_other_commune) -> 'repairs' = '[]'::jsonb, 'nor does another home');
  PERFORM pg_temp.refused(format('SELECT public.my_home_work(%L)', v_commune), '42501', 'opening another home');
  PERFORM pg_temp.refused(format('SELECT public.change_home_repair(%L, ''withdraw'', 1)', v_id), '42501', 'withdrawing another home''s repair');
  PERFORM pg_temp.act('rita');
  PERFORM pg_temp.refused(format('SELECT public.answer_home_repair(%L, 1, false, %L, 9::smallint, NULL)', v_id, v_today - 1), '22023', 'booking yesterday');
  PERFORM public.answer_home_repair(v_id, 1, false, v_today + 1, 9::smallint, 'A plumber is coming.');
  PERFORM pg_temp.refused(format('SELECT public.answer_home_repair(%L, 1, true, NULL, NULL, NULL)', v_id), 'P0001', 'answering an old version');
  PERFORM pg_temp.act('maya');
  PERFORM pg_temp.is(public.my_home_work(v_commune) -> 'repairs' -> 0 @> jsonb_build_object('status', 'booked', 'bookedFrom', 9, 'reply', 'A plumber is coming.', 'sentBy', 'theo'), 'the residents see the answer, and who sent it');
  PERFORM pg_temp.is(EXISTS (SELECT 1 FROM public.notifications WHERE recipient_user_id = 'theo' AND notice_kind = 'home_repair' AND detail LIKE '%9am to 11am%'), 'and are told');
  PERFORM pg_temp.act('rita');
  PERFORM public.answer_home_repair(v_id, 2, true, NULL, NULL, NULL);
  PERFORM pg_temp.act('theo');
  PERFORM public.change_home_repair(v_id, 'still_broken', 3);
  PERFORM pg_temp.refused(format('SELECT public.change_home_repair(%L, ''withdraw'', 3)', v_id), 'P0001', 'changing an old version');

  -- Visits ------------------------------------------------------------------------------------
  PERFORM pg_temp.act('rita');
  PERFORM pg_temp.refused(format('SELECT public.ask_home_visit(%L, ''Gas check'', %L, 10::smallint, NULL, gen_random_uuid())', v_home, v_today), '22023', 'visiting today');
  PERFORM pg_temp.is(NOT commune_private.enough_notice((now() + interval '23 hours')::date, extract(hour FROM (now() + interval '22 hours') AT TIME ZONE 'Europe/London')::smallint), 'less than 24 hours');
  PERFORM pg_temp.refused(format('SELECT public.ask_home_visit(%L, ''Gas check'', %L, 22::smallint, NULL, gen_random_uuid())', v_home, v_today + 3), '22023', 'visiting at night');
  v_visit := (public.ask_home_visit(v_home, 'Gas safety check', v_today + 3, 10::smallint, NULL, gen_random_uuid()) ->> 'id')::uuid;
  PERFORM pg_temp.is((SELECT count(*) FROM commune_private.operator_emails WHERE kind = 'visit_asked') = 2, 'each person there gets an email');
  PERFORM pg_temp.is((SELECT bool_and(commune_private.operator_email_details(id) ->> 'when' LIKE '%10am to 12pm') FROM commune_private.operator_emails WHERE kind = 'visit_asked'), 'with the time');
  PERFORM pg_temp.act('mei');
  PERFORM pg_temp.refused(format('SELECT public.answer_home_visit(%L, NULL, NULL, 1)', v_visit), '42501', 'answering for another home');
  PERFORM pg_temp.act('theo');
  PERFORM public.answer_home_visit(v_visit, v_today + 4, 14::smallint, 1);
  PERFORM pg_temp.is(NOT EXISTS (SELECT 1 FROM commune_private.operator_emails WHERE kind = 'visit_asked' AND commune_private.operator_email_details(id) IS NOT NULL), 'an email that has gone stale is not sent');
  PERFORM pg_temp.act('rita');
  PERFORM pg_temp.is(public.operator_work() -> 'visits' -> 0 @> '{"status": "other", "otherFrom": 14}' AND NOT (public.operator_work() -> 'visits' -> 0)::text ~ 'theo|maya', 'the home''s answer, not whose');
  PERFORM public.change_home_visit(v_visit, 'agree', 2);
  PERFORM pg_temp.is((public.operator_work() -> 'visits' -> 0 ->> 'on')::date = v_today + 4 AND public.operator_work() -> 'visits' -> 0 ->> 'status' = 'yes', 'agreed at their time');
  PERFORM pg_temp.refused(format('SELECT public.ask_home_visit(%L, ''Gas check'', %L, 10::smallint, %L, gen_random_uuid())', v_home, v_today + 6, v_visit), 'P0001', 'moving a visit that is agreed');

  -- Notices ----------------------------------------------------------------------------------------
  PERFORM pg_temp.refused($q$SELECT public.send_home_notice(NULL, 'Bin day', 'Thursday now.', gen_random_uuid())$q$, '42501', 'repairs sending a notice');
  PERFORM pg_temp.act('homer');
  v_a := public.send_home_notice('North', 'Bin day moves', 'Bins go out on Wednesday night.', gen_random_uuid());
  PERFORM pg_temp.is((v_a ->> 'homes')::int = 1, 'only homes that said yes, in that building');
  PERFORM pg_temp.refused($q$SELECT public.send_home_notice('East', 'Bin day', 'Thursday now.', gen_random_uuid())$q$, 'P0001', 'a building with nobody in it');
  PERFORM pg_temp.act('theo');
  PERFORM pg_temp.is(jsonb_array_length(public.my_home_work(v_commune) -> 'notices') = 1, 'they have it');
  UPDATE public.notifications SET read_at = now() WHERE recipient_user_id = 'theo';
  PERFORM pg_temp.act('mei');
  PERFORM pg_temp.is(public.my_home_work(v_other_commune) -> 'notices' = '[]'::jsonb, 'the other building doesn''t');
  PERFORM pg_temp.act('homer');
  PERFORM pg_temp.is((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(public.operator_work() -> 'notices' -> 0) k) = ARRAY['body', 'building', 'homes', 'id', 'sentAt', 'title'], 'nothing about who has read it');

  -- Certificates ---------------------------------------------------------------------------------------
  v_file := pg_temp.file('rita', 'certificate', 'application/pdf');
  PERFORM pg_temp.refused(format('SELECT public.add_home_certificate(%L, ''gas'', %L, NULL, %L, gen_random_uuid())', v_home, v_today + 1, v_file), '22023', 'checked tomorrow');
  PERFORM pg_temp.refused(format('SELECT public.add_home_certificate(%L, ''gas'', %L, NULL, NULL, gen_random_uuid())', v_home, v_today), '22023', 'no certificate');
  v_a := public.add_home_certificate(v_home, 'gas', (v_today - interval '11 months')::date, NULL, v_file, gen_random_uuid());
  PERFORM pg_temp.is((v_a ->> 'dueOn')::date = ((v_today - interval '11 months')::date + interval '1 year')::date, 'a year from the check');
  PERFORM pg_temp.is(pg_temp.who_can_open(v_file) = 'alex homer maya rita theo', 'the residents have their copy');
  -- One reminder at each stage, one email a day each.
  PERFORM pg_temp.is(commune_private.queue_certificate_reminders() = 2 AND commune_private.queue_certificate_reminders() = 0, 'an email to the owner and to repairs, once');
  PERFORM pg_temp.is((SELECT bool_and(commune_private.operator_email_details(id) #>> '{certificates,0,reference}' = 'P-1') FROM commune_private.operator_emails WHERE kind = 'certificates_due'), 'saying which home');
  -- Early by less than two months keeps the date.
  v_file := pg_temp.file('rita', 'certificate', 'application/pdf');
  v_a := public.add_home_certificate(v_home, 'gas', v_today, NULL, v_file, gen_random_uuid());
  PERFORM pg_temp.is((v_a ->> 'dueOn')::date = (((v_today - interval '11 months')::date + interval '1 year')::date + interval '1 year')::date, 'checked early, same date next year');
  v_file := pg_temp.file('rita', 'certificate', 'application/pdf');
  PERFORM pg_temp.refused(format('SELECT public.add_home_certificate(%L, ''electrics'', %L, %L, %L, gen_random_uuid())', v_home, v_today, v_today + 3000, v_file), '22023', 'electrics lasting longer than the law allows');
  PERFORM public.add_home_certificate(v_home, 'electrics', v_today, (v_today + interval '3 years')::date, v_file, gen_random_uuid());
  PERFORM pg_temp.is(jsonb_array_length(public.operator_work() -> 'certificates') = 2, 'only the ones in force');

  -- Home packs -------------------------------------------------------------------------------------------
  PERFORM pg_temp.act('homer');
  PERFORM pg_temp.is(public.save_home_pack('North', '[{"title":"Bins","body":"Tuesday."}]', 0) = 1, 'written');
  PERFORM pg_temp.refused($q$SELECT public.save_home_pack('North', '[{"title":"Bins","body":"Friday."}]', 0)$q$, 'P0001', 'writing over somebody else''s change');
  PERFORM pg_temp.refused($q$SELECT public.save_home_pack('North', '[{"title":"Bins","body":" "}]', 1)$q$, '22023', 'an empty part');
  PERFORM pg_temp.is(public.save_home_pack('North', '[{"title":"Bins","body":"Friday."}]', 1) = 2, 'changed');
  PERFORM pg_temp.act('mei');
  PERFORM pg_temp.is(public.my_home_work(v_other_commune) ->> 'pack' IS NULL, 'another building''s pack');
  PERFORM pg_temp.act('maya');
  PERFORM pg_temp.is(public.my_home_work(v_commune) #>> '{pack,0,body}' = 'Friday.', 'they can read theirs');

  -- New residents ------------------------------------------------------------------------------------------
  PERFORM pg_temp.act('homer');
  PERFORM public.move_operator_home(v_home, v_today + 1, 'nina@example.test', gen_random_uuid());
  PERFORM pg_temp.act('nina');
  v_id := (public.answer_home_invite((public.my_home_invites() -> 'homes' -> 0 ->> 'id')::uuid, true, NULL, 'Fresh', NULL, gen_random_uuid()) ->> 'communeId')::uuid;
  UPDATE commune_private.operator_homes SET moving_on = v_today - 1 WHERE id = v_home;
  UPDATE commune_private.home_tenancies SET ends_on = v_today - 1 WHERE commune_id = v_commune;
  v_a := public.my_home_work(v_id);
  PERFORM pg_temp.is(v_a -> 'repairs' = '[]'::jsonb AND v_a -> 'visits' = '[]'::jsonb AND v_a -> 'notices' = '[]'::jsonb, 'new residents don''t read the last ones'' messages');
  PERFORM pg_temp.is(jsonb_array_length(v_a -> 'certificates') = 2 AND v_a #>> '{pack,0,title}' = 'Bins', 'the certificates and home pack stay with the home');
  PERFORM pg_temp.is(pg_temp.who_can_open(v_file) = 'alex homer nina rita', 'and so do their files');
  PERFORM pg_temp.act('rita');
  PERFORM pg_temp.is(jsonb_array_length(public.operator_work() -> 'repairs') = 1, 'the repair stays with the home for the operator');
  PERFORM pg_temp.act('theo');
  PERFORM pg_temp.is(public.my_home_work(v_commune) IS NULL, 'the last residents are done with it');
  PERFORM pg_temp.refused(format('SELECT public.send_home_repair(%L, ''Broken'', '''', false, NULL, gen_random_uuid())', v_commune), 'P0001', 'the last residents sending a repair');
END;
$$;

DO $$
DECLARE v_table text; v_row record;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['home_repairs', 'home_visits', 'home_notices', 'home_notice_copies', 'home_certificates', 'home_certificate_reminders', 'home_packs'] LOOP
    IF has_table_privilege('authenticated', 'commune_private.' || v_table, 'SELECT, INSERT, UPDATE, DELETE') THEN RAISE EXCEPTION 'Clients can reach commune_private.%', v_table; END IF;
  END LOOP;
  FOR v_row IN SELECT p.oid, p.oid::regprocedure::text AS name, n.nspname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE p.proname ~ '(home_file|home_repair|home_visit|home_notice|home_certificate|certificate_reminders|home_pack|home_work|operator_work|visit_words|enough_notice|tenancy|home_operator)' AND n.nspname IN ('public', 'commune_private') LOOP
    IF has_function_privilege('anonymous', v_row.oid, 'EXECUTE') OR has_function_privilege('authenticated', v_row.oid, 'EXECUTE') <> (v_row.nspname = 'public') THEN
      RAISE EXCEPTION 'Wrong grant on %', v_row.name;
    END IF;
  END LOOP;
END;
$$;
ROLLBACK;
