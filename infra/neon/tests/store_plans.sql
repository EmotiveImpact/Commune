-- Run only in an empty disposable local DB after local_auth_stub.sql and
-- every migration through 0052. Store events are recorded as the owner (the
-- email worker's login); plans are read as authenticated callers.
BEGIN;

DO $$
DECLARE
  v_home uuid;
  v_second uuid;
BEGIN
  INSERT INTO neon_auth."user" (id, name, email, "emailVerified")
    VALUES ('plan-host-0001', 'Hana', 'Hana.Host+commune@GoogleMail.com', true),
           ('plan-mate-0002', 'Mo', 'mo@plans.test', true),
           ('plan-twin-0003', 'Hana again', 'hanahost@gmail.com', true),
           ('plan-new-00004', 'Nia', 'nia@plans.test', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'plan-host-0001', 'role', 'authenticated')::text, true);
  v_home := public.create_commune('Plan home', 'household', 'GBP');
  v_second := public.create_commune('Plan trip', 'household', 'GBP');
  -- Made in one transaction they share a time; the trip came second.
  UPDATE public.communes SET created_at = created_at + interval '1 minute' WHERE id = v_second;
  INSERT INTO public.commune_members (commune_id, user_id, role) VALUES (v_home, 'plan-mate-0002', 'member');
  PERFORM set_config('test.home', v_home::text, true);
  PERFORM set_config('test.second', v_second::text, true);
END;
$$;

-- Normalising: the same mailbox, however it is written.
DO $$
BEGIN
  IF commune_private.normalised_email(' Hana.Host+commune@GoogleMail.com ') <> 'hanahost@gmail.com'
    OR commune_private.normalised_email('a.b+x@example.com') <> 'a.b@example.com'
    OR commune_private.normalised_email('not an address') IS NOT NULL THEN
    RAISE EXCEPTION 'Addresses were not normalised';
  END IF;
  IF commune_private.email_hash('HANAHOST@gmail.com') <> commune_private.email_hash('hana.host+x@googlemail.com') THEN
    RAISE EXCEPTION 'The same mailbox gave two hashes';
  END IF;
END;
$$;

-- Before any event: nothing to report, and nobody is covered.
SET ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', 'plan-host-0001', 'role', 'authenticated')::text, true);
DO $$
DECLARE v jsonb := public.my_plan();
BEGIN
  IF v->>'status' <> 'none' OR (v->>'trialUsed')::boolean THEN RAISE EXCEPTION 'Expected no plan yet: %', v; END IF;
  v := public.commune_plan(current_setting('test.home')::uuid);
  IF (v->>'covered')::boolean OR NOT (v->>'youAreHost')::boolean OR v->>'hostName' <> 'Hana' THEN RAISE EXCEPTION 'Unexpected commune plan: %', v; END IF;
END;
$$;

-- Clients cannot record store events or read the tables.
DO $$
BEGIN
  BEGIN
    PERFORM commune_private.record_store_event('{"id":"x","type":"TEST","app_user_id":"plan-host-0001"}');
    RAISE EXCEPTION 'A client recorded a store event';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM 1 FROM commune_private.host_plans;
    RAISE EXCEPTION 'A client read host plans';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;
RESET ROLE;

-- The free week starts: Standard, in trial, for seven days.
DO $$
DECLARE
  v_now bigint := (extract(epoch FROM now()) * 1000)::bigint;
  v text;
BEGIN
  v := commune_private.record_store_event(jsonb_build_object('id', 'evt-1', 'type', 'INITIAL_PURCHASE', 'app_user_id', 'plan-host-0001',
    'product_id', 'commune_standard_monthly', 'entitlement_ids', jsonb_build_array('standard'), 'period_type', 'TRIAL',
    'event_timestamp_ms', v_now - 1000, 'expiration_at_ms', v_now + 7 * 86400000, 'environment', 'SANDBOX', 'store', 'APP_STORE'));
  IF v <> 'applied' THEN RAISE EXCEPTION 'First event was %', v; END IF;
  -- A retried delivery changes nothing.
  v := commune_private.record_store_event(jsonb_build_object('id', 'evt-1', 'type', 'EXPIRATION', 'app_user_id', 'plan-host-0001',
    'product_id', 'commune_standard_monthly', 'event_timestamp_ms', v_now));
  IF v <> 'duplicate' THEN RAISE EXCEPTION 'Retried event was %', v; END IF;
  -- Events for other apps' products, and anonymous store ids, are kept but change nothing.
  v := commune_private.record_store_event(jsonb_build_object('id', 'evt-other', 'type', 'INITIAL_PURCHASE', 'app_user_id', 'plan-mate-0002',
    'product_id', 'someone_elses_product', 'event_timestamp_ms', v_now));
  IF v <> 'ignored' THEN RAISE EXCEPTION 'Foreign product was %', v; END IF;
  v := commune_private.record_store_event(jsonb_build_object('id', 'evt-anon', 'type', 'INITIAL_PURCHASE', 'app_user_id', '$RCAnonymousID:abc',
    'product_id', 'commune_pro_monthly', 'event_timestamp_ms', v_now));
  IF v <> 'ignored' THEN RAISE EXCEPTION 'Anonymous id was %', v; END IF;
  IF (SELECT count(*) FROM commune_private.host_plans) <> 1 OR (SELECT count(*) FROM commune_private.store_events) <> 3 THEN
    RAISE EXCEPTION 'Unexpected rows after the first events';
  END IF;
