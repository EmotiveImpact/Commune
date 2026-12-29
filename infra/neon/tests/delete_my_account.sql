-- Deleting an account (0056, 0061 for landlords and 0062 for Commune's own team). Run only in an empty disposable local DB built
-- from infra/neon/tests/local_auth_stub.sql and every migration. The sign-in
-- tables are given Managed Auth's shape first. Everything is rolled back.
--
-- The last two checks look at every table there is, so a new table that keeps
-- something about a person fails here until delete_my_account deals with it
-- or its column is added to the list of what is kept.
BEGIN;

ALTER TABLE neon_auth."user" ALTER COLUMN id TYPE uuid USING id::uuid;
CREATE TABLE neon_auth.session (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "userId" uuid NOT NULL REFERENCES neon_auth."user"(id) ON DELETE CASCADE);
CREATE TABLE neon_auth.account (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "userId" uuid NOT NULL REFERENCES neon_auth."user"(id) ON DELETE CASCADE, password text);
CREATE TABLE neon_auth.verification (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), identifier text NOT NULL, value text NOT NULL);

CREATE FUNCTION pg_temp.act_as(p_user text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;
CREATE FUNCTION pg_temp.check_that(p_true boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p_true IS NOT TRUE THEN RAISE EXCEPTION 'Failed: %', p_what; END IF; END; $$;

-- Maya deletes. Theo and Ama stay. Mo Lee-Maya is there to share words with her.
CREATE TEMP TABLE people AS SELECT
  '11111111-1111-4111-8111-111111111111'::text AS maya, '22222222-2222-4222-8222-222222222222'::text AS theo,
  '33333333-3333-4333-8333-333333333333'::text AS ama, '44444444-4444-4444-8444-444444444444'::text AS twin;
CREATE TEMP TABLE made (what text PRIMARY KEY, id uuid);

DO $$
DECLARE
  p people%ROWTYPE; v_home uuid; v_alone uuid; v_twins uuid; v_past uuid; v_id uuid; v_share uuid; v_code jsonb; r jsonb;
  v_day date := current_date;
BEGIN
  SELECT * INTO p FROM people;
  INSERT INTO neon_auth."user" (id, name, email, "emailVerified") VALUES
    (p.maya::uuid, 'Maya (Lee)', 'maya@delete.test', true), (p.theo::uuid, 'Theo Marsh', 'theo@delete.test', true),
    (p.ama::uuid, 'Ama Boa', 'ama@delete.test', true), (p.twin::uuid, 'Maya (Lee)', 'other-maya@delete.test', true);
  INSERT INTO neon_auth.session ("userId") VALUES (p.maya::uuid), (p.maya::uuid), (p.theo::uuid);
  INSERT INTO neon_auth.account ("userId", password) VALUES (p.maya::uuid, 'hash'), (p.theo::uuid, 'hash');
  INSERT INTO neon_auth.verification (identifier, value) VALUES ('sign-in-otp-maya@delete.test', '123456:0'),
    ('Maya@delete.test', 'x'), ('token', '{"email":"maya@delete.test"}'),
    ('sign-in-otp-other-maya@delete.test', '654321:0'), ('sign-in-otp-theo@delete.test', '111111:0');

  -- A home where Maya is the only admin and Theo has been longest.
  PERFORM pg_temp.act_as(p.maya);
  v_home := public.create_commune('Shared home', 'household', 'GBP');
  INSERT INTO made VALUES ('home', v_home);
  INSERT INTO public.commune_members (commune_id, user_id, role, joined_at) VALUES
    (v_home, p.ama, 'member', now() + interval '2 days'), (v_home, p.theo, 'member', now() + interval '1 day');

  -- Money both ways, each part paid, with a payment waiting on each side.
  r := public.create_expense_command(v_home, 'Broadband', 3000, jsonb_build_array(
    jsonb_build_object('user_id', p.maya, 'amount_minor', 1000), jsonb_build_object('user_id', p.theo, 'amount_minor', 1000),
    jsonb_build_object('user_id', p.ama, 'amount_minor', 1000)), v_day, p.maya, 'Utilities', gen_random_uuid());
  INSERT INTO made VALUES ('paid by maya', (r ->> 'id')::uuid);
  SELECT s.id INTO v_share FROM public.expense_shares s WHERE s.expense_id = (r ->> 'id')::uuid AND s.user_id = p.theo;
  PERFORM public.record_share_receipt(v_share, 400, v_day, NULL, gen_random_uuid());
  PERFORM public.send_reminder('nudge', v_share);
  PERFORM pg_temp.act_as(p.ama);
  SELECT s.id INTO v_share FROM public.expense_shares s WHERE s.expense_id = (r ->> 'id')::uuid AND s.user_id = p.ama;
  r := public.report_share_payment(v_share, 1000, v_day, NULL, gen_random_uuid());
  INSERT INTO made VALUES ('report to maya', (SELECT id FROM public.expense_share_payment_reports WHERE share_id = v_share));
  PERFORM pg_temp.act_as(p.theo);
  r := public.create_expense_command(v_home, 'Council tax', 2000, jsonb_build_array(
    jsonb_build_object('user_id', p.maya, 'amount_minor', 1000), jsonb_build_object('user_id', p.theo, 'amount_minor', 1000)),
    v_day, p.theo, 'Bills', gen_random_uuid());
  INSERT INTO made VALUES ('paid by theo', (r ->> 'id')::uuid);
  SELECT s.id INTO v_share FROM public.expense_shares s WHERE s.expense_id = (r ->> 'id')::uuid AND s.user_id = p.maya;
  PERFORM public.send_reminder('nudge', v_share);
  PERFORM pg_temp.act_as(p.maya);
  PERFORM public.report_share_payment(v_share, 700, v_day, NULL, gen_random_uuid());
  INSERT INTO made VALUES ('report by maya', (SELECT id FROM public.expense_share_payment_reports WHERE share_id = v_share));

  -- Repeating bills: hers, one she shares, and one she has no part in.
  INSERT INTO made VALUES ('repeats by maya', public.save_recurring_bill(v_home, 'Rent', 2000, p.maya, jsonb_build_array(
      jsonb_build_object('user_id', p.maya, 'amount_minor', 1000), jsonb_build_object('user_id', p.theo, 'amount_minor', 1000)), 'monthly', v_day + 5, NULL, NULL, gen_random_uuid())),
    ('repeats with maya', public.save_recurring_bill(v_home, 'Water', 2000, p.theo, jsonb_build_array(
      jsonb_build_object('user_id', p.maya, 'amount_minor', 1000), jsonb_build_object('user_id', p.theo, 'amount_minor', 1000)), 'monthly', v_day + 5, NULL, NULL, gen_random_uuid())),
    ('repeats without maya', public.save_recurring_bill(v_home, 'Gas', 2000, p.theo, jsonb_build_array(
      jsonb_build_object('user_id', p.ama, 'amount_minor', 1000), jsonb_build_object('user_id', p.theo, 'amount_minor', 1000)), 'monthly', v_day + 5, NULL, NULL, gen_random_uuid()));

  -- Funds: one promise kept in part, one not at all.
  v_id := public.create_fund(v_home, 'Sofa', 50000);
  INSERT INTO made VALUES ('part paid pledge', (public.pledge_fund_command(v_id, 5000, v_day + 9, gen_random_uuid()) ->> 'id')::uuid);
  PERFORM public.record_fund_contribution((SELECT id FROM made WHERE what = 'part paid pledge'), 2000);
  INSERT INTO made VALUES ('empty pledge', public.pledge_fund(public.create_fund(v_home, 'Lamp', 900), 700, v_day + 9));

  -- Chores: one in turns, one she did, one she did for Theo, one Theo marked
  -- done for her, and one she covers, given with words that hold her name.
  r := public.create_operation(v_home, 'task', 'chore', 'Bins', v_day, NULL, true, p.maya, jsonb_build_array(p.maya, p.theo, p.ama), 'weekly', '', gen_random_uuid());
  INSERT INTO made VALUES ('bins', (r ->> 'id')::uuid);
  r := public.create_operation(v_home, 'task', 'chore', 'Hoover', v_day, NULL, true, p.maya, NULL, 'none', '', gen_random_uuid());
  INSERT INTO made VALUES ('hoover', (r ->> 'id')::uuid);
  PERFORM public.record_operation_occurrence((r ->> 'id')::uuid, 'completed', v_day, v_day, gen_random_uuid());
  r := public.create_operation(v_home, 'task', 'chore', 'Dishes', v_day, NULL, true, p.theo, NULL, 'none', '', gen_random_uuid());
  INSERT INTO made VALUES ('dishes', (r ->> 'id')::uuid);
  PERFORM public.record_operation_occurrence((r ->> 'id')::uuid, 'completed', v_day, v_day, gen_random_uuid(), NULL, 'me');
  r := public.create_operation(v_home, 'task', 'chore', 'Windows', v_day, NULL, true, p.maya, NULL, 'none', '', gen_random_uuid());
  INSERT INTO made VALUES ('windows', (r ->> 'id')::uuid);
  PERFORM pg_temp.act_as(p.theo);
  PERFORM public.record_operation_occurrence((r ->> 'id')::uuid, 'completed', v_day, v_day, gen_random_uuid(), NULL, 'assignee');
  r := public.create_operation(v_home, 'task', 'chore', 'Garden', v_day, NULL, true, p.theo, jsonb_build_array(p.theo, p.ama), 'weekly', '', gen_random_uuid());
  INSERT INTO made VALUES ('garden', (r ->> 'id')::uuid);
  PERFORM public.hand_over_operation((r ->> 'id')::uuid, p.maya, v_day, p.theo, v_day, 'ask Maya (Lee) why', gen_random_uuid());

  -- What she added for everyone.
  PERFORM pg_temp.act_as(p.maya);
  PERFORM public.create_note(v_home, 'Wifi', '', '', '', 'The code is on the router', '[]'::jsonb, gen_random_uuid());
  PERFORM public.post_announcement(v_home, 'Boiler visit', 'Thursday at 10', true, gen_random_uuid());
  INSERT INTO public.commune_announcements (commune_id, author_id, title, body, needs_acknowledgement, request_id)
    VALUES (v_home, p.theo, 'Keys', 'New lock', true, gen_random_uuid()) RETURNING id INTO v_id;
  PERFORM public.acknowledge_announcement(v_id);

  -- Only about her.
  PERFORM public.set_pay_link('bank', NULL, 'Maya (Lee)', '112233', '12345678');
  PERFORM public.set_email_reminders(false);
  PERFORM public.report_client_event('error', 'r1', '/home', 'safari', 'boom');
  INSERT INTO commune_private.confirmed_phones (user_id, phone, confirmed_by) VALUES (p.maya, '+447700900123', 'text');
  PERFORM commune_private.record_store_event(jsonb_build_object('id', 'evt-1', 'type', 'INITIAL_PURCHASE', 'app_user_id', p.maya,
    'environment', 'SANDBOX', 'period_type', 'TRIAL', 'product_id', 'commune_standard_monthly', 'store', 'APP_STORE',
    'subscriber_attributes', jsonb_build_object('$email', jsonb_build_object('value', 'maya@delete.test'))));
  PERFORM public.create_commune_invite(v_home, 'friend@delete.test', 'member');
  INSERT INTO public.invitation_email_deliveries (invite_id, commune_id, sender_id, recipient_email, status, payload)
    SELECT i.id, i.commune_id, p.maya, i.email, 'sent', '{"from":"Maya (Lee)"}'::jsonb FROM public.commune_invites i WHERE i.email = 'friend@delete.test';

  -- A commune with nobody else in it now, though Theo once was.
  v_alone := public.create_commune('Only Maya', 'trip', 'GBP');
  INSERT INTO made VALUES ('alone', v_alone);
  INSERT INTO public.commune_members (commune_id, user_id, role) VALUES (v_alone, p.theo, 'member');
  r := public.create_expense_command(v_alone, 'Tent', 2000, jsonb_build_array(jsonb_build_object('user_id', p.maya, 'amount_minor', 1000),
    jsonb_build_object('user_id', p.theo, 'amount_minor', 1000)), v_day, p.maya, 'Other', gen_random_uuid());
  SELECT s.id INTO v_share FROM public.expense_shares s WHERE s.expense_id = (r ->> 'id')::uuid AND s.user_id = p.theo;
  PERFORM pg_temp.act_as(p.theo);
  PERFORM public.report_share_payment(v_share, 1000, v_day, NULL, gen_random_uuid());
  PERFORM pg_temp.act_as(p.maya);
  PERFORM public.resolve_share_payment_report((SELECT id FROM public.expense_share_payment_reports WHERE share_id = v_share), 'confirm', NULL, gen_random_uuid());
  PERFORM public.manage_commune_member(v_alone, p.theo, 'remove');
  v_id := public.save_recurring_bill(v_alone, 'Storage', 1000, p.maya, jsonb_build_array(jsonb_build_object('user_id', p.maya, 'amount_minor', 1000)), 'monthly', v_day, NULL, NULL, gen_random_uuid());
  PERFORM public.record_recurring_period(v_id, v_day);
  PERFORM public.save_split_template(v_alone, 'Usual', 'Equal', jsonb_build_array(jsonb_build_object('user_id', p.maya, 'value', '')));
  v_id := public.create_fund(v_alone, 'Trip', 1000);
  PERFORM public.record_fund_contribution(public.pledge_fund(v_id, 1000, v_day), 1000);
  PERFORM public.create_note(v_alone, 'Route', '', '', '', '', '[]'::jsonb, gen_random_uuid());
  PERFORM public.create_operation(v_alone, 'task', 'chore', 'Pack', v_day, NULL, true, p.maya, NULL, 'none', '', gen_random_uuid());
  PERFORM public.create_commune_invite(v_alone, 'late@delete.test', 'member');
  PERFORM public.create_join_code(v_alone, 'sticker', gen_random_uuid());

  -- One where somebody else has exactly her name, run by that person.
  PERFORM pg_temp.act_as(p.twin);
  v_twins := public.create_commune('Two Mayas', 'household', 'GBP');
  INSERT INTO made VALUES ('twins', v_twins);
  INSERT INTO public.commune_members (commune_id, user_id, role) VALUES (v_twins, p.maya, 'member');
  r := public.create_operation(v_twins, 'task', 'chore', 'Post', v_day, NULL, true, p.twin, NULL, 'none', '', gen_random_uuid());
  INSERT INTO made VALUES ('post', (r ->> 'id')::uuid);
  PERFORM public.record_operation_occurrence((r ->> 'id')::uuid, 'completed', v_day, v_day, gen_random_uuid());

  -- One she left before, and an invitation and a request she has waiting.
  PERFORM pg_temp.act_as(p.theo);
  v_past := public.create_commune('Old flat', 'household', 'GBP');
  INSERT INTO made VALUES ('past', v_past);
  INSERT INTO public.commune_members (commune_id, user_id, role) VALUES (v_past, p.maya, 'member');
  r := public.create_operation(v_past, 'task', 'chore', 'Lights', v_day, NULL, true, p.maya, NULL, 'none', '', gen_random_uuid());
  INSERT INTO made VALUES ('lights', (r ->> 'id')::uuid);
  PERFORM pg_temp.act_as(p.maya);
  PERFORM public.manage_commune_member(v_past, p.maya, 'leave');
  PERFORM pg_temp.act_as(p.theo);
  PERFORM public.create_commune_invite(v_past, 'maya@delete.test', 'member');
  v_id := public.create_commune('Next flat', 'household', 'GBP');
  v_code := public.create_join_code(v_id, 'sticker', gen_random_uuid());
  PERFORM pg_temp.act_as(p.maya);
  PERFORM public.request_to_join(v_code ->> 'token', gen_random_uuid());
  INSERT INTO public.commune_join_code_tries (user_id) VALUES (p.maya);
END;
$$;

-- Landlords. Her namesake's firm, Elm, pays for the shared home and for the
-- commune she is alone in. She runs Maple with Ama and Bea. Cal runs Oak alone
-- and Dee runs Ash, which has a bill.
DO $$
DECLARE p people%ROWTYPE; v_elm uuid; v_maple uuid; v_oak uuid; v_ash uuid; v_home uuid; v_stay uuid; v_other uuid; v_file uuid; v_id uuid;
  v_bea text := '55555555-5555-4555-8555-555555555555'; v_cal text := '66666666-6666-4666-8666-666666666666'; v_dee text := '77777777-7777-4777-8777-777777777777';
BEGIN
  SELECT * INTO p FROM people;
  INSERT INTO neon_auth."user" (id, name, email, "emailVerified") VALUES (v_bea::uuid, 'Bea Hill', 'bea@delete.test', true),
    (v_cal::uuid, 'Cal Reed', 'cal@delete.test', true), (v_dee::uuid, 'Dee Shaw', 'dee@delete.test', true);
  INSERT INTO commune_private.operators (name, kind, status, created_by) VALUES ('Elm Lettings', 'agent', 'approved', p.twin) RETURNING id INTO v_elm;
  INSERT INTO commune_private.operator_staff (operator_id, user_id, role) VALUES (v_elm, p.twin, 'owner');
  INSERT INTO commune_private.home_files (kind, content_type, size_bytes, uploaded_by, stored_at, used_at) VALUES ('document', 'application/pdf', 9, p.maya, now(), now()) RETURNING id INTO v_file;
  INSERT INTO made VALUES ('her passport', v_file);
  INSERT INTO commune_private.operators (name, kind, status, created_by, document_id) VALUES ('Maple Housing', 'landlord', 'approved', p.maya, v_file) RETURNING id INTO v_maple;
  INSERT INTO commune_private.operator_staff (operator_id, user_id, role, joined_at) VALUES (v_maple, p.maya, 'owner', now()),
    (v_maple, p.ama, 'repairs', now() + interval '2 days'), (v_maple, v_bea, 'homes', now() + interval '1 day');
  INSERT INTO made VALUES ('elm', v_elm), ('maple', v_maple);

  -- The two homes Elm pays for, and what she did in one of them.
  INSERT INTO commune_private.operator_homes (operator_id, reference, building) VALUES (v_elm, 'E-1', 'Elm') RETURNING id INTO v_home;
  INSERT INTO commune_private.home_tenancies (home_id, status, email, invited_by, answered_at, answered_by, commune_id)
    SELECT v_home, 'yes', 'old-maya@delete.test', p.twin, now(), p.maya, id FROM made WHERE what = 'home' RETURNING id INTO v_stay;
  INSERT INTO made VALUES ('stay', v_stay);
  INSERT INTO commune_private.home_not_residents (tenancy_id, user_id, marked_by) VALUES (v_stay, p.maya, p.maya), (v_stay, p.theo, p.maya);
  INSERT INTO commune_private.home_files (kind, content_type, size_bytes, uploaded_by, stored_at, used_at) VALUES ('repair', 'image/jpeg', 9, p.maya, now(), now()) RETURNING id INTO v_file;
  INSERT INTO made VALUES ('repair photo', v_file);
  INSERT INTO commune_private.home_repairs (home_id, tenancy_id, title, file_id, sent_by) VALUES (v_home, v_stay, 'Cold radiator', v_file, p.maya);
  INSERT INTO commune_private.operator_homes (operator_id, reference, building) VALUES (v_elm, 'E-2', 'Elm') RETURNING id INTO v_home;
  INSERT INTO commune_private.home_tenancies (home_id, status, email, invited_by, answered_at, answered_by, commune_id)
    SELECT v_home, 'yes', 'maya@delete.test', p.twin, now(), p.maya, id FROM made WHERE what = 'alone' RETURNING id INTO v_stay;
  INSERT INTO made VALUES ('stay alone', v_stay);
  -- One she has not answered, and Elm's invitation to its team.
  INSERT INTO commune_private.operator_homes (operator_id, reference, building) VALUES (v_elm, 'E-3', 'Elm') RETURNING id INTO v_home;
  INSERT INTO commune_private.home_tenancies (home_id, email, invited_by) VALUES (v_home, 'maya@delete.test', p.twin) RETURNING id INTO v_stay;
  INSERT INTO made VALUES ('unanswered', v_stay);
  INSERT INTO commune_private.operator_staff_invites (operator_id, email, role, invited_by) VALUES (v_elm, 'maya@delete.test', 'homes', p.twin);
  INSERT INTO commune_private.operator_emails (kind, operator_id, subject_id, email, queued_by) VALUES ('home_invite', v_elm, v_stay, 'maya@delete.test', p.twin);
  PERFORM commune_private.operator_note(v_elm, p.twin, 'staff_invited', NULL, 'maya@delete.test');

  -- What she did for Maple.
  INSERT INTO commune_private.operator_homes (operator_id, reference, building) VALUES (v_maple, 'M-1', 'Maple') RETURNING id INTO v_home;
  INSERT INTO commune_private.home_tenancies (home_id, email, invited_by) VALUES (v_home, 'someone@delete.test', p.maya) RETURNING id INTO v_other;
  INSERT INTO made VALUES ('sent by maya', v_other);
  INSERT INTO commune_private.operator_emails (kind, operator_id, subject_id, email, queued_by) VALUES ('home_invite', v_maple, v_other, 'someone@delete.test', p.maya);
  INSERT INTO commune_private.operator_emails (kind, operator_id, user_id, queued_by) VALUES ('decided', v_maple, p.maya, p.twin);
  INSERT INTO commune_private.operator_staff_invites (operator_id, email, role, invited_by) VALUES (v_maple, 'new@delete.test', 'homes', p.maya);
  INSERT INTO commune_private.home_files (kind, content_type, size_bytes, uploaded_by, stored_at) VALUES ('certificate', 'application/pdf', 9, p.maya, now()) RETURNING id INTO v_id;
  INSERT INTO made VALUES ('never used', v_id);
  INSERT INTO commune_private.home_files (kind, content_type, size_bytes, uploaded_by, stored_at, used_at) VALUES ('certificate', 'application/pdf', 9, p.maya, now(), now()) RETURNING id INTO v_id;
  INSERT INTO commune_private.home_certificates (home_id, kind, checked_on, due_on, file_id, added_by) VALUES (v_home, 'gas', current_date, current_date + 365, v_id, p.maya);
  INSERT INTO commune_private.home_notices (operator_id, title, body, sent_by) VALUES (v_maple, 'Lift', 'Being serviced on Monday', p.maya);
  INSERT INTO commune_private.operator_commands (actor, request_id, command, result) VALUES (p.maya, gen_random_uuid(), 'staff', '{}');
  PERFORM commune_private.operator_note(v_maple, p.maya, 'staff_joined');
  PERFORM commune_private.operator_note(v_maple, v_bea, 'staff_changed', NULL, 'Maya (Lee)');
  INSERT INTO commune_private.phones (token, user_id, platform, kinds) VALUES ('ExponentPushToken[mayamayamaya]', p.maya, 'ios', '{home}'), ('ExponentPushToken[theotheotheo]', p.theo, 'ios', '{home}');
  INSERT INTO commune_private.phone_alerts (token, title, body, opens, queued_by) VALUES ('ExponentPushToken[mayamayamaya]', 'a', 'b', '/', p.theo), ('ExponentPushToken[theotheotheo]', 'a', 'b', '/', p.maya);
  INSERT INTO commune_private.plan_notices (user_id, kind, due_at) VALUES (p.maya, 'trial_ending', now());

  -- Commune's own team: she owns the admin with Theo, and is in its log both ways.
  INSERT INTO commune_private.admin_team (user_id, role) VALUES (p.maya, 'owner'), (p.theo, 'owner');
  INSERT INTO commune_private.admin_invites (email, role, status, invited_by) VALUES ('maya@delete.test', 'owner', 'accepted', p.theo) RETURNING id INTO v_id;
  PERFORM commune_private.admin_note(p.theo, 'invited', 'invite:' || v_id, 'owner');
  PERFORM pg_temp.act_as(p.theo);
  PERFORM public.admin_person(p.maya);
  PERFORM public.admin_person(v_cal);
  INSERT INTO commune_private.admin_work (kind, subject, title, detail, state, holder) VALUES ('person', p.maya, '30 invitations in a day', 'Maya (Lee). 0 accepted.', 'doing', p.theo) RETURNING id INTO v_id;
  PERFORM public.note_admin_work(v_id, 'Rang maya@delete.test');
  PERFORM public.change_admin(p.maya, 'owner');
  PERFORM pg_temp.act_as(p.maya);
  PERFORM public.invite_admin('helper@delete.test', 'support');
  PERFORM public.set_local_area('LS6', 'next', '');
  v_id := public.add_admin_work('Ring the bank', '', NULL, p.maya, gen_random_uuid());
  PERFORM public.note_admin_work(v_id, 'They open at nine');
  INSERT INTO made VALUES ('bank', v_id);
  v_id := public.add_admin_work('Order cards', '', NULL, p.maya, gen_random_uuid());
  PERFORM public.move_admin_work(v_id, 'done', p.maya, 1);

  -- Oak pays for a home where Theo is, and has never had a bill. Ash has.
  INSERT INTO commune_private.home_files (kind, content_type, size_bytes, uploaded_by, stored_at, used_at) VALUES ('document', 'application/pdf', 9, v_cal, now(), now()) RETURNING id INTO v_file;
  INSERT INTO commune_private.operators (name, kind, status, created_by, document_id, company_number, redress_scheme, redress_number)
    VALUES ('Cal Reed Homes', 'landlord', 'approved', v_cal, v_file, '01234567', 'tpo', 'R123') RETURNING id INTO v_oak;
  INSERT INTO commune_private.operator_staff (operator_id, user_id, role) VALUES (v_oak, v_cal, 'owner');
  INSERT INTO commune_private.operator_homes (operator_id, reference, building) VALUES (v_oak, 'O-1', 'Oak') RETURNING id INTO v_home;
  INSERT INTO commune_private.home_tenancies (home_id, status, email, invited_by, answered_at, answered_by, commune_id)
    SELECT v_home, 'yes', 'theo@delete.test', v_cal, now(), p.theo, id FROM made WHERE what = 'past';
  INSERT INTO commune_private.operator_homes (operator_id, reference, building) VALUES (v_oak, 'O-2', 'Oak') RETURNING id INTO v_home;
  INSERT INTO commune_private.home_tenancies (home_id, email, invited_by) VALUES (v_home, 'someone@delete.test', v_cal);
  INSERT INTO commune_private.operator_payers (operator_id, customer_id, card_brand, card_last4) VALUES (v_oak, 'cus_oak1', 'Visa', '4242');
  PERFORM commune_private.operator_note(v_oak, v_cal, 'payment_card', NULL, 'Visa ending 4242');
  INSERT INTO commune_private.operators (name, kind, status, created_by, company_number) VALUES ('Dee Shaw Lettings', 'company', 'approved', v_dee, '07654321') RETURNING id INTO v_ash;
  INSERT INTO commune_private.operator_staff (operator_id, user_id, role) VALUES (v_ash, v_dee, 'owner');
  INSERT INTO commune_private.operator_bills (operator_id, month, homes, lines, total_minor) VALUES (v_ash, date_trunc('month', current_date)::date, 1, '[]', 100);
  INSERT INTO commune_private.operator_payers (operator_id, customer_id) VALUES (v_ash, 'cus_ash1');
  INSERT INTO commune_private.admin_work (kind, subject, title) VALUES ('payment', v_oak::text, 'Cal Reed Homes''s payment failed');
  PERFORM commune_private.admin_note(p.theo, 'approved', 'landlord:' || v_oak, NULL);
  INSERT INTO made VALUES ('oak', v_oak), ('ash', v_ash), ('cal passport', v_file);
END;
$$;

-- What everyone's money looked like before. None of it may change.
CREATE FUNCTION pg_temp.money() RETURNS TABLE (what text, record jsonb) LANGUAGE sql AS $$
  WITH bills AS (SELECT e.* FROM public.expenses e WHERE e.commune_id = (SELECT id FROM made WHERE made.what = 'home')),
    shares AS (SELECT s.* FROM public.expense_shares s JOIN bills b ON b.id = s.expense_id)
  SELECT 'expense', to_jsonb(b) FROM bills b
  UNION ALL SELECT 'share', to_jsonb(s) FROM shares s
  UNION ALL SELECT 'receipt', to_jsonb(r) FROM public.expense_share_receipts r JOIN shares s ON s.id = r.share_id
  UNION ALL SELECT 'contribution', to_jsonb(c) FROM public.fund_contributions c JOIN public.fund_commitments k ON k.id = c.commitment_id
    JOIN public.funds f ON f.id = k.fund_id WHERE f.commune_id = (SELECT id FROM made WHERE made.what = 'home');
$$;
CREATE TEMP TABLE money_before AS SELECT * FROM pg_temp.money();

-- Nobody signed in deletes nothing.
DO $$
BEGIN
  PERFORM set_config('request.jwt.claims', '', true);
  BEGIN
    PERFORM public.delete_my_account();
    RAISE EXCEPTION 'Failed: an unknown caller could delete an account';
  EXCEPTION WHEN invalid_authorization_specification THEN NULL;
  END;
  PERFORM pg_temp.check_that(NOT has_function_privilege('anonymous', 'public.delete_my_account()', 'EXECUTE'), 'anonymous may not call it');
  PERFORM pg_temp.check_that(has_function_privilege('authenticated', 'public.delete_my_account()', 'EXECUTE'), 'a signed-in person may call it');
END;
$$;

DO $$
DECLARE p people%ROWTYPE; r jsonb; v_home uuid; v_text text; v_id uuid; v_share uuid; v_day date := current_date;
BEGIN
  SELECT * INTO p FROM people;
  SELECT id INTO v_home FROM made WHERE what = 'home';
  PERFORM pg_temp.act_as(p.maya);
  r := public.delete_my_account();
  PERFORM pg_temp.check_that(r = '{"alreadyDeleted": false, "communesDeleted": 1, "communesLeft": 2}'::jsonb, 'it says what it did: ' || r::text);
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;

  -- The sign-in, and only hers.
  PERFORM pg_temp.check_that((SELECT array_agg(u.name ORDER BY u.name) FROM neon_auth."user" u) = ARRAY['Ama Boa', 'Bea Hill', 'Cal Reed', 'Dee Shaw', 'Maya (Lee)', 'Theo Marsh'], 'only her sign-in went');
  PERFORM pg_temp.check_that((SELECT count(*) FROM neon_auth.session) = 1 AND (SELECT count(*) FROM neon_auth.account) = 1, 'her sessions and password went');
  PERFORM pg_temp.check_that((SELECT array_agg(v.identifier ORDER BY v.identifier) FROM neon_auth.verification v)
    = ARRAY['sign-in-otp-other-maya@delete.test', 'sign-in-otp-theo@delete.test'], 'only her waiting codes went');

  -- The commune only she was in.
  PERFORM pg_temp.check_that(NOT EXISTS (SELECT 1 FROM public.communes WHERE id = (SELECT id FROM made WHERE what = 'alone')), 'her own commune went');

  -- The shared home has a new admin, and she is no longer in it.
  PERFORM pg_temp.check_that((SELECT array_agg(m.user_id) FROM public.commune_members m WHERE m.commune_id = v_home AND m.active AND m.role = 'admin')
    = ARRAY[p.theo], 'the member who has been there longest became the admin');
  PERFORM pg_temp.check_that((SELECT NOT m.active AND m.left_at IS NOT NULL FROM public.commune_members m WHERE m.commune_id = v_home AND m.user_id = p.maya), 'she left');

  -- Money is as it was.
  PERFORM pg_temp.check_that((SELECT count(*) FROM money_before) = 9, 'there was money to look at: ' || (SELECT count(*) FROM money_before));
  PERFORM pg_temp.check_that(NOT EXISTS (SELECT * FROM money_before EXCEPT ALL SELECT * FROM pg_temp.money())
    AND NOT EXISTS (SELECT * FROM pg_temp.money() EXCEPT ALL SELECT * FROM money_before), 'bills, shares, repayments and contributions did not change');
  PERFORM pg_temp.check_that((SELECT status FROM public.expense_share_payment_reports WHERE id = (SELECT id FROM made WHERE what = 'report to maya')) = 'closed',
    'a payment waiting for her to confirm is closed');
  PERFORM pg_temp.check_that((SELECT status FROM public.expense_share_payment_reports WHERE id = (SELECT id FROM made WHERE what = 'report by maya')) = 'pending',
    'a payment she sent still waits for Theo');
  PERFORM pg_temp.check_that((SELECT array_agg(b.title ORDER BY b.title) FROM public.recurring_bills b WHERE b.commune_id = v_home AND b.paused) = ARRAY['Rent', 'Water'],
    'only the repeating bills with her in are paused');
  PERFORM pg_temp.check_that((SELECT amount_minor = 2000 AND cancelled_at IS NULL FROM public.fund_commitments WHERE id = (SELECT id FROM made WHERE what = 'part paid pledge')),
    'a part-paid pledge comes down to what was put in');
  PERFORM pg_temp.check_that((SELECT cancelled_at IS NOT NULL FROM public.fund_commitments WHERE id = (SELECT id FROM made WHERE what = 'empty pledge')),
    'a pledge with nothing in it is cancelled');
  PERFORM pg_temp.check_that((SELECT count(*) FROM public.reminder_email_outbox q JOIN public.reminders m ON m.id = q.reminder_id
    WHERE m.sender_user_id = p.maya AND q.status = 'suppressed') = 1, 'an email from her that had not gone does not go');
  PERFORM pg_temp.check_that((SELECT revoked_at IS NOT NULL FROM public.commune_invites WHERE email = 'friend@delete.test'), 'her open invitation is revoked');

  -- Chores moved on, without her name.
  PERFORM pg_temp.check_that((SELECT assignee_id = p.theo AND rotation = '["Theo Marsh", "Ama Boa"]'::jsonb FROM public.commune_operations WHERE id = (SELECT id FROM made WHERE what = 'bins')),
    'the next in turn has the bins');
  PERFORM pg_temp.check_that((SELECT assignee_id = p.theo AND turn_owner_id IS NULL FROM public.commune_operations WHERE id = (SELECT id FROM made WHERE what = 'garden')),
    'a chore she was covering goes back');
  PERFORM pg_temp.check_that((SELECT last_done ->> 'by' = 'Former member' FROM public.commune_operations WHERE id = (SELECT id FROM made WHERE what = 'hoover')), 'who hoovered has no name');
  PERFORM pg_temp.check_that((SELECT last_done ->> 'by' = 'Former member' AND last_done ->> 'covering' = 'Theo Marsh' FROM public.commune_operations WHERE id = (SELECT id FROM made WHERE what = 'dishes')),
    'Theo keeps his name on what was done for him');
  PERFORM pg_temp.check_that((SELECT last_done ->> 'by' = 'Former member' AND last_done ->> 'markedBy' = 'Theo Marsh' FROM public.commune_operations WHERE id = (SELECT id FROM made WHERE what = 'windows')),
    'and on what he marked');
  SELECT string_agg(e.description, ' | ' ORDER BY e.description) INTO v_text FROM public.commune_events e
    WHERE e.commune_id = v_home AND e.kind = 'operations' AND e.description LIKE '%ormer member%';
  PERFORM pg_temp.check_that(v_text LIKE '%Former member left. Now with Theo Marsh%' AND v_text LIKE '%Handed to Former member, covering for Theo Marsh: ask Maya (Lee) why%'
    AND v_text LIKE '%Marked done for Former member%', 'activity says it without her name, and leaves typed words alone: ' || v_text);

  -- Somebody else with her name keeps it.
  PERFORM pg_temp.check_that((SELECT last_done ->> 'by' = 'Maya (Lee)' FROM public.commune_operations WHERE id = (SELECT id FROM made WHERE what = 'post')), 'her namesake keeps the name');
  PERFORM pg_temp.check_that((SELECT array_agg(DISTINCT e.title ORDER BY e.title) FROM public.commune_events e WHERE e.commune_id = (SELECT id FROM made WHERE what = 'twins') AND e.kind = 'members')
    = ARRAY['Former member', 'Maya (Lee)'], 'only the namesake''s joining still has the name');

  -- What the others see.
  PERFORM pg_temp.act_as(p.theo);
  r := public.commune_snapshot(v_home);
  PERFORM pg_temp.check_that((SELECT m ->> 'name' = 'Former member' AND m ->> 'email' IS NULL FROM jsonb_array_elements(r -> 'members') m WHERE m ->> 'userId' = p.maya), 'Theo sees a former member');
  PERFORM pg_temp.check_that((SELECT count(*) FROM public.commune_notes n WHERE n.commune_id = v_home) = 1
    AND (SELECT count(*) FROM public.commune_announcements a WHERE a.commune_id = v_home) = 2, 'what she added for everyone stays');
  PERFORM pg_temp.check_that(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'reminderTargets') t WHERE t ->> 'recipientUserId' = p.maya), 'nobody is asked to remind her');
  -- He still owes her. She can't confirm it, so what he says he paid is recorded at once, and only once.
  SELECT s.id INTO v_share FROM public.expense_shares s WHERE s.expense_id = (SELECT id FROM made WHERE what = 'paid by maya') AND s.user_id = p.theo;
  v_id := gen_random_uuid();
  r := public.report_share_payment(v_share, 600, v_day, 'cash', v_id);
  PERFORM pg_temp.check_that(r ->> 'status' = 'confirmed' AND (r ->> 'outstandingMinor')::int = 0 AND (r ->> 'settledMinor')::int = 1000, 'paying someone who has gone settles the share: ' || r::text);
  r := public.report_share_payment(v_share, 600, v_day, 'cash', v_id);
  PERFORM pg_temp.check_that((r ->> 'duplicate')::boolean AND (SELECT count(*) = 2 AND sum(x.amount_minor) = 1000 AND count(*) FILTER (WHERE x.recorded_by = p.theo) = 1
    FROM public.expense_share_receipts x WHERE x.share_id = v_share), 'a retry records nothing more, and his own name is on what he recorded');
  -- As the admin, Theo can close the bill she left behind.
  PERFORM public.void_expense(e.id, e.version, 'They have left', gen_random_uuid()) FROM public.expenses e WHERE e.id = (SELECT id FROM made WHERE what = 'paid by maya');

  -- Asked again with the token she still has: nothing more to do, and no error.
  PERFORM pg_temp.act_as(p.maya);
  PERFORM pg_temp.check_that(public.delete_my_account() = '{"alreadyDeleted": true, "communesDeleted": 0, "communesLeft": 0}'::jsonb, 'asking twice is safe');
  -- That token leaves nothing new behind either.
  BEGIN
    PERFORM public.keep_phone('ExponentPushToken[mayamayamaya]', 'ios', '{home}');
    RAISE EXCEPTION 'Failed: a deleted account kept a phone';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.new_home_file('document', 'application/pdf', 9);
    RAISE EXCEPTION 'Failed: a deleted account added a file';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;

