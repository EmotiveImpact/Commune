-- Deleting an account (0056, 0063). Run only in an empty disposable local DB built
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
  -- Maya does one herself, and one that is the namesake's, each then skipped once.
  PERFORM pg_temp.act_as(p.maya);
  r := public.create_operation(v_twins, 'task', 'chore', 'Plants', v_day, NULL, true, p.maya, NULL, 'weekly', '', gen_random_uuid());
  INSERT INTO made VALUES ('plants', (r ->> 'id')::uuid);
  PERFORM public.record_operation_occurrence((r ->> 'id')::uuid, 'completed', v_day, v_day, gen_random_uuid());
  r := public.create_operation(v_twins, 'task', 'chore', 'Compost', v_day, NULL, true, p.twin, NULL, 'weekly', '', gen_random_uuid());
  INSERT INTO made VALUES ('compost', (r ->> 'id')::uuid);
  PERFORM public.record_operation_occurrence((r ->> 'id')::uuid, 'completed', v_day, v_day, gen_random_uuid(), NULL, 'me');
  PERFORM pg_temp.act_as(p.twin);
  r := public.record_operation_occurrence((r ->> 'id')::uuid, 'skipped', v_day + 7, v_day, gen_random_uuid());
  INSERT INTO made VALUES ('compost skipped', (r ->> 'id')::uuid);
  -- A chore nobody has: Maya does it and undoes it, then the namesake does it the same day. Both entries read alike.
  PERFORM pg_temp.act_as(p.maya);
  r := public.create_operation(v_twins, 'task', 'chore', 'Shelf', v_day, NULL, true, NULL, NULL, 'none', '', gen_random_uuid());
  INSERT INTO made VALUES ('shelf', (r ->> 'id')::uuid);
  r := public.record_operation_occurrence((r ->> 'id')::uuid, 'completed', v_day, v_day, gen_random_uuid());
  INSERT INTO made VALUES ('shelf by maya', (r ->> 'id')::uuid);
  PERFORM public.undo_operation_occurrence((r ->> 'id')::uuid);
  PERFORM pg_temp.act_as(p.twin);
  r := public.record_operation_occurrence((SELECT id FROM made WHERE what = 'shelf'), 'completed', v_day, v_day, gen_random_uuid());
  INSERT INTO made VALUES ('shelf by twin', (r ->> 'id')::uuid);

  -- A payment to her there that no longer fits: she recorded part of it herself.
  r := public.create_expense_command(v_twins, 'Milk', 2000, jsonb_build_array(jsonb_build_object('user_id', p.maya, 'amount_minor', 1000),
    jsonb_build_object('user_id', p.twin, 'amount_minor', 1000)), v_day, p.maya, 'Food', gen_random_uuid());
  SELECT s.id INTO v_share FROM public.expense_shares s WHERE s.expense_id = (r ->> 'id')::uuid AND s.user_id = p.twin;
  PERFORM public.report_share_payment(v_share, 1000, v_day, NULL, gen_random_uuid());
  INSERT INTO made VALUES ('report too big', (SELECT id FROM public.expense_share_payment_reports WHERE share_id = v_share));
  PERFORM pg_temp.act_as(p.maya);
  PERFORM public.record_share_receipt(v_share, 600, v_day, NULL, gen_random_uuid());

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

