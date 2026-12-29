-- The admin app's functions (0062): what each role may read and do, that places
-- under five communes are never named, and that the log can't be changed. Runs on
-- the stub database (local_auth_stub.sql and every migration).
BEGIN;

CREATE FUNCTION pg_temp.act(p_user text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true) $$;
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
CREATE FUNCTION pg_temp.is(p_ok boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'Failed: %', p_what; END IF; END; $$;

INSERT INTO neon_auth."user" (id, name, email, "emailVerified") VALUES
  ('owner', 'Ada Owner', 'ada@commune.test', true), ('support', 'Sol Support', 'sol@commune.test', true), ('checks', 'Cy Checks', 'cy@commune.test', true),
  ('money', 'Mo Money', 'mo@commune.test', true), ('viewer', 'Vi Viewer', 'vi@commune.test', true), ('new', 'Nia New', 'nia@commune.test', true),
  ('host', 'Priya Host', 'priya_h@example.test', true), ('mate', 'Theo Mate', 'theo@example.test', true), ('stranger', 'Stranger', 'stranger@example.test', true),
  ('lord', 'Alex Lord', 'alex@maple.test', true);
INSERT INTO commune_private.admin_team (user_id, role) VALUES ('owner', 'owner'), ('support', 'support'), ('checks', 'checks'), ('money', 'money'), ('viewer', 'viewer');

-- Old records, written without the triggers that would date their events today.
SET LOCAL session_replication_role = replica;
-- Six homes in LS6, three in York, one that can't be placed, and five trips to Lisbon.
INSERT INTO public.communes (name, kind, currency, created_by, created_at, address, destination)
  SELECT 'Home ' || g, 'household', 'GBP', 'host', now() - interval '80 days', CASE WHEN g <= 6 THEN g || ' Brudenell Road, Leeds LS6 1HA' WHEN g <= 9 THEN g || ' London Road, York' ELSE '' END, '' FROM generate_series(1, 10) g;
INSERT INTO public.communes (name, kind, currency, created_by, created_at, destination) SELECT 'Trip ' || g, 'trip', 'EUR', 'host', now() - interval '20 days', 'Lisbon' FROM generate_series(1, 5) g;
INSERT INTO public.commune_members (commune_id, user_id, role, joined_at) SELECT id, 'host', 'admin', created_at FROM public.communes ON CONFLICT DO NOTHING;
INSERT INTO public.commune_members (commune_id, user_id, role, joined_at) SELECT id, 'mate', 'member', created_at + interval '1 day' FROM public.communes ON CONFLICT DO NOTHING;
-- The host's first home is in York, which is too small to name even as where a trip starts.
UPDATE public.commune_members m SET joined_at = m.joined_at - interval '9 days' FROM public.communes c WHERE c.id = m.commune_id AND c.address LIKE '%York';
INSERT INTO public.expenses (commune_id, title, amount_minor, paid_by_user_id, recorded_by, created_at) SELECT id, 'Secret bill title', 4321, 'host', 'host', created_at + interval '1 day' FROM public.communes;
INSERT INTO public.commune_events (commune_id, actor_id, kind, entity_id, title, description, created_at)
  SELECT c.id, 'host', 'expense', c.id, 'Secret bill title', '', c.created_at + make_interval(days => g) FROM public.communes c CROSS JOIN generate_series(1, 60, 3) g WHERE c.kind = 'household' AND c.address LIKE '%Leeds%';
SET LOCAL session_replication_role = origin;

DO $$
DECLARE v_a jsonb; v_b jsonb; v_id uuid; v_operator uuid; v_role text; v_name text; v_version integer; v_request uuid := gen_random_uuid();
BEGIN
  -- Nobody outside the team learns anything.
  PERFORM pg_temp.act('stranger');
  PERFORM pg_temp.is(public.admin_me() IS NULL, 'a stranger has no place on the team');
  FOREACH v_name IN ARRAY ARRAY['admin_overview()', 'admin_watch()', 'admin_money()', 'admin_find_people(''priya'')', 'admin_person(''host'')', 'admin_allow_mail(''host'', ''because'')', 'admin_board()',
    'add_admin_work(''x'', '''', NULL, NULL, gen_random_uuid())', 'admin_health()', 'admin_switches()', 'set_admin_switch(''remind'', true, ''because'')', 'admin_local()', 'set_local_area(''LS6'', ''next'', '''')',
    'admin_people()', 'invite_admin(''a@b.test'', ''owner'')', 'change_admin(''owner'', NULL)', 'operator_checks()'] LOOP
    PERFORM pg_temp.refused('SELECT public.' || v_name, '42501', 'a stranger calling ' || v_name);
  END LOOP;

  -- What each role can open.
  FOR v_role, v_a IN SELECT * FROM (VALUES
    ('support', '["admin_overview()","admin_find_people(''priya'')","admin_person(''host'')","admin_board()","admin_health()","admin_local()"]'::jsonb),
    ('checks', '["admin_overview()","admin_board()","operator_checks()"]'), ('money', '["admin_overview()","admin_money()","admin_find_people(''priya'')","admin_person(''host'')","admin_board()"]'),
    ('viewer', '["admin_overview()","admin_money()","admin_health()","admin_local()"]')) x(r, f) LOOP
    PERFORM pg_temp.act(v_role);
    FOREACH v_name IN ARRAY ARRAY['admin_overview()', 'admin_watch()', 'admin_money()', 'admin_find_people(''priya'')', 'admin_person(''host'')', 'admin_board()', 'admin_health()', 'admin_switches()', 'admin_local()', 'admin_people()', 'operator_checks()'] LOOP
      IF v_a ? v_name THEN EXECUTE 'SELECT public.' || v_name;
      ELSE PERFORM pg_temp.refused('SELECT public.' || v_name, '42501', v_role || ' calling ' || v_name); END IF;
    END LOOP;
    PERFORM pg_temp.refused('SELECT public.set_admin_switch(''remind'', true, ''because'')', '42501', v_role || ' changing a switch');
    PERFORM pg_temp.refused('SELECT public.change_admin(''' || v_role || ''', ''owner'')', '42501', v_role || ' making itself an owner');
  END LOOP;
  PERFORM pg_temp.is(public.admin_money() -> 'landlords' = 'null'::jsonb, 'a viewer sees no landlord by name');

  -- Totals.
  PERFORM pg_temp.act('owner');
  v_a := public.admin_overview();
  PERFORM pg_temp.is((v_a ->> 'communes')::int = 15 AND (v_a ->> 'people')::int = 2 AND (v_a ->> 'noPlace')::int = 1, 'communes, people and those with no place: ' || (v_a - 'weeks' - 'towns')::text);
  PERFORM pg_temp.is(jsonb_array_length(v_a -> 'towns') = 1 AND v_a #>> '{towns,0,town}' = 'Leeds' AND (v_a ->> 'smallPlaces')::int = 3, 'York has three communes, so it is not named');
  PERFORM pg_temp.is(v_a #>> '{districts,0,district}' = 'LS6' AND v_a #>> '{trips,0,to}' = 'Lisbon' AND jsonb_array_length(v_a -> 'weeks') = 53, 'districts, trips and a year of weeks');
  PERFORM pg_temp.is(v_a::text !~ 'York|Brudenell|Secret|Home 1', 'no address, title or commune name in the totals');
  PERFORM pg_temp.is(v_a -> 'routes' = '[{"from": "Leeds", "to": "Lisbon", "communes": 5}]'::jsonb, 'where trips start: ' || (v_a -> 'routes')::text);
  UPDATE public.communes SET address = 'Flat 2, Bristol BS1 4DJ' WHERE name = 'Home 1';
  PERFORM public.admin_overview();
  PERFORM pg_temp.is((SELECT district FROM commune_private.commune_places p JOIN public.communes c ON c.id = p.commune_id WHERE c.name = 'Home 1') = 'BS1', 'a changed address is read again');
  PERFORM pg_temp.is((SELECT town FROM commune_private.place_of('12 London Road, leeds')) = 'Leeds' AND (SELECT count(*) FROM commune_private.place_of('somewhere nice, 3 York Road')) = 0
    AND (SELECT town FROM commune_private.place_of('York Road, York')) = 'York' AND (SELECT town FROM commune_private.place_of('Nice')) = 'Nice', 'the last town named, or none');
  v_a := public.admin_watch();
  PERFORM pg_temp.is(jsonb_array_length(v_a -> 'weeks') = 26 AND jsonb_array_length(v_a -> 'habits') = 5 AND (v_a #>> '{quiet,communes}')::int >= 0 AND jsonb_array_length(v_a -> 'kept') >= 1, 'the owner''s signals');
  PERFORM pg_temp.is((SELECT (h ->> 'withStayed')::int FROM jsonb_array_elements(v_a -> 'habits') h WHERE h ->> 'habit' = 'bill') = 6, 'six homes added a bill early and stayed');
  PERFORM pg_temp.is(v_a::text !~ 'Secret|4321|Priya|priya', 'no amount, title or name in the signals');

  -- Finding and helping a person.
  PERFORM pg_temp.act('support');
  PERFORM pg_temp.refused('SELECT public.admin_find_people(''pr'')', '22023', 'browsing by two letters');
  PERFORM pg_temp.is(jsonb_array_length(public.admin_find_people('%%%')) = 0 AND jsonb_array_length(public.admin_find_people('PRIYA_')) = 1, 'the search takes its letters literally');
  INSERT INTO public.email_suppressions (email, reason, provider_event_id) VALUES ('priya_h@example.test', 'bounce', 'e1'), ('theo@example.test', 'complaint', 'e2');
  v_a := public.admin_person('host');
  PERFORM pg_temp.is(v_a #>> '{refusedMail,reason}' = 'bounce' AND jsonb_array_length(v_a -> 'communes') = 15 AND v_a::text !~ 'Secret|4321|Brudenell', 'a person''s record, with no bill or address');
  PERFORM pg_temp.refused('SELECT public.admin_allow_mail(''host'', '''')', '22023', 'no reason');
  PERFORM public.admin_allow_mail('host', 'They fixed their inbox');
  PERFORM pg_temp.refused('SELECT public.admin_allow_mail(''mate'', ''They asked'')', 'P0001', 'emailing somebody who reported spam');
  PERFORM pg_temp.is(NOT EXISTS (SELECT 1 FROM public.email_suppressions WHERE email = 'priya_h@example.test'), 'mail is allowed again');

  -- Work.
  PERFORM pg_temp.act('lord');
  v_operator := (public.start_operator('Maple Housing', 'agent', '01234567', 'tpo', 'T1234', NULL, gen_random_uuid()) ->> 'id')::uuid;
  PERFORM pg_temp.act('support');
  PERFORM pg_temp.is(jsonb_array_length(public.admin_board() -> 'work') = 0, 'support isn''t given landlords to check');
  v_id := public.add_admin_work('Ring the council', '', 'Leeds', NULL, v_request);
  PERFORM pg_temp.is(public.add_admin_work('Ring the council', '', 'Leeds', NULL, v_request) = v_id, 'adding it twice is once');
  PERFORM pg_temp.refused(format('SELECT public.move_admin_work(%L, ''doing'', ''checks'', 1)', v_id), '22023', 'giving it to a role that can''t take it');
  PERFORM public.move_admin_work(v_id, 'doing', NULL, 1);
  PERFORM pg_temp.refused(format('SELECT public.move_admin_work(%L, ''done'', NULL, 1)', v_id), 'P0001', 'an old version');
  PERFORM public.note_admin_work(v_id, 'They call back on Monday');
  PERFORM public.move_admin_work(v_id, 'done', NULL, 2);
  PERFORM pg_temp.act('checks');
  v_a := public.admin_board() -> 'work' -> 0;
  PERFORM pg_temp.is(v_a ->> 'title' = 'Check Maple Housing' AND v_a ->> 'state' = 'new', 'a landlord to check puts itself on the board');
  PERFORM pg_temp.refused(format('SELECT public.move_admin_work(%L, ''done'', NULL, 1)', v_a ->> 'id'), 'P0001', 'ticking off a landlord unchecked');
  PERFORM pg_temp.refused(format('SELECT public.note_admin_work(%L, ''x'')', v_id), '42501', 'a note on work it can''t see');
  PERFORM public.decide_operator(v_operator, 'approve', NULL, 1);
  PERFORM pg_temp.is(public.admin_board() #>> '{work,0,state}' = 'done', 'and finishes itself');
  PERFORM pg_temp.is(EXISTS (SELECT 1 FROM commune_private.admin_log WHERE user_id = 'checks' AND action = 'approved' AND commune_private.admin_named(subject) = 'Maple Housing'), 'the decision is in the log');

  -- Thirty invitations in a day are for somebody to look at, once.
  INSERT INTO public.commune_invites (commune_id, email, role, token_hash, invited_by)
    SELECT (SELECT id FROM public.communes LIMIT 1), 'x' || g || '@example.test', 'member', sha256(g::text::bytea), 'mate' FROM generate_series(1, 30) g;
  PERFORM pg_temp.act('support');
  v_a := (SELECT w FROM jsonb_array_elements(public.admin_board() -> 'work') w WHERE w ->> 'kind' = 'person');
  PERFORM pg_temp.is(v_a ->> 'title' = '30 invitations in a day' AND v_a ->> 'detail' = 'Theo Mate. 0 accepted.', 'too many invitations: ' || coalesce(v_a::text, 'nothing'));
  PERFORM public.move_admin_work((v_a ->> 'id')::uuid, 'done', NULL, 1);
  PERFORM pg_temp.is((SELECT count(*) FROM jsonb_array_elements(public.admin_board() -> 'work') w WHERE w ->> 'kind' = 'person') = 1, 'and isn''t raised again the same week');

  -- Switches, in their order.
  PERFORM pg_temp.act('owner');
  PERFORM pg_temp.refused('SELECT public.set_admin_switch(''pause'', true, ''because'')', 'P0001', 'pausing before the reminder and limits');
  PERFORM pg_temp.refused('SELECT public.set_admin_switch(''remind'', true, '''')', '22023', 'a switch with no reason');
  PERFORM public.set_admin_switch('remind', true, 'Payments open next week');
  PERFORM public.set_admin_switch('limits', true, 'Payments open next week');
  PERFORM public.set_admin_switch('pause', true, 'Payments open next week');
  PERFORM pg_temp.is((public.admin_switches() ->> 'pauseFrom')::timestamptz > now() + interval '6 days', 'pausing starts a week later');
  PERFORM pg_temp.refused('SELECT public.set_admin_switch(''limits'', false, ''because'')', 'P0001', 'limits off while pausing is on');
  PERFORM public.set_local_area('LS6', 'next', 'Students');
  PERFORM public.admin_overview();
  PERFORM pg_temp.is(public.admin_local() #>> '{0,state}' = 'next' AND (public.admin_local() #>> '{0,communes}')::int = 5, 'an area being got ready for Local');

  -- The team.
  PERFORM public.invite_admin('Nia@commune.test', 'support');
  PERFORM pg_temp.act('new');
  PERFORM pg_temp.is(public.admin_me() ->> 'invitedAs' = 'support' AND public.admin_me() ->> 'role' IS NULL, 'an invitation shows');
  PERFORM pg_temp.refused('SELECT public.admin_board()', '42501', 'using it before saying yes');
  PERFORM public.join_admin_team();
  PERFORM pg_temp.is(public.admin_me() ->> 'role' = 'support', 'on the team');
  PERFORM pg_temp.refused('SELECT public.join_admin_team()', 'P0001', 'joining twice');
  PERFORM pg_temp.act('owner');
  PERFORM pg_temp.refused('SELECT public.change_admin(''owner'', ''viewer'')', 'P0001', 'the last owner stepping down');
  PERFORM public.change_admin('new', NULL);
  PERFORM pg_temp.act('new');
  PERFORM pg_temp.refused('SELECT public.admin_overview()', '42501', 'somebody taken off the team');

  -- The log.
  PERFORM pg_temp.act('owner');
  v_a := public.admin_people() -> 'log';
  PERFORM pg_temp.is((SELECT count(*) FROM jsonb_array_elements(v_a) l WHERE l ->> 'action' IN ('opened_person', 'allowed_mail', 'turned_on', 'local_next', 'invited', 'joined', 'removed')) >= 9, 'what was done is written down');
  PERFORM pg_temp.is((SELECT jsonb_object_agg(l ->> 'action', l ->> 'subject') @> '{"opened_person": "Priya Host", "invited": "nia@commune.test", "removed": "Nia New", "turned_on": "remind", "local_next": "LS6", "joined": "support"}'
    FROM (SELECT l FROM jsonb_array_elements(v_a) WITH ORDINALITY x(l, n) ORDER BY n) y), 'the log is read with names: ' || v_a::text);
  PERFORM pg_temp.is(NOT EXISTS (SELECT 1 FROM commune_private.admin_log WHERE subject ~* 'priya|nia|maple|@'), 'and holds none');
  PERFORM pg_temp.refused('UPDATE commune_private.admin_log SET detail = ''x''', '42501', 'changing the log');
  PERFORM pg_temp.refused('DELETE FROM commune_private.admin_log', '42501', 'deleting from the log');
  PERFORM pg_temp.refused('TRUNCATE commune_private.admin_log', '42501', 'emptying the log');
END;
$$;

-- No client role reaches a table or a helper directly.
DO $$
DECLARE v_name text;
BEGIN
  FOR v_name IN SELECT c.oid::regclass::text FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'commune_private' AND c.relkind IN ('r', 'v')
    AND (c.relname LIKE 'admin%' OR c.relname IN ('approvers', 'commune_places', 'local_areas', 'towns', 'postcode_areas')) LOOP
    IF has_table_privilege('authenticated', v_name, 'SELECT, INSERT, UPDATE, DELETE') THEN RAISE EXCEPTION '% is open to clients', v_name; END IF;
  END LOOP;
  FOR v_name IN SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname ~ 'admin|local_area' LOOP
    IF has_function_privilege('anonymous', v_name, 'EXECUTE') THEN RAISE EXCEPTION '% is open to anybody', v_name; END IF;
  END LOOP;
END;
$$;
ROLLBACK;