END;
$$;

SET ROLE authenticated;
DO $$
DECLARE v jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'plan-host-0001', 'role', 'authenticated')::text, true);
  v := public.my_plan();
  IF v->>'plan' <> 'standard' OR v->>'status' <> 'trial' OR NOT (v->>'trialUsed')::boolean THEN RAISE EXCEPTION 'Host plan: %', v; END IF;
  -- Standard covers one commune: the first one Hana started.
  IF NOT (public.commune_plan(current_setting('test.home')::uuid)->>'covered')::boolean THEN RAISE EXCEPTION 'First commune not covered'; END IF;
  IF (public.commune_plan(current_setting('test.second')::uuid)->>'covered')::boolean THEN RAISE EXCEPTION 'Standard covered two communes'; END IF;

  -- A housemate sees the host's plan; they never had a week of their own.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'plan-mate-0002', 'role', 'authenticated')::text, true);
  v := public.commune_plan(current_setting('test.home')::uuid);
  IF NOT (v->>'covered')::boolean OR (v->>'youAreHost')::boolean OR (v->>'people')::int <> 2 OR (v->>'peopleLimit')::int <> 8 THEN
    RAISE EXCEPTION 'Housemate view: %', v;
  END IF;
  IF (public.my_plan()->>'trialUsed')::boolean THEN RAISE EXCEPTION 'A housemate lost their own week'; END IF;
  -- Not a member of the second commune: refused.
  BEGIN
    PERFORM public.commune_plan(current_setting('test.second')::uuid);
    RAISE EXCEPTION 'A non-member read a commune plan';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- The same Gmail mailbox on a second account has no free week left.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'plan-twin-0003', 'role', 'authenticated')::text, true);
  IF NOT (public.my_plan()->>'trialUsed')::boolean THEN RAISE EXCEPTION 'Second account got another free week'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'plan-new-00004', 'role', 'authenticated')::text, true);
  IF (public.my_plan()->>'trialUsed')::boolean THEN RAISE EXCEPTION 'A new host had no free week'; END IF;
END;
$$;
RESET ROLE;

-- Upgrade to Pro, then an older event arrives late, then the plan ends.
DO $$
DECLARE
  v_now bigint := (extract(epoch FROM now()) * 1000)::bigint;
  v text;
BEGIN
  v := commune_private.record_store_event(jsonb_build_object('id', 'evt-2', 'type', 'RENEWAL', 'app_user_id', 'plan-host-0001',
    'product_id', 'commune_pro_monthly', 'entitlement_ids', jsonb_build_array('pro'), 'period_type', 'NORMAL',
    'event_timestamp_ms', v_now, 'expiration_at_ms', v_now + 30 * 86400000::bigint, 'environment', 'PRODUCTION', 'store', 'APP_STORE'));
  IF v <> 'applied' THEN RAISE EXCEPTION 'Renewal was %', v; END IF;
  v := commune_private.record_store_event(jsonb_build_object('id', 'evt-late', 'type', 'CANCELLATION', 'app_user_id', 'plan-host-0001',
    'product_id', 'commune_standard_monthly', 'event_timestamp_ms', v_now - 500, 'expiration_at_ms', v_now + 86400000));
  IF v <> 'stale' THEN RAISE EXCEPTION 'Late event was %', v; END IF;
  IF (SELECT plan || '/' || status FROM commune_private.host_plans WHERE user_id = 'plan-host-0001') <> 'pro/active' THEN
    RAISE EXCEPTION 'Late event changed the plan';
  END IF;
END;
$$;

SET ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', 'plan-host-0001', 'role', 'authenticated')::text, true);
DO $$
BEGIN
  IF NOT (public.commune_plan(current_setting('test.second')::uuid)->>'covered')::boolean THEN RAISE EXCEPTION 'Pro did not cover the second commune'; END IF;
END;
$$;
RESET ROLE;

