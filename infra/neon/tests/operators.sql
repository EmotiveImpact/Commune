-- Operators and the homes they pay for (0057): who can do what, what each side
-- can see, and attempts to see more. Runs on the stub database
-- (local_auth_stub.sql and every migration).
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

INSERT INTO neon_auth."user" (id, name, email, "emailVerified") VALUES
  ('approver', 'Jo Approver', 'jo@example.test', true),
  ('alex', 'Alex Reed', 'alex@maple.test', true), ('sam', 'Sam Okoro', 'sam@maple.test', true), ('priya', 'Priya Shah', 'priya@maple.test', true),
  ('rival', 'Rival Agent', 'rival@other.test', true),
  ('maya', 'Maya Reyes', 'maya@example.test', true), ('theo', 'Theo Park', 'theo@example.test', true), ('leo', 'Leo Visitor', 'leo@example.test', true),
  ('mei', 'Mei Newcomer', 'mei@example.test', true), ('unproved', 'Not Yet', 'unproved@example.test', false),
  ('stranger', 'Stranger', 'stranger@example.test', true);
INSERT INTO commune_private.admin_team (user_id, role) VALUES ('approver', 'checks');

DO $$
DECLARE
  v_request uuid := gen_random_uuid();
  v_operator uuid; v_rival uuid; v_invite uuid; v_home uuid; v_commune uuid; v_old uuid; v_a jsonb; v_b jsonb; v_text text; v_message text; v_token text;
  v_name text; v_version integer;