-- Landlords, after her.
DO $$
DECLARE p people%ROWTYPE; v_elm uuid; v_maple uuid; r jsonb; v_bea text := '55555555-5555-4555-8555-555555555555';
BEGIN
  SELECT * INTO p FROM people;
  SELECT id INTO v_elm FROM made WHERE what = 'elm';
  SELECT id INTO v_maple FROM made WHERE what = 'maple';
  PERFORM pg_temp.check_that((SELECT jsonb_object_agg(s.user_id, s.role) FROM commune_private.operator_staff s WHERE s.operator_id = v_maple)
    = jsonb_build_object(v_bea, 'owner', p.ama, 'repairs'), 'the one who has been there longest owns Maple now');
  PERFORM pg_temp.check_that((SELECT status = 'approved' AND name = 'Maple Housing' AND document_id IS NULL FROM commune_private.operators WHERE id = v_maple), 'Maple carries on without her papers');
  PERFORM pg_temp.act_as(v_bea);
  r := public.operator_account();
  PERFORM pg_temp.check_that(r #>> '{me,role}' = 'owner' AND jsonb_array_length(r -> 'team') = 2 AND r -> 'teamInvites' = '[]'::jsonb, 'Bea sees a team of two and no invitation of hers');
  PERFORM pg_temp.check_that((SELECT string_agg((l ->> 'kind') || ' ' || coalesce(l ->> 'by', '-') || ' ' || coalesce(l ->> 'detail', '-'), ', ' ORDER BY n) FROM jsonb_array_elements(r -> 'log') WITH ORDINALITY x (l, n))
    = 'staff_owner - Bea Hill, staff_left - Former member, staff_changed Bea Hill Former member, staff_joined Former member -', 'the activity has no name of hers: ' || (r -> 'log')::text);
  PERFORM pg_temp.check_that((SELECT status = 'invited' FROM commune_private.home_tenancies WHERE id = (SELECT id FROM made WHERE what = 'sent by maya'))
    AND EXISTS (SELECT 1 FROM commune_private.operator_emails WHERE operator_id = v_maple AND email = 'someone@delete.test' AND status = 'pending'), 'the home she invited still can answer');

  PERFORM pg_temp.check_that((SELECT status = 'yes' AND ends_on IS NULL AND email = '' FROM commune_private.home_tenancies WHERE id = (SELECT id FROM made WHERE what = 'stay')), 'the shared home is still paid for');
  PERFORM pg_temp.check_that((SELECT status = 'ended' AND ends_on = commune_private.uk_today() AND commune_id IS NULL FROM commune_private.home_tenancies WHERE id = (SELECT id FROM made WHERE what = 'stay alone')),
    'the home she was alone in is not');
  PERFORM pg_temp.check_that((SELECT status = 'expired' FROM commune_private.home_tenancies WHERE id = (SELECT id FROM made WHERE what = 'unanswered')), 'the unanswered invitation ran out');
  PERFORM pg_temp.check_that(NOT EXISTS (SELECT 1 FROM commune_private.operator_staff_invites WHERE operator_id = v_elm), 'her invitation to a team went');
  PERFORM pg_temp.check_that((SELECT array_agg(user_id) FROM commune_private.home_not_residents) = ARRAY[p.theo], 'only her own mark went');
  PERFORM pg_temp.check_that((SELECT count(*) FROM commune_private.home_repairs WHERE file_id = (SELECT id FROM made WHERE what = 'repair photo')) = 1, 'the repair and its photo stay');
  PERFORM pg_temp.check_that((SELECT array_agg(f.id ORDER BY f.id) FROM commune_private.home_files_to_erase f) = (SELECT array_agg(id ORDER BY id) FROM made WHERE what IN ('her passport', 'never used'))
    AND NOT EXISTS (SELECT 1 FROM commune_private.home_files f JOIN commune_private.home_files_to_erase e ON e.id = f.id), 'her papers and what she never used are to be erased, and nobody can open them');
  PERFORM pg_temp.check_that((SELECT count(*) FROM commune_private.phones) = 1 AND (SELECT count(*) FROM commune_private.phone_alerts) = 1, 'her phone went, with what was waiting for it');
END;
$$;

-- Commune's own team, after her.
DO $$
DECLARE p people%ROWTYPE; r jsonb;
BEGIN
  SELECT * INTO p FROM people;
  PERFORM pg_temp.check_that((SELECT array_agg(user_id) FROM commune_private.admin_team) = ARRAY[p.theo], 'she is off the team');
  PERFORM pg_temp.act_as(p.maya);
  PERFORM pg_temp.check_that(public.admin_me() IS NULL, 'and the token she still has opens nothing');
  PERFORM pg_temp.act_as(p.theo);
  PERFORM pg_temp.check_that((SELECT array_agg(i.email || ' ' || i.status) FROM commune_private.admin_invites i) = ARRAY['helper@delete.test withdrawn'], 'her invitation went, and the one she sent is taken back');
  PERFORM pg_temp.check_that((SELECT holder IS NULL AND state = 'new' FROM commune_private.admin_work WHERE id = (SELECT id FROM made WHERE what = 'bank')), 'her work goes back to nobody');
  PERFORM pg_temp.check_that(NOT EXISTS (SELECT 1 FROM commune_private.admin_work WHERE kind = 'person'), 'work about her went');
  r := public.admin_people() -> 'log';
  PERFORM pg_temp.check_that((SELECT string_agg((l ->> 'by') || ' ' || (l ->> 'action') || ' ' || (l ->> 'subject'), ', ' ORDER BY n DESC) FROM jsonb_array_elements(r) WITH ORDINALITY x (l, n))
    = 'Theo Marsh invited Former member, Theo Marsh opened_person Former member, Theo Marsh opened_person Cal Reed, Theo Marsh changed_role Former member, Former member invited helper@delete.test, '
      || 'Former member local_next LS6, Theo Marsh approved Cal Reed Homes', 'the log says it all without her name: ' || r::text);
END;
$$;

-- Landlords who are the only one there.
DO $$
DECLARE p people%ROWTYPE; r jsonb; v_oak uuid; v_ash uuid; v_past uuid;
BEGIN
  SELECT * INTO p FROM people;
  SELECT id INTO v_oak FROM made WHERE what = 'oak';
  SELECT id INTO v_ash FROM made WHERE what = 'ash';
  SELECT id INTO v_past FROM made WHERE what = 'past';
  PERFORM pg_temp.act_as('66666666-6666-4666-8666-666666666666');
  r := public.delete_my_account();
  PERFORM pg_temp.check_that(r = '{"alreadyDeleted": false, "communesDeleted": 0, "communesLeft": 0}'::jsonb, 'a landlord can go: ' || r::text);
  PERFORM pg_temp.check_that((SELECT status = 'closed' AND name = 'Former landlord' AND company_number IS NULL AND redress_scheme IS NULL AND redress_number IS NULL AND document_id IS NULL
    FROM commune_private.operators WHERE id = v_oak), 'Oak closed, with nothing left that says whose it was');
  PERFORM pg_temp.check_that((SELECT array_agg(t.status || ' ' || coalesce((t.ends_on = commune_private.month_end(commune_private.uk_today()))::text, '-') ORDER BY t.status)
    FROM commune_private.home_tenancies t JOIN commune_private.operator_homes h ON h.id = t.home_id WHERE h.operator_id = v_oak) = ARRAY['withdrawn -', 'yes true'], 'its home is covered to the end of the month');
  PERFORM pg_temp.check_that((SELECT n.detail LIKE 'Cal Reed Homes pays until %' FROM public.notifications n WHERE n.recipient_user_id = p.theo AND n.commune_id = v_past AND n.notice_kind = 'home_ending'), 'and its people are told');
  PERFORM pg_temp.check_that(NOT EXISTS (SELECT 1 FROM commune_private.operator_payers WHERE operator_id = v_oak) AND NOT EXISTS (SELECT 1 FROM commune_private.operator_log WHERE operator_id = v_oak)
    AND EXISTS (SELECT 1 FROM commune_private.home_files_to_erase WHERE id = (SELECT id FROM made WHERE what = 'cal passport')), 'the card, the activity and the papers went');
  PERFORM pg_temp.check_that((SELECT title = 'Former landlord''s payment failed' FROM commune_private.admin_work WHERE subject = v_oak::text)
    AND NOT EXISTS (SELECT 1 FROM commune_private.admin_log l WHERE commune_private.admin_named(l.subject) LIKE '%Cal Reed%'), 'nor does Commune''s own team have the name');
  PERFORM pg_temp.act_as('77777777-7777-4777-8777-777777777777');
  PERFORM public.delete_my_account();
  PERFORM pg_temp.check_that((SELECT o.status = 'closed' AND o.name = 'Dee Shaw Lettings' AND o.company_number = '07654321' AND b.status = 'open' AND b.total_minor = 100
    FROM commune_private.operators o JOIN commune_private.operator_bills b ON b.operator_id = o.id JOIN commune_private.operator_payers y ON y.operator_id = o.id WHERE o.id = v_ash),
    'a bill stays, with who it was made out to and what its payment is matched by');
  PERFORM pg_temp.check_that(NOT has_function_privilege('authenticated', 'commune_private.erase_from_operators(text, text)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'commune_private.home_file_erased(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'commune_private.erase_from_admin(text, text)', 'EXECUTE'), 'nobody can run the parts by themselves');
END;
$$;

-- Her address, name, number and account number are nowhere, in any column of
-- any table, apart from words that people typed and her namesake's records.
DO $$
DECLARE c record; v_found boolean; v_word text; v_twins text := (SELECT id::text FROM made WHERE what = 'twins');
BEGIN
  FOR c IN SELECT n.nspname, t.relname, a.attname FROM pg_attribute a JOIN pg_class t ON t.oid = a.attrelid JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname IN ('public', 'commune_private', 'neon_auth') AND t.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped LOOP
    FOREACH v_word IN ARRAY ARRAY['maya@delete.test', 'maya (lee)', '447700900123', '12345678'] LOOP
      EXECUTE format($q$SELECT EXISTS (SELECT 1 FROM %I.%I t
        WHERE strpos(replace(replace(lower(t.%I::text), 'other-maya@delete.test', ''), 'ask maya (lee) why', ''), $1) > 0
          AND coalesce(to_jsonb(t) ->> 'commune_id', '') <> $2 AND coalesce(to_jsonb(t) ->> 'email', '') <> 'other-maya@delete.test')$q$, c.nspname, c.relname, c.attname)
        INTO v_found USING v_word, v_twins;
      IF v_found THEN RAISE EXCEPTION 'Failed: "%" is still in %.%.%', v_word, c.nspname, c.relname, c.attname; END IF;
    END LOOP;
  END LOOP;
END;
$$;

-- Her id stays only where it holds a shared record together. It leads to
-- nobody once the account is gone.
DO $$
DECLARE
  c record; v_found boolean; v_name text; v_maya text := (SELECT maya FROM people);
  v_kept text[] := ARRAY[
    'public.communes.created_by', 'public.commune_members.user_id', 'public.commune_events.actor_id', 'public.commune_events.details',
    'public.expenses.paid_by_user_id', 'public.expenses.recorded_by', 'public.expenses.voided_by', 'public.expense_shares.user_id',
    'public.expense_revisions.actor_id', 'public.expense_revisions.before', 'public.expense_revisions.after',
    'public.expense_share_receipts.recorded_by', 'public.expense_share_receipts.reversed_by',
    'public.expense_share_payment_reports.reported_by', 'public.expense_share_payment_reports.resolved_by',
    'public.funds.created_by', 'public.fund_commitments.user_id', 'public.fund_contributions.recorded_by', 'public.fund_contributions.voided_by',
    'public.recurring_bills.created_by', 'public.recurring_bills.paid_by_user_id', 'public.recurring_bills.shares', 'public.recurring_bill_occurrences.actor_id',
    'public.split_templates.created_by', 'public.split_templates.participants',
    'public.commune_notes.created_by', 'public.commune_notes.updated_by', 'public.commune_notes.deleted_by',
    'public.note_revisions.edited_by', 'public.note_revisions.replaced_by',
    'public.commune_operations.created_by', 'public.commune_operations.deleted_by',
    'public.operation_occurrences.actor_id', 'public.operation_occurrences.undone_by', 'public.operation_occurrences.assignee_id',
    'public.operation_occurrences.prev_assignee_id', 'public.operation_occurrences.next_assignee_id', 'public.operation_occurrences.prev_turn_owner_id',
    'public.operation_occurrences.next_turn_owner_id', 'public.operation_occurrences.done_by_id',
    'public.commune_announcements.author_id', 'public.commune_announcements.archived_by',
    'public.commune_invites.invited_by', 'public.commune_join_codes.created_by', 'public.commune_join_codes.revoked_by', 'public.commune_join_requests.decided_by',
    'public.reminders.sender_user_id', 'public.notifications.actor_user_id',
    'commune_private.admin_team.added_by', 'commune_private.admin_invites.invited_by', 'commune_private.admin_log.user_id', 'commune_private.admin_log.subject',
    'commune_private.admin_work.created_by', 'commune_private.admin_work.holder', 'commune_private.admin_work_notes.user_id', 'commune_private.local_areas.changed_by',
    'commune_private.operators.created_by', 'commune_private.operators.decided_by', 'commune_private.operator_staff_invites.invited_by',
    'commune_private.operator_log.actor', 'commune_private.home_tenancies.invited_by', 'commune_private.home_tenancies.answered_by',
    'commune_private.home_not_residents.marked_by', 'commune_private.home_files.uploaded_by', 'commune_private.home_repairs.sent_by',
    'commune_private.home_visits.asked_by', 'commune_private.home_notices.sent_by', 'commune_private.home_certificates.added_by',
    'commune_private.home_packs.changed_by'];
  v_cleared text[] := ARRAY[
    'public.commune_invites.email', 'public.commune_invites.accepted_by',
    'public.invitation_email_deliveries.sender_id', 'public.invitation_email_deliveries.recipient_email',
    'public.commune_operations.assignee_id', 'public.commune_operations.turn_owner_id',
    'public.reminders.recipient_user_id', 'public.notifications.recipient_user_id', 'public.announcement_acknowledgements.user_id',
    'public.commune_join_requests.user_id', 'public.commune_join_code_tries.user_id', 'public.fund_pledge_requests.user_id',
    'public.member_pay_links.user_id', 'public.notification_preferences.user_id',
    'commune_private.confirmed_phones.user_id', 'commune_private.confirmed_phones.phone', 'commune_private.confirmed_phones.confirmed_by',
    'commune_private.client_reports.user_id', 'commune_private.host_plans.user_id',
    'commune_private.invite_addressees.user_id', 'commune_private.store_events.app_user_id',
    'commune_private.plan_notices.user_id', 'commune_private.admin_team.user_id', 'commune_private.admin_invites.email', 'commune_private.phones.user_id', 'commune_private.phone_alerts.queued_by',
    'commune_private.operator_staff.user_id', 'commune_private.operator_staff_invites.email', 'commune_private.operator_commands.actor',
    'commune_private.operator_emails.email', 'commune_private.operator_emails.user_id', 'commune_private.operator_emails.queued_by',
    'commune_private.home_tenancies.email', 'commune_private.home_not_residents.user_id',
    -- Outlive an account on purpose: see the start of 0056.
    'public.email_suppressions.email', 'commune_private.trial_claims.email_hash'];
BEGIN
  FOR c IN SELECT n.nspname, t.relname, a.attname FROM pg_attribute a JOIN pg_class t ON t.oid = a.attrelid JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname IN ('public', 'commune_private') AND t.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped LOOP
    v_name := format('%s.%s.%s', c.nspname, c.relname, c.attname);
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I.%I t WHERE strpos(t.%I::text, $1) > 0)', c.nspname, c.relname, c.attname)
      INTO v_found USING v_maya;
    IF v_found AND NOT v_name = ANY (v_kept) THEN RAISE EXCEPTION 'Failed: her id is still in %', v_name; END IF;
    IF c.attname ~ '(^|_)(user_id|by|by_id|by_user_id|actor_id|author_id|sender_id|assignee_id|owner_id|host_id|member_id|recipient_id|email|email_hash|phone)$'
       AND NOT v_name = ANY (v_kept || v_cleared) THEN
      RAISE EXCEPTION 'Failed: % holds a person. Decide in delete_my_account and in this test what happens to it.', v_name;
    END IF;
  END LOOP;
END;
$$;

ROLLBACK;
