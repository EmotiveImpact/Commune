-- Run only in an empty disposable local DB after local_auth_stub.sql and
-- every migration through 0055. The two-day notices about a host's plan: off
-- until switched on, who is due one and when, once each, and that one no
-- longer true is dropped. Sending is tested in apps/reminder-worker.
BEGIN;

CREATE FUNCTION pg_temp.plan(p_user text, p_status text, p_ends interval, p_sandbox boolean DEFAULT false) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO commune_private.store_events (event_id, type, app_user_id, sandbox, outcome, event)
    VALUES ('seed-' || p_user, 'TEST', p_user, p_sandbox, 'applied', '{"currency":"GBP","country_code":"GB"}') ON CONFLICT DO NOTHING;
  INSERT INTO commune_private.host_plans (user_id, plan, status, store, product_id, period_ends_at, sandbox, event_at, last_event_id)
    VALUES (p_user, 'standard', p_status, 'APP_STORE', 'test', now() + p_ends, p_sandbox, now(), 'seed-' || p_user)
    ON CONFLICT (user_id) DO UPDATE SET status = excluded.status, period_ends_at = excluded.period_ends_at;
END;
$$;
CREATE FUNCTION pg_temp.details(p_user text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT commune_private.plan_notice_details(id) FROM commune_private.plan_notices WHERE user_id = p_user ORDER BY due_at DESC LIMIT 1;
$$;
CREATE FUNCTION pg_temp.expect(p_what text, p_ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'Not so: %', p_what; END IF; END;
$$;

-- The notices about plans under someone's bell, newest first.
CREATE FUNCTION pg_temp.bell(p_user text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT coalesce(jsonb_agg(x ORDER BY x->>'detail'), '[]') FROM public.commune_members m
    CROSS JOIN LATERAL jsonb_array_elements(commune_private.snapshot_notifications(m.commune_id, m.user_id)) x
    WHERE m.user_id = p_user AND m.active;
$$;

INSERT INTO neon_auth."user" (id, name, email, "emailVerified")
  SELECT 'notice-' || n, initcap(n), n || '@notice.test', n <> 'unsure' FROM unnest(ARRAY['due', 'early', 'later', 'paying', 'leaving', 'sandbox', 'unsure', 'bounces', 'newhost', 'nobody', 'member1']) n;

DO $$
DECLARE v jsonb; v_home uuid; v_second uuid; v_role text;
BEGIN
  PERFORM pg_temp.expect('released switched off', NOT (SELECT remind_hosts FROM commune_private.plan_settings));
  FOREACH v_role IN ARRAY ARRAY['authenticated', 'anonymous'] LOOP
    PERFORM pg_temp.expect(v_role || ' is kept out', NOT has_table_privilege(v_role, 'commune_private.plan_notices', 'SELECT, INSERT, UPDATE, DELETE')
      AND NOT has_function_privilege(v_role, 'commune_private.queue_plan_notices()', 'EXECUTE')
      AND NOT has_function_privilege(v_role, 'commune_private.plan_notice_details(uuid)', 'EXECUTE'));
  END LOOP;

  PERFORM set_config('request.jwt.claims', '{"sub":"notice-due","role":"authenticated"}', true);
  v_home := public.create_commune('Due house', 'household', 'GBP');
  PERFORM public.create_commune('Due trip', 'trip', 'GBP');
  UPDATE public.communes SET created_at = now() - interval '1 day' WHERE id = v_home;
  INSERT INTO public.commune_members (commune_id, user_id, role) VALUES (v_home, 'notice-member1', 'member');
  PERFORM pg_temp.plan('notice-due', 'trial', '49 hours');
  PERFORM pg_temp.plan('notice-early', 'trial', '55 hours');
  PERFORM pg_temp.plan('notice-later', 'trial', '7 days');
  PERFORM pg_temp.plan('notice-paying', 'active', '49 hours');
  PERFORM pg_temp.plan('notice-leaving', 'ending', '49 hours');
  PERFORM pg_temp.plan('notice-sandbox', 'trial', '49 hours', true);
  PERFORM pg_temp.plan('notice-unsure', 'trial', '50 hours');
  PERFORM pg_temp.plan('notice-bounces', 'trial', '50 hours');
  INSERT INTO public.email_suppressions (email, reason, provider_event_id) VALUES ('bounces@notice.test', 'bounce', 'evt-notice');

  PERFORM pg_temp.expect('off queues nobody', commune_private.queue_plan_notices() = 0 AND pg_temp.bell('notice-due') = '[]' AND NOT EXISTS (SELECT 1 FROM commune_private.plan_notices));
  UPDATE commune_private.plan_settings SET remind_hosts = true;
  PERFORM pg_temp.expect('three free weeks are nearly over', commune_private.queue_plan_notices() = 3);
  PERFORM pg_temp.expect('and only those', (SELECT array_agg(user_id ORDER BY user_id) FROM commune_private.plan_notices)
    = ARRAY['notice-bounces', 'notice-due', 'notice-unsure']);
  PERFORM pg_temp.expect('once each', commune_private.queue_plan_notices() = 0);

  v := pg_temp.bell('notice-due');
  PERFORM pg_temp.expect('one under the bell, in the first commune: ' || v::text, jsonb_array_length(v) = 1
    AND v->0->>'kind' = 'trial-ending' AND (v->0->>'communeId')::uuid = v_home AND v->0->>'title' = 'Your free week' AND v->0->>'readAt' IS NULL
    AND v->0->>'senderUserId' = 'notice-due' AND v->0->>'sourceId' IS NOT NULL
    AND v->0->>'detail' = 'Ends on ' || to_char((now() + interval '49 hours') AT TIME ZONE 'Europe/London', 'Dy FMDD Mon'));
  PERFORM pg_temp.expect('counted as unread', commune_private.unread_notice_count(v_home, 'notice-due') = 1);
  PERFORM pg_temp.expect('nobody else sees it', pg_temp.bell('notice-member1') = '[]');
  UPDATE public.commune_members SET active = false, left_at = now() WHERE user_id = 'notice-due' AND commune_id <> v_home;

  v := pg_temp.details('notice-due');
  PERFORM pg_temp.expect('says what is charged: ' || v::text, v->>'email' = 'due@notice.test' AND v->>'plan' = 'standard' AND v->>'store' = 'APP_STORE'
    AND v->>'currency' = 'GBP' AND (v->>'dueAt')::timestamptz = now() + interval '49 hours');
  PERFORM pg_temp.expect('an unconfirmed address is still told of a payment', pg_temp.details('notice-unsure') IS NOT NULL);
  PERFORM pg_temp.expect('a bouncing address is left alone', pg_temp.details('notice-bounces') IS NULL);

  -- Turning reminder emails off is about other people's nudges.
  INSERT INTO public.notification_preferences (user_id, email_reminders) VALUES ('notice-due', false);
  PERFORM pg_temp.expect('reminder emails off', pg_temp.details('notice-due') IS NOT NULL);
  -- Cancelled, already paying, switched off: no longer true.
  PERFORM pg_temp.plan('notice-due', 'ending', '49 hours');
  PERFORM pg_temp.expect('cancelled', pg_temp.details('notice-due') IS NULL);
  PERFORM pg_temp.plan('notice-due', 'active', '30 days');
  PERFORM pg_temp.expect('paying', pg_temp.details('notice-due') IS NULL);
  PERFORM pg_temp.plan('notice-due', 'trial', '49 hours');
  UPDATE commune_private.plan_settings SET remind_hosts = false;
  PERFORM pg_temp.expect('switched off', pg_temp.details('notice-due') IS NULL);
  UPDATE commune_private.plan_settings SET remind_hosts = true;
  -- A longer free week: the old notice is dropped, and its new date gets one.
  PERFORM pg_temp.plan('notice-due', 'trial', '4 days');
  PERFORM pg_temp.expect('extended', pg_temp.details('notice-due') IS NULL AND commune_private.queue_plan_notices() = 0);
  PERFORM pg_temp.plan('notice-due', 'trial', '53 hours');
  PERFORM pg_temp.expect('the new date', commune_private.queue_plan_notices() = 1 AND pg_temp.details('notice-due') IS NOT NULL);

  -- The pause. A new host with two communes, a paying host, and a member.
  PERFORM set_config('request.jwt.claims', '{"sub":"notice-newhost","role":"authenticated"}', true);
  v_home := public.create_commune('Park Street', 'household', 'GBP');
  v_second := public.create_commune('Lisbon', 'trip', 'GBP');
  UPDATE public.communes SET created_at = now() - interval '1 day' WHERE id = v_home;
  INSERT INTO public.commune_members (commune_id, user_id, role) VALUES (v_home, 'notice-member1', 'member');
  PERFORM set_config('request.jwt.claims', '{"sub":"notice-paying","role":"authenticated"}', true);
  PERFORM public.create_commune('Paid for', 'household', 'GBP');
  PERFORM pg_temp.expect('no pause planned', commune_private.queue_plan_notices() = 0);
  UPDATE commune_private.plan_settings SET pause_from = now() + interval '7 days';
  PERFORM pg_temp.expect('a pause a week off', commune_private.queue_plan_notices() = 0);
  UPDATE commune_private.plan_settings SET pause_from = now() + interval '50 hours';
  PERFORM pg_temp.expect('one host to warn', commune_private.queue_plan_notices() = 1 AND commune_private.queue_plan_notices() = 0);
  v := pg_temp.details('notice-newhost');
  PERFORM pg_temp.expect('names both: ' || v::text, v->>'kind' = 'pausing' AND v->'communes' = '["Park Street", "Lisbon"]');
  v := pg_temp.bell('notice-newhost');
  PERFORM pg_temp.expect('one under the bell in each: ' || v::text, jsonb_array_length(v) = 2 AND v->0->>'kind' = 'commune-pausing'
    AND v->0->>'title' = 'Pick a plan' AND v->0->>'detail' ~ '^Pauses on [A-Z][a-z]{2} [0-9]{1,2} [A-Z][a-z]{2}$' AND pg_temp.bell('notice-member1') = '[]');
  -- Standard covers the first, so only the second still pauses.
  PERFORM pg_temp.plan('notice-newhost', 'active', '20 days');
  PERFORM pg_temp.expect('names the one left', pg_temp.details('notice-newhost')->'communes' = '["Lisbon"]');
  PERFORM pg_temp.expect('and only that one stays under the bell', commune_private.queue_plan_notices() = 0
    AND jsonb_array_length(pg_temp.bell('notice-newhost')) = 1 AND (pg_temp.bell('notice-newhost')->0->>'communeId')::uuid = v_second);
  UPDATE commune_private.plan_settings SET pause_from = NULL;
  PERFORM pg_temp.expect('a pause called off', commune_private.queue_plan_notices() = 0 AND pg_temp.bell('notice-newhost') = '[]');
  UPDATE commune_private.plan_settings SET pause_from = now() + interval '50 hours';
  UPDATE public.commune_members SET active = false, left_at = now() WHERE commune_id = v_second;
  PERFORM pg_temp.expect('nothing left to pause', pg_temp.details('notice-newhost') IS NULL);

  -- Tidied a month after the date.
  UPDATE commune_private.plan_notices SET due_at = now() - interval '31 days' WHERE user_id = 'notice-bounces';
  PERFORM pg_temp.expect('tidied', (commune_private.prune_delivery_records()->>'planNotices')::integer = 1);
END;
$$;
ROLLBACK;