BEGIN
  -- Signing up -----------------------------------------------------------------------
  PERFORM pg_temp.act('alex');
  PERFORM pg_temp.is(public.operator_account() IS NULL, 'an ordinary account has no operator area');
  PERFORM pg_temp.refused($q$SELECT public.start_operator('Maple Housing', 'agent', '123', 'tpo', 'T1234', NULL, gen_random_uuid())$q$, '22023', 'a short company number');
  PERFORM pg_temp.refused($q$SELECT public.start_operator('Maple Housing', 'agent', '01234567', NULL, NULL, NULL, gen_random_uuid())$q$, '22023', 'an agent with no redress scheme');
  PERFORM pg_temp.refused($q$SELECT public.start_operator('maple@example.test', 'company', '01234567', NULL, NULL, NULL, gen_random_uuid())$q$, '22023', 'an address as a name');
  PERFORM pg_temp.refused($q$SELECT public.start_operator('Maple', 'landlord', NULL, NULL, NULL, NULL, gen_random_uuid())$q$, '22023', 'a landlord with no document');
  v_operator := (public.start_operator('Maple Housing', 'agent', '01234567', 'tpo', 'T1234', NULL, v_request) ->> 'id')::uuid;
  PERFORM pg_temp.is((public.start_operator('Maple Housing', 'agent', '01234567', 'tpo', 'T1234', NULL, v_request) ->> 'id')::uuid = v_operator, 'signing up twice is once');
  PERFORM pg_temp.refused(format('SELECT public.add_operator_homes(''[]''::jsonb, %L)', v_request), '22023', 'a request id used for something else');
  PERFORM pg_temp.refused($q$SELECT public.start_operator('Maple 2', 'company', '01234567', NULL, NULL, NULL, gen_random_uuid())$q$, 'P0001', 'a second business on one account');
  PERFORM pg_temp.act('unproved');
  PERFORM pg_temp.refused($q$SELECT public.start_operator('Unproved', 'company', '01234567', NULL, NULL, NULL, gen_random_uuid())$q$, '42501', 'an unconfirmed address');

  -- While being checked: homes yes, invitations no.
  PERFORM pg_temp.act('alex');
  PERFORM public.add_operator_homes('[{"reference":"P-1201","building":"North block"},{"reference":"P-1202","building":"North block"},{"reference":"P-1203"}]', gen_random_uuid());
  PERFORM pg_temp.is(jsonb_array_length(public.operator_account() -> 'homes') = 3 AND pg_temp.home('P-1203') ->> 'building' = 'Other homes', 'homes added');
  PERFORM pg_temp.refused($q$SELECT pg_temp.invite('P-1201', 'maya@example.test')$q$, 'P0001', 'inviting before being checked');
  PERFORM pg_temp.refused($q$SELECT public.add_operator_homes('[{"reference":"p-1201"}]', gen_random_uuid())$q$, 'P0001', 'the same reference twice');
  PERFORM pg_temp.refused($q$SELECT public.add_operator_homes('[{"reference":"14 Mill Road"}]', gen_random_uuid())$q$, '22023', 'a street address');
  PERFORM pg_temp.refused($q$SELECT public.add_operator_homes('[{"reference":"Flat 2 M20 4WX"}]', gen_random_uuid())$q$, '22023', 'a postcode');
  PERFORM pg_temp.refused($q$SELECT public.add_operator_homes('[{"reference":"P-1301"},{"reference":""}]', gen_random_uuid())$q$, '22023', 'one bad line');
  PERFORM pg_temp.is(pg_temp.home('P-1301') IS NULL, 'nothing is added when one line is bad');

  -- Being checked.
  PERFORM pg_temp.refused('SELECT public.operator_checks()', '42501', 'an operator reading the approval page');
  PERFORM pg_temp.refused(format('SELECT public.decide_operator(%L, ''approve'', NULL, 1)', v_operator), '42501', 'an operator approving itself');
  PERFORM pg_temp.act('approver');
  PERFORM pg_temp.is(public.operator_checks() -> 0 ->> 'name' = 'Maple Housing' AND public.operator_checks() -> 0 ->> 'email' = 'alex@maple.test', 'the approval page lists it');
  PERFORM pg_temp.refused(format('SELECT public.decide_operator(%L, ''approve'', NULL, 7)', v_operator), 'P0001', 'a decision on an old version');
  PERFORM pg_temp.refused(format('SELECT public.decide_operator(%L, ''refuse'', '' '', 1)', v_operator), '22023', 'refusing without a reason');
  PERFORM public.decide_operator(v_operator, 'refuse', 'We could not find that membership number.', 1);
  PERFORM pg_temp.act('alex');
  PERFORM pg_temp.is(public.operator_account() -> 'operator' ->> 'note' LIKE 'We could not%', 'they are told why');
  PERFORM public.start_operator('Maple Housing', 'agent', '01234567', 'tpo', 'T12345', NULL, gen_random_uuid());
  PERFORM pg_temp.act('approver');
  PERFORM public.decide_operator(v_operator, 'approve', NULL, 3);
  PERFORM pg_temp.is((SELECT count(*) FROM commune_private.operator_emails WHERE kind = 'decided') = 2 AND (SELECT count(*) FROM commune_private.operator_emails WHERE kind = 'check_waiting' AND user_id = 'approver') = 2, 'the emails are queued');

  -- The team --------------------------------------------------------------------------------
  PERFORM pg_temp.act('alex');
  PERFORM public.invite_operator_staff('sam@maple.test', 'billing', gen_random_uuid());
  PERFORM public.invite_operator_staff('Priya@Maple.test', 'homes', gen_random_uuid());
  PERFORM pg_temp.act('stranger');
  SELECT id INTO v_invite FROM commune_private.operator_staff_invites WHERE email = 'sam@maple.test';
  PERFORM pg_temp.is(public.my_home_invites() -> 'teams' = '[]'::jsonb, 'a team invitation is not shown to anyone else');
  PERFORM pg_temp.refused(format('SELECT public.answer_operator_staff_invite(%L, true)', v_invite), '42501', 'taking someone else''s place on a team');
  PERFORM pg_temp.act('sam');
  PERFORM public.answer_operator_staff_invite((public.my_home_invites() -> 'teams' -> 0 ->> 'id')::uuid, true);
  PERFORM pg_temp.act('priya');
  PERFORM public.answer_operator_staff_invite((public.my_home_invites() -> 'teams' -> 0 ->> 'id')::uuid, true);
  PERFORM pg_temp.act('sam');
  PERFORM pg_temp.refused($q$SELECT pg_temp.invite('P-1201', 'maya@example.test')$q$, '42501', 'billing inviting a resident');
  PERFORM pg_temp.refused($q$SELECT public.invite_operator_staff('x@maple.test', 'owner', gen_random_uuid())$q$, '42501', 'billing inviting an owner');
  PERFORM pg_temp.refused($q$SELECT public.change_operator_staff('sam', 'owner')$q$, '42501', 'making yourself an owner');
  PERFORM pg_temp.refused($q$SELECT public.change_operator_staff('alex', NULL)$q$, '42501', 'billing removing the owner');
  PERFORM pg_temp.act('alex');
  PERFORM pg_temp.refused($q$SELECT public.change_operator_staff('alex', 'homes')$q$, 'P0001', 'leaving a team with no owner');

  -- Another operator is a stranger to all of it.
  PERFORM pg_temp.act('rival');
  v_rival := (public.start_operator('Rival Lets', 'company', '07654321', NULL, NULL, NULL, gen_random_uuid()) ->> 'id')::uuid;
  UPDATE commune_private.operators SET status = 'approved' WHERE id = v_rival;
  SELECT id INTO v_home FROM commune_private.operator_homes WHERE reference = 'P-1201';
  PERFORM pg_temp.refused(format('SELECT public.invite_to_homes(''[{"homeId":"%s","email":"a@example.test"}]'', gen_random_uuid())', v_home), '42501', 'inviting to another operator''s home');
  PERFORM pg_temp.refused(format('SELECT public.change_operator_home(%L, ''stop'')', v_home), '42501', 'changing another operator''s home');
  PERFORM pg_temp.refused(format('SELECT public.remove_operator_home(%L)', v_home), '42501', 'removing another operator''s home');
  PERFORM pg_temp.is(public.operator_account() -> 'homes' = '[]'::jsonb, 'another operator''s homes are not listed');

  -- Invitations -------------------------------------------------------------------------------
  PERFORM pg_temp.act('priya');
  PERFORM pg_temp.refused($q$SELECT pg_temp.invite('P-1201', 'not an email')$q$, '22023', 'a bad address');
  PERFORM pg_temp.invite('P-1201', ' Maya@Example.test ');
  PERFORM pg_temp.invite('P-1202', 'nobody-has-this@example.test');
  -- An address with an account and one without look the same.
  v_a := pg_temp.home('P-1201') #- '{invite,email}' #- '{invite,expiresAt}' #- '{id}' #- '{reference}';
  v_b := pg_temp.home('P-1202') #- '{invite,email}' #- '{invite,expiresAt}' #- '{id}' #- '{reference}';
  PERFORM pg_temp.is(v_a = v_b AND v_a ->> 'state' = 'invited', 'an account is not given away');
  PERFORM pg_temp.act('sam');
  PERFORM pg_temp.is(pg_temp.home('P-1201') #>> '{invite,email}' IS NULL, 'billing does not see who was invited');

  PERFORM pg_temp.act('stranger');
  SELECT id INTO v_invite FROM commune_private.home_tenancies WHERE email = 'maya@example.test';
  PERFORM pg_temp.is(public.my_home_invites() -> 'homes' = '[]'::jsonb, 'someone else''s invitation');
  PERFORM pg_temp.refused(format('SELECT public.answer_home_invite(%L, true, NULL, ''Mine'', NULL, gen_random_uuid())', v_invite), '42501', 'accepting someone else''s invitation');
  PERFORM pg_temp.act('unproved');
  UPDATE commune_private.home_tenancies SET email = 'unproved@example.test' WHERE id = v_invite;
  PERFORM pg_temp.refused(format('SELECT public.answer_home_invite(%L, true, NULL, ''Mine'', NULL, gen_random_uuid())', v_invite), '42501', 'accepting with an unconfirmed address');
  UPDATE commune_private.home_tenancies SET email = 'maya@example.test' WHERE id = v_invite;

  -- Limits and the pause are on from here, so what a home covers is really tested.
  UPDATE commune_private.plan_settings SET enforce_limits = true, pause_from = now() - interval '1 minute';

  -- A resident with a commune of their own already, on no plan, can still start one here.
  PERFORM pg_temp.act('maya');
  v_old := public.create_commune('Old place', 'household', 'GBP');
  PERFORM pg_temp.is(public.commune_plan(v_old) ->> 'paused' = 'not_started', 'their own commune is paused');
  PERFORM pg_temp.is(public.my_home_invites() -> 'homes' -> 0 ->> 'operator' = 'Maple Housing', 'the invitation is shown to its person');
  PERFORM pg_temp.refused(format('SELECT public.answer_home_invite(%L, true, NULL, '' '', NULL, gen_random_uuid())', v_invite), '22023', 'a commune with no name');
  v_commune := (public.answer_home_invite(v_invite, true, NULL, 'Maple Terrace', NULL, v_request) ->> 'communeId')::uuid;
  PERFORM pg_temp.is((public.answer_home_invite(v_invite, true, NULL, 'Maple Terrace', NULL, v_request) ->> 'communeId')::uuid = v_commune, 'saying yes twice is once');
  PERFORM pg_temp.is(public.commune_plan(v_commune) @> '{"covered": true, "paused": null, "peopleLimit": 8, "paidBy": {"name": "Maple Housing"}}', 'the operator pays for it');
  PERFORM pg_temp.is(public.commune_plan(v_old) ->> 'paused' = 'not_started' AND public.commune_plan(v_old) -> 'paidBy' = 'null', 'and for nothing else');
  PERFORM public.create_note(v_commune, 'Private note', 'House', NULL, NULL, 'About the landlord', '[]', gen_random_uuid());
  PERFORM pg_temp.is(public.my_home(v_commune) @> '{"operator": "Maple Housing", "reference": "P-1201", "canChange": true, "elsewhere": []}', 'their home page');
  PERFORM pg_temp.is((SELECT c ->> 'landlord' FROM jsonb_array_elements(public.my_communes()) c WHERE c ->> 'id' = v_commune::text) = 'Maple Housing', 'their list of communes says who pays');

  -- Someone joining is told first whose list they will be on.
  v_token := public.create_commune_invite(v_commune, 'theo@example.test', 'member');
  PERFORM pg_temp.act('theo');
  PERFORM pg_temp.is(public.landlord_of_link(v_token) = 'Maple Housing', 'the joining page names the landlord');
  PERFORM pg_temp.is(public.landlord_of_link(repeat('a', 64)) IS NULL AND public.landlord_of_link('x') IS NULL AND public.landlord_of_link(NULL) IS NULL, 'and nothing for a made up link');
  PERFORM public.accept_commune_invite(v_token);
  PERFORM pg_temp.is(public.landlord_of_link(v_token) IS NULL, 'a used link tells nobody anything');
  PERFORM pg_temp.act('maya');
  v_token := public.create_commune_invite(v_commune, 'leo@example.test', 'member');
  PERFORM pg_temp.act('leo');
  PERFORM public.accept_commune_invite(v_token);
  PERFORM pg_temp.refused(format('SELECT public.set_lives_here(%L, ''theo'', false)', v_commune), '42501', 'a member changing someone else');
  PERFORM pg_temp.refused(format('SELECT public.leave_landlord(%L)', v_commune), '42501', 'a member ending it for everyone');
  PERFORM public.set_lives_here(v_commune, 'leo', false);

  -- What the operator sees ----------------------------------------------------------------------
  PERFORM pg_temp.act('priya');
  PERFORM pg_temp.is(pg_temp.home('P-1201') -> 'people' = '["Maya Reyes", "Theo Park"]', 'who lives there, and not who doesn''t');
  PERFORM pg_temp.is(pg_temp.home('P-1201') ->> 'state' = 'on', 'said yes');
  PERFORM pg_temp.act('sam');
  PERFORM pg_temp.is(pg_temp.home('P-1201') -> 'people' = 'null', 'billing does not need the names');
  FOREACH v_name IN ARRAY ARRAY['alex', 'sam', 'priya'] LOOP
    PERFORM pg_temp.act(v_name);
    v_text := public.operator_account()::text;
    PERFORM pg_temp.is(position(v_commune::text IN v_text) = 0 AND v_text NOT LIKE '%Maple Terrace%' AND v_text NOT LIKE '%Leo Visitor%' AND v_text NOT LIKE '%Private note%'
      AND v_text NOT LIKE '%maya@example.test%' AND v_text NOT LIKE '%"maya"%' AND v_text NOT LIKE '%"theo"%', v_name || ' sees nothing of the commune');
    PERFORM pg_temp.refused(format('SELECT public.commune_snapshot(%L)', v_commune), '42501', v_name || ' opening the commune');
    PERFORM pg_temp.refused(format('SELECT public.my_home(%L)', v_commune), '42501', v_name || ' reading the residents'' page');
    PERFORM pg_temp.refused(format('SELECT public.commune_plan(%L)', v_commune), '42501', v_name || ' reading the commune''s plan');
    PERFORM pg_temp.refused(format('SELECT public.leave_landlord(%L)', v_commune), '42501', v_name || ' ending it as if a resident');
  END LOOP;
  -- What happened came from the home, not from a person.
  PERFORM pg_temp.act('alex');
  PERFORM pg_temp.is((SELECT count(*) FROM jsonb_array_elements(public.operator_account() -> 'log') l WHERE l ->> 'kind' = 'home_yes' AND l ->> 'by' IS NULL AND l ->> 'home' = 'P-1201') = 1, 'the log says which home and not who');

  -- Living there and working for the landlord don't mix, from either end.
  PERFORM pg_temp.act('maya');
  v_token := public.create_commune_invite(v_commune, 'priya@maple.test', 'admin');
  PERFORM pg_temp.act('priya');
  v_message := pg_temp.refused(format('SELECT public.accept_commune_invite(%L)', v_token), '42501', 'one of the landlord''s team joining the commune');
  PERFORM pg_temp.is(v_message LIKE 'You work for Maple Housing%', 'and it says why');
  PERFORM pg_temp.act('alex');
  PERFORM public.invite_operator_staff('theo@example.test', 'repairs', gen_random_uuid());
  PERFORM pg_temp.act('theo');
  PERFORM pg_temp.refused(format('SELECT public.answer_operator_staff_invite(%L, true)', public.my_home_invites() -> 'teams' -> 0 ->> 'id'), 'P0001', 'a resident joining the landlord''s team');
  PERFORM pg_temp.act('priya');
  PERFORM pg_temp.invite('P-1203', 'priya@maple.test');
  PERFORM pg_temp.refused(format('SELECT public.answer_home_invite(%L, true, NULL, ''Mine'', NULL, gen_random_uuid())', public.my_home_invites() -> 'homes' -> 0 ->> 'id'), '42501', 'the landlord''s team leading a home');
  PERFORM public.change_operator_home((pg_temp.home('P-1203') ->> 'id')::uuid, 'cancel_invite');
  PERFORM pg_temp.is(pg_temp.home('P-1203') ->> 'state' = 'new', 'cancelled');

  -- A no and an invitation that ran out look the same.
  PERFORM pg_temp.invite('P-1202', 'mei@example.test');
  PERFORM pg_temp.act('mei');
  PERFORM public.answer_home_invite((public.my_home_invites() -> 'homes' -> 0 ->> 'id')::uuid, false, NULL, NULL, NULL, gen_random_uuid());
  PERFORM pg_temp.act('priya');
  PERFORM pg_temp.invite('P-1203', 'mei@example.test');
  UPDATE commune_private.home_tenancies SET expires_at = now() - interval '1 second' WHERE email = 'mei@example.test' AND status = 'invited';
  PERFORM pg_temp.is(pg_temp.home('P-1202') - 'id' - 'reference' - 'building' = pg_temp.home('P-1203') - 'id' - 'reference' - 'building' AND pg_temp.home('P-1202') ->> 'state' = 'back', 'no reason is given');
  PERFORM pg_temp.act('mei');
  PERFORM pg_temp.is(public.my_home_invites() -> 'homes' = '[]'::jsonb, 'an old invitation is gone');

  -- A commune with more than eight people is too big, and a ninth person can't join one.
  PERFORM pg_temp.act('maya');
  INSERT INTO neon_auth."user" (id, name, email, "emailVerified") SELECT 'x' || n, 'Extra ' || n, 'x' || n || '@example.test', true FROM generate_series(1, 6) n;
  INSERT INTO public.commune_members (commune_id, user_id, role) SELECT v_commune, 'x' || n, 'member' FROM generate_series(1, 5) n;
  PERFORM pg_temp.refused(format('INSERT INTO public.commune_members (commune_id, user_id, role) VALUES (%L, ''x6'', ''member'')', v_commune), 'P0001', 'a ninth person');
  UPDATE public.commune_members SET active = false, left_at = now() WHERE commune_id = v_commune AND user_id LIKE 'x%';

  -- Stopping: to the end of the month, then the commune is the residents' own to pay for.
  PERFORM pg_temp.act('priya');
  v_home := (pg_temp.home('P-1201') ->> 'id')::uuid;
  PERFORM pg_temp.refused(format('SELECT public.remove_operator_home(%L)', v_home), 'P0001', 'removing a home that is paid for');
  PERFORM public.change_operator_home(v_home, 'stop');
  PERFORM pg_temp.is(pg_temp.home('P-1201') ->> 'state' = 'ending' AND (pg_temp.home('P-1201') ->> 'endsOn')::date = commune_private.month_end(commune_private.uk_today()), 'ends with the month');
  PERFORM pg_temp.act('maya');
  PERFORM pg_temp.is(public.commune_plan(v_commune) @> '{"covered": true}' AND public.my_home(v_commune) ->> 'endsOn' IS NOT NULL, 'paid for until then');
  PERFORM pg_temp.is(EXISTS (SELECT 1 FROM public.notifications WHERE recipient_user_id = 'theo' AND notice_kind = 'home_ending'), 'everyone there is told');
  PERFORM pg_temp.is((SELECT count(*) FROM jsonb_array_elements(public.commune_snapshot(v_commune) -> 'notifications') n WHERE n ->> 'kind' = 'home-ending' AND n ->> 'title' = 'Your landlord stops paying') = 1, 'under the bell');
  PERFORM pg_temp.act('priya');
  PERFORM public.change_operator_home(v_home, 'keep');
  PERFORM pg_temp.is(pg_temp.home('P-1201') ->> 'state' = 'on', 'and can be kept after all');

  -- Moving in: the new residents never see the old commune, and the leavers keep it.
  PERFORM pg_temp.refused(format('SELECT public.move_operator_home(%L, %L, NULL, gen_random_uuid())', v_home, commune_private.uk_today()), '22023', 'moving in today');
  PERFORM public.move_operator_home(v_home, commune_private.uk_today() + 20, NULL, gen_random_uuid());
  PERFORM pg_temp.is(pg_temp.home('P-1201') @> '{"state": "moving", "nextSaidYes": false, "people": ["Maya Reyes", "Theo Park"]}', 'changing over');
  PERFORM public.change_operator_home(v_home, 'cancel_move');
  PERFORM pg_temp.is(pg_temp.home('P-1201') ->> 'state' = 'on' AND pg_temp.home('P-1201') ->> 'endsOn' IS NULL, 'called off');
  PERFORM public.move_operator_home(v_home, commune_private.uk_today() + 20, 'mei@example.test', gen_random_uuid());
  PERFORM pg_temp.act('mei');
  v_invite := (public.my_home_invites() -> 'homes' -> 0 ->> 'id')::uuid;
  PERFORM pg_temp.is((public.my_home_invites() -> 'homes' -> 0 ->> 'startsOn')::date = commune_private.uk_today() + 20, 'they are told the day');
  v_a := public.answer_home_invite(v_invite, true, NULL, 'New start', NULL, gen_random_uuid());
  PERFORM pg_temp.is((v_a ->> 'communeId')::uuid <> v_commune AND public.commune_plan((v_a ->> 'communeId')::uuid) @> '{"covered": true}', 'an empty commune of their own');
  PERFORM pg_temp.refused(format('SELECT public.commune_snapshot(%L)', v_commune), '42501', 'the new residents opening the old commune');
  PERFORM pg_temp.act('priya');
  PERFORM pg_temp.is(pg_temp.home('P-1201') @> '{"state": "moving", "nextSaidYes": true, "people": ["Maya Reyes", "Theo Park"]}', 'the people leaving are still there until the day');
  PERFORM pg_temp.refused(format('SELECT public.change_operator_home(%L, ''cancel_move'')', v_home), 'P0001', 'calling it off once they have said yes');
  -- The day after.
  UPDATE commune_private.operator_homes SET moving_on = commune_private.uk_today() - 1 WHERE id = v_home;
  UPDATE commune_private.home_tenancies SET ends_on = commune_private.uk_today() - 1 WHERE commune_id = v_commune;
  UPDATE commune_private.home_tenancies SET starts_on = commune_private.uk_today() - 1 WHERE id = v_invite;
  PERFORM pg_temp.is(pg_temp.home('P-1201') @> '{"state": "on", "people": ["Mei Newcomer"]}', 'then it is theirs');
  PERFORM pg_temp.act('maya');
  PERFORM pg_temp.is(public.commune_plan(v_commune) ->> 'paused' IS NOT NULL AND public.my_home(v_commune) IS NULL, 'the old commune is nobody''s home and needs its own plan');
  PERFORM pg_temp.is(public.commune_snapshot(v_commune) -> 'notes' -> 0 ->> 'title' = 'Private note', 'and is all still there');
  v_message := pg_temp.refused(format('SELECT public.create_note(%L, ''X'', ''House'', NULL, NULL, ''Y'', ''[]'', gen_random_uuid())', v_commune), '42501', 'adding while paused');

  -- A payment that failed: two weeks, then paused for everyone there and nobody else.
  PERFORM pg_temp.act('mei');
  v_commune := (v_a ->> 'communeId')::uuid;
  UPDATE commune_private.operators SET payment_failed_at = now() - interval '13 days' WHERE id = v_operator;
  PERFORM pg_temp.is(public.commune_plan(v_commune) @> '{"covered": true, "paused": null}', 'two weeks'' grace');
  UPDATE commune_private.operators SET payment_failed_at = now() - interval '15 days' WHERE id = v_operator;
  PERFORM pg_temp.is(public.commune_plan(v_commune) @> '{"covered": false, "paused": "sponsor"}', 'then paused');
  v_message := pg_temp.refused(format('SELECT public.create_note(%L, ''X'', ''House'', NULL, NULL, ''Y'', ''[]'', gen_random_uuid())', v_commune), '42501', 'adding while the landlord hasn''t paid');
  PERFORM pg_temp.is(v_message LIKE '%until Maple Housing pays%', 'and it says who');
  UPDATE commune_private.operators SET payment_failed_at = NULL WHERE id = v_operator;

  -- The residents can end it themselves.
  PERFORM public.leave_landlord(v_commune);
  PERFORM pg_temp.is(public.my_home(v_commune) IS NULL, 'the residents ended it');
  PERFORM pg_temp.is(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.my_communes()) c WHERE c ->> 'landlord' IS NOT NULL), 'and nothing else of theirs is left with a landlord');
  PERFORM pg_temp.act('priya');
  PERFORM pg_temp.is(pg_temp.home('P-1201') ->> 'state' = 'new' AND pg_temp.home('P-1201') -> 'people' = 'null', 'and the landlord no longer sees who lives there');

  -- Someone taken off the team is out at once.
  PERFORM pg_temp.act('alex');
  PERFORM public.change_operator_staff('priya', NULL);
  PERFORM pg_temp.act('priya');
  PERFORM pg_temp.is(public.operator_account() IS NULL, 'off the team');
  PERFORM pg_temp.refused($q$SELECT public.add_operator_homes('[{"reference":"P-9"}]', gen_random_uuid())$q$, '42501', 'acting after leaving');

  -- Closing an account.
  PERFORM pg_temp.act('approver');
  SELECT version INTO v_version FROM commune_private.operators WHERE id = v_operator;
  PERFORM public.decide_operator(v_operator, 'close', 'They asked us to.', v_version);
  PERFORM pg_temp.act('alex');
  PERFORM pg_temp.refused($q$SELECT public.add_operator_homes('[{"reference":"P-9"}]', gen_random_uuid())$q$, '42501', 'acting on a closed account');

  -- Every email reads its facts again before it goes, and none names a resident.
  PERFORM pg_temp.is(NOT EXISTS (SELECT 1 FROM commune_private.operator_emails e WHERE commune_private.operator_email_details(e.id)::text ~ 'Maya|Theo|Mei|Terrace'), 'emails name nobody');
  PERFORM pg_temp.is(NOT EXISTS (SELECT 1 FROM commune_private.operator_emails e WHERE e.kind = 'home_invite' AND commune_private.operator_email_details(e.id) IS NOT NULL), 'nothing goes for a closed invitation');