-- What everyone's money looked like before. None of it may change, apart from
-- the one share whose payment she never confirmed, which is looked at below.
CREATE FUNCTION pg_temp.money() RETURNS TABLE (what text, record jsonb) LANGUAGE sql AS $$
  WITH bills AS (SELECT e.* FROM public.expenses e WHERE e.commune_id = (SELECT id FROM made WHERE made.what = 'home')),
    shares AS (SELECT s.* FROM public.expense_shares s JOIN bills b ON b.id = s.expense_id WHERE s.id <> (SELECT r.share_id
      FROM public.expense_share_payment_reports r JOIN made ON made.id = r.id WHERE made.what = 'report to maya'))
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
  PERFORM pg_temp.check_that((SELECT array_agg(u.name ORDER BY u.name) FROM neon_auth."user" u) = ARRAY['Ama Boa', 'Maya (Lee)', 'Theo Marsh'], 'only her sign-in went');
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
  PERFORM pg_temp.check_that((SELECT count(*) FROM money_before) = 8, 'there was money to look at: ' || (SELECT count(*) FROM money_before));
  PERFORM pg_temp.check_that(NOT EXISTS (SELECT * FROM money_before EXCEPT ALL SELECT * FROM pg_temp.money())
    AND NOT EXISTS (SELECT * FROM pg_temp.money() EXCEPT ALL SELECT * FROM money_before), 'bills, shares, repayments and contributions did not change');
  PERFORM pg_temp.check_that((SELECT q.status = 'confirmed' AND q.resolved_by = p.ama AND x.recorded_by = p.ama AND x.amount_minor = 1000 AND x.received_on = q.sent_on
      AND s.settled_minor = 1000 AND s.settled_at IS NOT NULL
    FROM public.expense_share_payment_reports q JOIN public.expense_share_receipts x ON x.id = q.receipt_id JOIN public.expense_shares s ON s.id = q.share_id
    WHERE q.id = (SELECT id FROM made WHERE what = 'report to maya')), 'a payment waiting for her to confirm is recorded on the word of whoever sent it');
  PERFORM pg_temp.check_that((SELECT q.status = 'closed' AND q.receipt_id IS NULL AND s.settled_minor = 600 FROM public.expense_share_payment_reports q
    JOIN public.expense_shares s ON s.id = q.share_id WHERE q.id = (SELECT id FROM made WHERE what = 'report too big')), 'one for more than is still owed is closed');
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

  PERFORM pg_temp.check_that((SELECT last_done ->> 'by' = 'Former member' AND NOT last_done ? 'covering' FROM public.commune_operations WHERE id = (SELECT id FROM made WHERE what = 'plants')),
    'what she did herself loses her name there too');
  PERFORM pg_temp.check_that((SELECT last_done ->> 'by' = 'Former member' AND last_done ->> 'covering' = 'Maya (Lee)' FROM public.commune_operations WHERE id = (SELECT id FROM made WHERE what = 'compost')),
    'and what she did for her namesake keeps only the namesake''s');
  PERFORM pg_temp.check_that((SELECT count(*) = 2 AND bool_and(o.next_last_done ->> 'by' = CASE WHEN m.what = 'shelf by maya' THEN 'Former member' ELSE 'Maya (Lee)' END)
      FROM public.operation_occurrences o JOIN made m ON m.id = o.id WHERE m.what LIKE 'shelf by %')
    AND (SELECT last_done ->> 'by' = 'Maya (Lee)' FROM public.commune_operations WHERE id = (SELECT id FROM made WHERE what = 'shelf')),
    'the namesake keeps the credit for the same chore done the same day');
  PERFORM pg_temp.act_as(p.twin);
  PERFORM public.undo_operation_occurrence((SELECT id FROM made WHERE what = 'compost skipped'));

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
  -- He can take back what he recorded, with a reason. Nobody else can, and not what she recorded.
  SELECT x.id INTO v_id FROM public.expense_share_receipts x WHERE x.share_id = v_share AND x.recorded_by = p.theo;
  PERFORM pg_temp.act_as(p.ama);
  BEGIN
    PERFORM public.reverse_share_receipt(v_id, 'Not mine to reverse');
    RAISE EXCEPTION 'Failed: somebody else could reverse his payment';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM pg_temp.act_as(p.theo);
  BEGIN
    PERFORM public.reverse_share_receipt((SELECT x.id FROM public.expense_share_receipts x WHERE x.share_id = v_share AND x.recorded_by = p.maya), 'She recorded this');
    RAISE EXCEPTION 'Failed: he could reverse what the payer recorded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  r := public.reverse_share_receipt(v_id, 'Wrong amount');
  PERFORM pg_temp.check_that((r ->> 'outstandingMinor')::int = 600, 'reversing opens the share again: ' || r::text);
  r := public.report_share_payment(v_share, 500, v_day, 'cash', gen_random_uuid());
  PERFORM pg_temp.check_that((r ->> 'outstandingMinor')::int = 100, 'and the right amount can be recorded: ' || r::text);
  -- While the payer is there, only they can reverse, whoever the receipt names.
  SELECT x.id INTO v_id FROM public.expense_share_receipts x WHERE x.share_id = v_share AND x.recorded_by = p.theo AND x.reversed_at IS NULL;
  UPDATE public.commune_members SET active = true, left_at = NULL WHERE commune_id = v_home AND user_id = p.maya;
  BEGIN
    PERFORM public.reverse_share_receipt(v_id, 'The payer is here');
    RAISE EXCEPTION 'Failed: he could reverse while the payer is a member';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  UPDATE public.commune_members SET active = false, left_at = now() WHERE commune_id = v_home AND user_id = p.maya;
  -- As the admin, Theo can close the bill she left behind.
  PERFORM public.void_expense(e.id, e.version, 'They have left', gen_random_uuid()) FROM public.expenses e WHERE e.id = (SELECT id FROM made WHERE what = 'paid by maya');

  -- Asked again with the token she still has: nothing more to do, and no error.
  PERFORM pg_temp.act_as(p.maya);
  PERFORM pg_temp.check_that(public.delete_my_account() = '{"alreadyDeleted": true, "communesDeleted": 0, "communesLeft": 0}'::jsonb, 'asking twice is safe');
  -- And it joins no commune, even one anybody with the code may join at once.
  PERFORM pg_temp.act_as(p.theo);
  UPDATE public.communes SET join_mode = 'instant' WHERE id = v_home;
  v_text := public.create_join_code(v_home, 'sticker', gen_random_uuid()) ->> 'token';
  PERFORM pg_temp.act_as(p.maya);
  BEGIN
    PERFORM public.request_to_join(v_text, gen_random_uuid());
    RAISE EXCEPTION 'Failed: a deleted account joined a commune';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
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
    'public.reminders.sender_user_id', 'public.notifications.actor_user_id'];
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
