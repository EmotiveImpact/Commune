-- Run only in an empty disposable local DB after local_auth_stub.sql and
-- every migration through 0054. Pausing a commune nobody pays for: off until
-- switched on, what stops, what never stops, what each person is told, and
-- that paying starts it again with everything still in it.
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
    IF v_words <> p_words OR v_code <> '42501' THEN RAISE EXCEPTION 'Wrong refusal (%): % from %', v_code, v_words, p_sql; END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'Not refused: %', p_sql;
END;
$$;
-- Gives a host a plan, or changes it, without the store.
CREATE FUNCTION pg_temp.plan(p_user text, p_plan text, p_status text, p_ends interval DEFAULT interval '20 days') RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO commune_private.store_events (event_id, type, app_user_id, sandbox, outcome, event)
    VALUES ('seed-' || p_user, 'TEST', p_user, true, 'applied', '{}') ON CONFLICT DO NOTHING;
  INSERT INTO commune_private.host_plans (user_id, plan, status, store, product_id, period_ends_at, sandbox, event_at, last_event_id)
    VALUES (p_user, p_plan, p_status, 'TEST', 'test', now() + p_ends, true, now(), 'seed-' || p_user)
    ON CONFLICT (user_id) DO UPDATE SET plan = excluded.plan, status = excluded.status, period_ends_at = excluded.period_ends_at;
END;
$$;
CREATE FUNCTION pg_temp.pause(p_commune uuid) RETURNS text LANGUAGE sql AS $$
  SELECT public.commune_plan(p_commune)->>'paused';
$$;

INSERT INTO neon_auth."user" (id, name, email, "emailVerified") VALUES
  ('pause-host-001', 'Hana', 'hana@pause.test', true), ('pause-admin-02', 'Ade', 'ade@pause.test', true),
  ('pause-new-0003', 'Nia', 'nia@pause.test', true), ('pause-late-004', 'Lou', 'lou@pause.test', true);