END;
$$;

-- No client role reaches a table here or a helper, and nobody signed out reaches anything.
DO $$
DECLARE v_table text; v_row record;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['approvers', 'home_files', 'operators', 'operator_staff', 'operator_staff_invites', 'operator_homes', 'home_tenancies', 'home_not_residents', 'operator_log',
    'operator_commands', 'operator_emails'] LOOP
    IF has_table_privilege('authenticated', 'commune_private.' || v_table, 'SELECT, INSERT, UPDATE, DELETE') OR has_table_privilege('anonymous', 'commune_private.' || v_table, 'SELECT') THEN
      RAISE EXCEPTION 'Clients can reach commune_private.%', v_table;
    END IF;
  END LOOP;
  FOR v_row IN SELECT p.oid, p.oid::regprocedure::text AS name, n.nspname, p.prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE p.proname ~ '(operator|home_invite|landlord|lives_here|my_home|tenancy|home_people|notify_home|homes$)' AND n.nspname IN ('public', 'commune_private') LOOP
    IF has_function_privilege('anonymous', v_row.oid, 'EXECUTE') THEN RAISE EXCEPTION 'Signed-out callers can run %', v_row.name; END IF;
    IF v_row.nspname = 'commune_private' AND has_function_privilege('authenticated', v_row.oid, 'EXECUTE') THEN RAISE EXCEPTION 'Clients can run %', v_row.name; END IF;
    IF v_row.nspname = 'public' AND NOT (has_function_privilege('authenticated', v_row.oid, 'EXECUTE') AND v_row.prosecdef) THEN RAISE EXCEPTION 'Clients can''t run %', v_row.name; END IF;
  END LOOP;
END;
$$;
ROLLBACK;