-- Pooled people (0052). Limits are one total per plan, shared by the communes
-- it covers; someone in two of them counts twice, and a past member not at all.
DO $$
DECLARE v text;
BEGIN
  SELECT string_agg(p || ' ' || l.communes || '/' || l.people, ', ' ORDER BY n) INTO v
  FROM unnest(ARRAY['standard', 'pro', 'collective']) WITH ORDINALITY u (p, n), commune_private.plan_limits(p) l;
  IF v <> 'standard 1/8, pro 3/30, collective 5/100' THEN RAISE EXCEPTION 'Plan limits: %', v; END IF;
END;
$$;
DO $$
DECLARE
  v_id uuid;
  i integer;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'plan-host-0001', 'role', 'authenticated')::text, true);
  FOR i IN 3..4 LOOP
    v_id := public.create_commune('Plan extra ' || i, 'household', 'GBP');
    UPDATE public.communes SET created_at = created_at + make_interval(mins => i) WHERE id = v_id;
    PERFORM set_config('test.extra' || i, v_id::text, true);
  END LOOP;
  INSERT INTO public.commune_members (commune_id, user_id, role, active) VALUES
    (current_setting('test.second')::uuid, 'plan-mate-0002', 'member', true),
    (current_setting('test.second')::uuid, 'plan-new-00004', 'member', false),
    (current_setting('test.extra4')::uuid, 'plan-twin-0003', 'member', true);
END;
$$;

SET ROLE authenticated;
DO $$
DECLARE v jsonb;
BEGIN
  -- Home has Hana and Mo, the trip Hana and Mo, the third Hana: five places.
  -- The fourth commune is past Pro's three, so its two people are not in it.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'plan-host-0001', 'role', 'authenticated')::text, true);
  v := public.commune_plan(current_setting('test.home')::uuid);
  IF (v->>'people')::int <> 2 OR (v->>'peopleUsed')::int <> 5 OR (v->>'peopleLimit')::int <> 30 OR (v->>'communeLimit')::int <> 3 THEN
    RAISE EXCEPTION 'Host view of the pool: %', v;
  END IF;
  v := public.commune_plan(current_setting('test.extra4')::uuid);
  IF (v->>'covered')::boolean OR (v->>'peopleUsed')::int <> 5 THEN RAISE EXCEPTION 'A fourth commune on Pro: %', v; END IF;

  -- Mo sees this home's own count and nothing about the host's other communes.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'plan-mate-0002', 'role', 'authenticated')::text, true);
  v := public.commune_plan(current_setting('test.home')::uuid);
  IF NOT v ? 'peopleUsed' OR v->>'peopleUsed' IS NOT NULL OR (v->>'people')::int <> 2 THEN
    RAISE EXCEPTION 'A member was told about other communes: %', v;
  END IF;
  -- A former member is not a member.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'plan-new-00004', 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.commune_plan(current_setting('test.second')::uuid);
    RAISE EXCEPTION 'A former member read a commune plan';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;
RESET ROLE;

DO $$
DECLARE v_now bigint := (extract(epoch FROM now()) * 1000)::bigint;
BEGIN
  PERFORM commune_private.record_store_event(jsonb_build_object('id', 'evt-3', 'type', 'BILLING_ISSUE', 'app_user_id', 'plan-host-0001',
    'product_id', 'commune_pro_monthly', 'entitlement_ids', jsonb_build_array('pro'), 'event_timestamp_ms', v_now + 1000,
    'expiration_at_ms', v_now - 1000));
  IF (SELECT status FROM commune_private.host_plans WHERE user_id = 'plan-host-0001') <> 'billing_issue' THEN RAISE EXCEPTION 'No billing issue'; END IF;
  PERFORM commune_private.record_store_event(jsonb_build_object('id', 'evt-4', 'type', 'EXPIRATION', 'app_user_id', 'plan-host-0001',
    'product_id', 'commune_pro_monthly', 'entitlement_ids', jsonb_build_array('pro'), 'event_timestamp_ms', v_now + 2000,
    'expiration_at_ms', v_now - 1000));
END;
$$;

SET ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', 'plan-host-0001', 'role', 'authenticated')::text, true);
DO $$
DECLARE v jsonb := public.my_plan();
BEGIN
  IF v->>'status' <> 'lapsed' OR NOT (v->>'trialUsed')::boolean THEN RAISE EXCEPTION 'After expiry: %', v; END IF;
  IF (public.commune_plan(current_setting('test.home')::uuid)->>'covered')::boolean THEN RAISE EXCEPTION 'A lapsed plan still covers'; END IF;
  IF public.commune_plan(current_setting('test.home')::uuid)->>'peopleUsed' IS NOT NULL THEN RAISE EXCEPTION 'A lapsed plan still has a pool'; END IF;
END;
$$;
RESET ROLE;

ROLLBACK;