DO $$
BEGIN
  IF (SELECT pause_from FROM commune_private.plan_settings) IS NOT NULL THEN RAISE EXCEPTION 'The pause was released switched on'; END IF;
  IF has_function_privilege('authenticated', 'commune_private.commune_pause(uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'commune_private.refuse_while_paused()', 'EXECUTE') THEN
    RAISE EXCEPTION 'A client can reach the pause';
  END IF;
END;
$$;

DO $$
DECLARE
  v_home uuid; v_trip uuid; v_spare uuid; v_unpledged uuid; v_split uuid; v_today date := current_date;
  v_shares jsonb := '[{"user_id":"pause-host-001","amount_minor":500},{"user_id":"pause-admin-02","amount_minor":500}]';
  v_bill uuid; v_repeat uuid; v_note uuid; v_chore uuid; v_tick uuid; v_fund uuid; v_pledge uuid; v_notice uuid;
  v_share uuid; v_report uuid; v_receipt uuid; v_link text; v_code text;
  -- Every command that puts something new in, or edits it. {home} and the
  -- others are filled in below.
  v_adds text[] := ARRAY[
    $q$SELECT public.create_expense_command('{home}', 'Milk', 1000, '{shares}', '{today}', 'pause-host-001', 'Food', gen_random_uuid())$q$,
    $q$SELECT public.save_recurring_bill('{home}', 'Water', 1000, 'pause-host-001', '{shares}', 'monthly', '{today}', NULL, NULL, gen_random_uuid())$q$,
    $q$SELECT public.save_recurring_bill('{home}', 'Internet', 1000, 'pause-host-001', '{shares}', 'monthly', '{today}', '{repeat}', 1)$q$,
    $q$SELECT public.record_recurring_period('{repeat}', '{today}')$q$,
    $q$SELECT public.create_note('{home}', 'Bins', 'Bins', 'Everyone', 'Tuesday', '', '[]', gen_random_uuid())$q$,
    $q$SELECT public.update_note('{note}', 1, 'Wifi', 'Wi-Fi', 'Everyone', 'New router', '', '[]')$q$,
    $q$SELECT public.create_operation('{home}', 'task', 'chore', 'Hoover', '{today}', NULL, true, 'pause-host-001', '[]', 'weekly', '', gen_random_uuid())$q$,
    $q$SELECT public.update_operation('{chore}', 1, 'task', 'chore', 'Bins and glass', '{today}', NULL, true, 'pause-host-001', '[]', 'weekly', '')$q$,
    $q$SELECT public.record_operation_occurrence('{chore}', 'completed', '{today}', '{today}', gen_random_uuid())$q$,
    $q$SELECT public.record_operation_occurrence('{chore}', 'skipped', '{today}', '{today}', gen_random_uuid(), 'Away')$q$,
    $q$SELECT public.hand_over_operation('{chore}', 'pause-admin-02', '{today}', 'pause-host-001', '{today}', 'Away', gen_random_uuid())$q$,
    $q$SELECT public.create_fund_command('{home}', 'Sofa', 50000, gen_random_uuid())$q$,
    $q$SELECT public.pledge_fund_command('{fund}', 1000, '{today}', gen_random_uuid())$q$,
    $q$SELECT public.post_announcement('{home}', 'Hello', '', false, gen_random_uuid())$q$,
    $q$SELECT public.save_split_template('{home}', 'Even', 'Percentage', '[{"user_id":"pause-host-001","value":50},{"user_id":"pause-admin-02","value":50}]')$q$,
    $q$SELECT public.save_split_template('{home}', 'Halves', 'Equal', '[{"user_id":"pause-host-001","value":""}]', '{split}')$q$];
  v_people text[] := ARRAY[
    $q$SELECT public.create_commune_invite('{home}', 'lou@pause.test', 'member')$q$,
    $q$SELECT public.create_personal_invite('{home}', 'Lou')$q$,
    $q$SELECT public.create_join_code('{home}', 'now', gen_random_uuid())$q$];
  v_sql text; i integer;
BEGIN
  -- Off: a home with one of everything, and no plan, as today.
  PERFORM pg_temp.be('pause-host-001');
  v_home := public.create_commune('Pause home', 'household', 'GBP');
  UPDATE public.communes SET created_at = now() - interval '9 days' WHERE id = v_home;
  INSERT INTO public.commune_members (commune_id, user_id, role) VALUES (v_home, 'pause-admin-02', 'admin');
  v_bill := (public.create_expense_command(v_home, 'Gas', 1000, v_shares, v_today, 'pause-host-001', 'Bills', gen_random_uuid())->>'id')::uuid;
  v_spare := (public.create_expense_command(v_home, 'Pain', 1000, v_shares, v_today, 'pause-host-001', 'Home', gen_random_uuid())->>'id')::uuid;
  v_repeat := public.save_recurring_bill(v_home, 'Internet', 1000, 'pause-host-001', v_shares, 'monthly', v_today, NULL, NULL, gen_random_uuid());
  v_note := (public.create_note(v_home, 'Wifi', 'Wi-Fi', 'Everyone', 'In the hall', '', '[]', gen_random_uuid())->>'id')::uuid;
  v_chore := (public.create_operation(v_home, 'task', 'chore', 'Bins out', v_today, NULL, true, 'pause-host-001', '[]', 'weekly', '', gen_random_uuid())->>'id')::uuid;
  v_fund := (public.create_fund_command(v_home, 'Roof', 50000, gen_random_uuid())->>'id')::uuid;
  v_split := public.save_split_template(v_home, 'Us two', 'Equal', '[{"user_id":"pause-host-001","value":""},{"user_id":"pause-admin-02","value":""}]');
  v_unpledged := (public.create_fund_command(v_home, 'Hoover', 9000, gen_random_uuid())->>'id')::uuid;
  v_notice := (public.post_announcement(v_home, 'Boiler Thursday', '', true, gen_random_uuid())->>'id')::uuid;
  PERFORM public.pledge_fund_command(v_fund, 2000, v_today, gen_random_uuid());
  SELECT id INTO v_pledge FROM public.fund_commitments WHERE fund_id = v_fund;
  SELECT id INTO v_share FROM public.expense_shares WHERE expense_id = v_bill AND user_id = 'pause-admin-02';
  v_link := public.create_commune_invite(v_home, 'nia@pause.test', 'member');
  PERFORM public.create_join_code(v_home, 'sticker', gen_random_uuid());
  SELECT token INTO v_code FROM public.commune_join_codes WHERE commune_id = v_home;
  FOR i IN 1..array_length(v_adds, 1) LOOP
    v_adds[i] := replace(replace(replace(replace(replace(replace(replace(replace(v_adds[i], '{home}', v_home::text), '{shares}', v_shares::text),
      '{today}', v_today::text), '{repeat}', v_repeat::text), '{note}', v_note::text), '{chore}', v_chore::text), '{fund}', v_unpledged::text), '{split}', v_split::text);
  END LOOP;
  FOR i IN 1..array_length(v_people, 1) LOOP v_people[i] := replace(v_people[i], '{home}', v_home::text); END LOOP;
  IF pg_temp.pause(v_home) IS NOT NULL THEN RAISE EXCEPTION 'Paused while off'; END IF;

  -- A week's notice: nothing changes until the day comes.
  UPDATE commune_private.plan_settings SET pause_from = now() + interval '7 days';
  IF pg_temp.pause(v_home) IS NOT NULL THEN RAISE EXCEPTION 'Paused before its day'; END IF;
  PERFORM public.create_note(v_home, 'Hob', 'Hob', 'Everyone', 'Left knob', '', '[]', gen_random_uuid());

  -- The day comes and the host has never had a plan. Nothing new goes in.
  UPDATE commune_private.plan_settings SET pause_from = now();
  IF pg_temp.pause(v_home) IS DISTINCT FROM 'not_started' THEN RAISE EXCEPTION 'Not paused: %', public.commune_plan(v_home); END IF;
  FOREACH v_sql IN ARRAY v_adds LOOP PERFORM pg_temp.refused(v_sql, 'Pick a plan to start using this commune.'); END LOOP;
  -- People can still be brought in, so a home can be set up first.
  FOREACH v_sql IN ARRAY v_people LOOP EXECUTE v_sql; END LOOP;
  PERFORM pg_temp.be('pause-new-0003');
  PERFORM public.accept_commune_invite(v_link);
  PERFORM pg_temp.refused(v_adds[5], 'This commune is paused. Hana can start it again by picking a plan.');

  -- The free week: every one of them goes through. Each is undone after.
  PERFORM pg_temp.plan('pause-host-001', 'standard', 'trial', interval '5 days');
  PERFORM pg_temp.be('pause-host-001');
  IF pg_temp.pause(v_home) IS NOT NULL THEN RAISE EXCEPTION 'Paused in the free week'; END IF;
  FOREACH v_sql IN ARRAY v_adds || v_people LOOP
    BEGIN
      EXECUTE v_sql;
      RAISE EXCEPTION 'went through' USING ERRCODE = 'ZZ001';
    EXCEPTION WHEN SQLSTATE 'ZZ001' THEN NULL;
    END;
  END LOOP;
  v_tick := (public.record_operation_occurrence(v_chore, 'completed', v_today, v_today, gen_random_uuid())->'occurrence'->>'id')::uuid;
  IF v_tick IS NULL THEN SELECT id INTO v_tick FROM public.operation_occurrences WHERE operation_id = v_chore; END IF;

  -- It ends and nobody pays. Adding stops, and so do inviting and joining.
  PERFORM pg_temp.plan('pause-host-001', 'standard', 'lapsed', interval '-1 minute');
  IF pg_temp.pause(v_home) IS DISTINCT FROM 'ended' THEN RAISE EXCEPTION 'Not ended: %', public.commune_plan(v_home); END IF;
  FOREACH v_sql IN ARRAY v_people LOOP PERFORM pg_temp.refused(v_sql, 'Your plan has ended. Pick one to carry on.'); END LOOP;
  PERFORM pg_temp.refused(v_adds[1], 'Your plan has ended. Pick one to carry on.');
  PERFORM pg_temp.refused($q$SELECT public.create_commune('Another', 'trip', 'GBP')$q$, 'Your plan has ended. Pick one to carry on.');
  PERFORM pg_temp.be('pause-late-004');
  PERFORM pg_temp.refused(format('SELECT public.request_to_join(%L, gen_random_uuid())', v_code), 'This commune is paused, so nobody new can join for now.');
  UPDATE public.communes SET join_mode = 'instant' WHERE id = v_home;
  PERFORM pg_temp.refused(format('SELECT public.request_to_join(%L, gen_random_uuid())', v_code), 'This commune is paused, so nobody new can join for now.');
  PERFORM pg_temp.be('pause-admin-02');
  PERFORM pg_temp.refused(v_adds[1], 'This commune is paused. Hana can start it again by picking a plan.');
  PERFORM pg_temp.refused(v_people[1], 'This commune is paused. Hana can start it again by picking a plan.');

  -- What never stops. Paying back, both ways round, and taking it back.
  PERFORM public.report_share_payment(v_share, 200, v_today, 'bank', gen_random_uuid());
  SELECT id INTO v_report FROM public.expense_share_payment_reports WHERE share_id = v_share;
  PERFORM public.record_fund_contribution_command(v_pledge, 500, gen_random_uuid());
  PERFORM public.acknowledge_announcement(v_notice);
  PERFORM pg_temp.be('pause-host-001');
  PERFORM public.resolve_share_payment_report(v_report, 'confirm', NULL, gen_random_uuid());
  PERFORM public.record_share_receipt(v_share, 300, v_today, 'cash', gen_random_uuid());
  SELECT id INTO v_receipt FROM public.expense_share_receipts WHERE share_id = v_share AND amount_minor = 300;
  PERFORM public.reverse_share_receipt(v_receipt, 'Wrong amount');
  PERFORM public.update_fund_pledge(v_pledge, 1500, v_today);
  PERFORM public.send_reminder_command('nudge', v_share, gen_random_uuid());
  -- Tidying up: undoing a tick, pausing, skipping, removing and settings.
  PERFORM public.undo_operation_occurrence(v_tick);
  PERFORM public.skip_recurring_period(v_repeat, v_today, 'Not this month');
  PERFORM public.set_recurring_bill_paused(v_repeat, true);
  PERFORM public.remove_note(v_note);
  PERFORM public.save_split_template(v_home, 'Us two', 'Equal', '[]', v_split, true);
  PERFORM public.update_commune_details(v_home, 'Pause house', 'household', 'GBP');
  PERFORM public.manage_commune_member(v_home, 'pause-new-0003', 'admin');
  PERFORM public.manage_commune_member(v_home, 'pause-new-0003', 'member');
  -- Putting a bill right, and voiding it.
  PERFORM public.correct_expense(v_spare, 1, 'Paint', 800, '[{"user_id":"pause-host-001","amount_minor":400},{"user_id":"pause-admin-02","amount_minor":400}]',
    v_today, 'pause-host-001', 'Home', 'Read it wrong', gen_random_uuid());
  PERFORM public.void_expense(v_spare, 2, 'Took it back', gen_random_uuid());
  PERFORM pg_temp.be('pause-new-0003');
  PERFORM public.manage_commune_member(v_home, 'pause-new-0003', 'leave');

  -- They pay: it carries on at once, with everything still there.
  PERFORM pg_temp.plan('pause-host-001', 'standard', 'active');
  PERFORM pg_temp.be('pause-admin-02');
  IF pg_temp.pause(v_home) IS NOT NULL THEN RAISE EXCEPTION 'Still paused after paying'; END IF;
  EXECUTE v_adds[1];
  PERFORM pg_temp.be('pause-late-004');
  IF public.request_to_join(v_code, gen_random_uuid())->>'status' <> 'joined' THEN RAISE EXCEPTION 'The same code did not work after paying'; END IF;

  -- A second commune Standard has no room for is the one that waits.
  PERFORM pg_temp.be('pause-host-001');
  v_trip := public.create_commune('Pause trip', 'trip', 'GBP');
  IF pg_temp.pause(v_home) IS NOT NULL OR pg_temp.pause(v_trip) IS DISTINCT FROM 'over' THEN RAISE EXCEPTION 'The wrong commune was paused'; END IF;
  PERFORM pg_temp.refused(format($q$SELECT public.create_fund_command(%L, 'Petrol', 5000, gen_random_uuid())$q$, v_trip),
    'This commune is paused. It isn''t one of those your plan covers.');
  PERFORM pg_temp.plan('pause-host-001', 'pro', 'active');
  IF pg_temp.pause(v_trip) IS NOT NULL THEN RAISE EXCEPTION 'Pro did not cover the second'; END IF;

  -- The host leaves. The admin is the host now and can start it again.
  UPDATE public.expense_shares SET settled_minor = amount_minor;
  UPDATE public.fund_commitments SET amount_minor = 500 WHERE id = v_pledge;
  PERFORM public.manage_commune_member(v_home, 'pause-host-001', 'leave');
  PERFORM pg_temp.be('pause-late-004');
  PERFORM pg_temp.refused(replace(v_adds[5], 'Bins', 'Keys'), 'This commune is paused. Ade can start it again by picking a plan.');
  PERFORM pg_temp.plan('pause-admin-02', 'standard', 'trial');
  EXECUTE replace(v_adds[5], 'Bins', 'Keys');

  -- Off again: nobody is paused.
  PERFORM pg_temp.plan('pause-admin-02', 'standard', 'lapsed');
  UPDATE commune_private.plan_settings SET pause_from = NULL;
  IF pg_temp.pause(v_home) IS NOT NULL THEN RAISE EXCEPTION 'Paused after switching off'; END IF;
  EXECUTE v_adds[5];
END;
$$;
ROLLBACK;
