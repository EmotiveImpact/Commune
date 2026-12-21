-- Paid plans (Standard, Pro, Collective), bought in the phone app through the
-- App Store or Google Play, or on the web, and reported here by RevenueCat.
--
-- Commune never takes the payment itself: the store does, RevenueCat checks
-- the receipt, and its webhook tells the email worker, which records the event
-- with commune_private.record_store_event. Clients cannot write any of this.
--
-- Who pays: the host. A plan belongs to the account that bought it (RevenueCat's
-- App User ID is the Neon Auth user id) and covers the communes that account
-- started, oldest first, up to the plan's number of communes. People who join
-- a covered commune pay nothing and never see plans.
--
-- One free week per host (Edem, 8 Nov 2026): the App Store and Google Play give
-- one free week per store account. Commune also remembers, by a hash of the
-- host's normalised email address, that a week was used, so a second account
-- or another phone is offered the plans without one (public.my_plan's
-- trialUsed). The hash outlives the account, and holds no address.
--
-- Nothing is locked here yet: commune_plan only reports. Turning a lapsed
-- commune read-only is a later change, once the stores are set up.
--
-- Numbered 0049 because 0045 to 0047 are taken on other branches and 0048 is
-- short join codes. Local only, like 0015 onwards.
BEGIN;

-- Every event RevenueCat sends, once. A retried delivery is recognised by id.
CREATE TABLE commune_private.store_events (
  event_id text PRIMARY KEY CHECK (length(event_id) BETWEEN 1 AND 200),
  type text NOT NULL CHECK (length(type) BETWEEN 1 AND 64),
  app_user_id text NOT NULL CHECK (length(app_user_id) BETWEEN 1 AND 200),
  sandbox boolean NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('applied', 'stale', 'ignored')),
  received_at timestamptz NOT NULL DEFAULT now(),
  event jsonb NOT NULL
);

-- Each host's plan as the latest store event left it.
CREATE TABLE commune_private.host_plans (
  user_id text PRIMARY KEY,
  plan text NOT NULL CHECK (plan IN ('standard', 'pro', 'collective')),
  status text NOT NULL CHECK (status IN ('trial', 'active', 'ending', 'billing_issue', 'lapsed')),
  store text NOT NULL CHECK (length(store) BETWEEN 1 AND 40),
  product_id text NOT NULL CHECK (length(product_id) BETWEEN 1 AND 200),
  -- When the trial, the paid month or the plan itself ends.
  period_ends_at timestamptz,
  sandbox boolean NOT NULL,
  -- The store's time for the event that set this row; older ones are stale.
  event_at timestamptz NOT NULL,
  last_event_id text NOT NULL REFERENCES commune_private.store_events (event_id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- One free week per host, remembered by a hash of the normalised address.
CREATE TABLE commune_private.trial_claims (
  email_hash text PRIMARY KEY CHECK (email_hash ~ '^[0-9a-f]{64}$'),
  claimed_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON commune_private.store_events, commune_private.host_plans, commune_private.trial_claims FROM PUBLIC;

-- The same mailbox however it is written: case, spaces, a +tag, and for
-- Gmail the dots in the name and googlemail.com.
CREATE FUNCTION commune_private.normalised_email(p_email text)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_name text;
  v_domain text;
BEGIN
  IF v_email !~ '^[^@\s]+@[^@\s]+$' THEN RETURN NULL; END IF;
  v_name := split_part(v_email, '@', 1);
  v_domain := split_part(v_email, '@', 2);
  v_name := split_part(v_name, '+', 1);
  IF v_domain IN ('gmail.com', 'googlemail.com') THEN
    v_name := replace(v_name, '.', '');
    v_domain := 'gmail.com';
  END IF;
  IF v_name = '' THEN RETURN NULL; END IF;
  RETURN v_name || '@' || v_domain;
END;
$$;

CREATE FUNCTION commune_private.email_hash(p_email text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT encode(sha256(convert_to('commune-trial:' || commune_private.normalised_email(p_email), 'UTF8')), 'hex')
  WHERE commune_private.normalised_email(p_email) IS NOT NULL;
$$;

-- Whether a host's plan covers communes now. A payment problem is still
-- covered while the store retries; a day's grace covers a late webhook.
CREATE FUNCTION commune_private.plan_covers(p_status text, p_ends timestamptz)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT p_status = 'billing_issue'
    OR (p_status IN ('trial', 'active', 'ending') AND (p_ends IS NULL OR p_ends > now() - interval '1 day'));
$$;

CREATE FUNCTION commune_private.plan_limits(p_plan text)
RETURNS TABLE (communes integer, people integer) LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE p_plan WHEN 'standard' THEN 1 WHEN 'pro' THEN 3 WHEN 'collective' THEN 10 END,
         CASE p_plan WHEN 'standard' THEN 8 WHEN 'pro' THEN 15 WHEN 'collective' THEN 20 END;
$$;

-- Records one RevenueCat webhook event and updates the host's plan.
-- Returns 'applied', 'duplicate', 'stale' or 'ignored'. Only the worker's
-- database login (the owner) can call it.
CREATE FUNCTION commune_private.record_store_event(p_event jsonb)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_id text := p_event ->> 'id';
  v_type text := p_event ->> 'type';
  v_user text := p_event ->> 'app_user_id';
  v_sandbox boolean := coalesce(p_event ->> 'environment', '') = 'SANDBOX';
  v_product text := coalesce(nullif(p_event ->> 'new_product_id', ''), p_event ->> 'product_id');
  v_at timestamptz;
  v_ends timestamptz;
  v_plan text;
  v_status text;
  v_email text;
  v_outcome text;
BEGIN
  IF v_id IS NULL OR v_type IS NULL OR v_user IS NULL OR length(v_id) > 200 OR length(v_type) > 64 OR length(v_user) > 200 THEN
    RAISE EXCEPTION 'Not a store event' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM commune_private.store_events WHERE event_id = v_id) THEN
    RETURN 'duplicate';
  END IF;

  v_at := to_timestamp(coalesce((p_event ->> 'event_timestamp_ms')::numeric, extract(epoch FROM now()) * 1000) / 1000);
  v_ends := CASE WHEN p_event ->> 'expiration_at_ms' ~ '^[0-9]{1,15}$'
    THEN to_timestamp((p_event ->> 'expiration_at_ms')::numeric / 1000) END;
  -- The best of Commune's entitlements the event names, else its product.
  SELECT x.p INTO v_plan FROM (VALUES ('collective', 1), ('pro', 2), ('standard', 3)) x(p, rank)
    WHERE (p_event -> 'entitlement_ids') ? x.p
       OR coalesce(v_product, '') LIKE 'commune_' || x.p || '_%'
    ORDER BY x.rank LIMIT 1;

  v_status := CASE
    WHEN v_type IN ('INITIAL_PURCHASE', 'RENEWAL', 'UNCANCELLATION', 'SUBSCRIPTION_EXTENDED', 'REFUND_REVERSED', 'TEMPORARY_ENTITLEMENT_GRANT')
      THEN CASE WHEN p_event ->> 'period_type' = 'TRIAL' THEN 'trial' ELSE 'active' END
    WHEN v_type = 'CANCELLATION' THEN CASE WHEN v_ends IS NOT NULL AND v_ends <= now() THEN 'lapsed' ELSE 'ending' END
    WHEN v_type = 'BILLING_ISSUE' THEN 'billing_issue'
    WHEN v_type = 'EXPIRATION' THEN 'lapsed'
  END;
  -- Only Commune's plans, for an account id (not an anonymous store id).
  IF v_status IS NULL OR v_plan IS NULL OR v_user !~ '^[A-Za-z0-9_-]{8,64}$' THEN
    v_outcome := 'ignored';
  ELSIF EXISTS (SELECT 1 FROM commune_private.host_plans WHERE user_id = v_user AND event_at > v_at) THEN
    v_outcome := 'stale';
  ELSE
    v_outcome := 'applied';
  END IF;

  INSERT INTO commune_private.store_events (event_id, type, app_user_id, sandbox, outcome, event)
    VALUES (v_id, v_type, v_user, v_sandbox, v_outcome, p_event)
    ON CONFLICT (event_id) DO NOTHING;
  IF NOT FOUND THEN RETURN 'duplicate'; END IF;
  IF v_outcome <> 'applied' THEN RETURN v_outcome; END IF;

  INSERT INTO commune_private.host_plans AS h (user_id, plan, status, store, product_id, period_ends_at, sandbox, event_at, last_event_id)
    VALUES (v_user, v_plan, v_status, coalesce(nullif(p_event ->> 'store', ''), 'UNKNOWN'), coalesce(v_product, v_plan), v_ends, v_sandbox, v_at, v_id)
    ON CONFLICT (user_id) DO UPDATE SET plan = excluded.plan, status = excluded.status, store = excluded.store,
      product_id = excluded.product_id, period_ends_at = excluded.period_ends_at, sandbox = excluded.sandbox,
      event_at = excluded.event_at, last_event_id = excluded.last_event_id, updated_at = now();

  -- A free week, once started, is used for good.
  IF v_status = 'trial' THEN
    SELECT a.email INTO v_email FROM commune_private.accounts(ARRAY[v_user]) a;
    IF commune_private.email_hash(v_email) IS NOT NULL THEN
      INSERT INTO commune_private.trial_claims (email_hash) VALUES (commune_private.email_hash(v_email))
        ON CONFLICT (email_hash) DO NOTHING;
    END IF;
  END IF;
  RETURN 'applied';
END;
$$;

-- The caller's own plan, and whether their free week is used.
CREATE FUNCTION public.my_plan()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_plan commune_private.host_plans;
  v_email text;
BEGIN
  SELECT * INTO v_plan FROM commune_private.host_plans WHERE user_id = v_actor;
  SELECT a.email INTO v_email FROM commune_private.accounts(ARRAY[v_actor]) a;
  RETURN jsonb_build_object(
    'plan', v_plan.plan,
    'status', coalesce(CASE WHEN v_plan.user_id IS NOT NULL AND NOT commune_private.plan_covers(v_plan.status, v_plan.period_ends_at)
      THEN 'lapsed' ELSE v_plan.status END, 'none'),
    'endsAt', v_plan.period_ends_at,
    'store', v_plan.store,
    'trialUsed', v_plan.user_id IS NOT NULL
      OR EXISTS (SELECT 1 FROM commune_private.trial_claims c WHERE c.email_hash = commune_private.email_hash(v_email)));
END;
$$;

-- For any member: whose plan covers the commune, and how full it is.
CREATE FUNCTION public.commune_plan(p_commune_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_host text;
  v_plan commune_private.host_plans;
  v_rank integer;
  v_limits record;
  v_people integer;
  v_covers boolean;
BEGIN
  IF NOT public.is_commune_member(p_commune_id) THEN
    RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501';
  END IF;
  SELECT created_by INTO v_host FROM public.communes WHERE id = p_commune_id;
  SELECT * INTO v_plan FROM commune_private.host_plans WHERE user_id = v_host;
  SELECT n INTO v_rank FROM (SELECT c.id, row_number() OVER (ORDER BY c.created_at, c.id) n
    FROM public.communes c WHERE c.created_by = v_host) x WHERE x.id = p_commune_id;
  SELECT * INTO v_limits FROM commune_private.plan_limits(v_plan.plan);
  SELECT count(*) INTO v_people FROM public.commune_members WHERE commune_id = p_commune_id AND active;
  v_covers := v_plan.user_id IS NOT NULL AND commune_private.plan_covers(v_plan.status, v_plan.period_ends_at)
    AND v_rank <= v_limits.communes;
  RETURN jsonb_build_object(
    'hostUserId', v_host,
    'hostName', commune_private.member_name(v_host),
    'youAreHost', v_host = commune_private.data_api_user_id(),
    'plan', v_plan.plan,
    'status', coalesce(CASE WHEN v_plan.user_id IS NOT NULL AND NOT commune_private.plan_covers(v_plan.status, v_plan.period_ends_at)
      THEN 'lapsed' ELSE v_plan.status END, 'none'),
    'endsAt', v_plan.period_ends_at,
    'covered', coalesce(v_covers, false),
    'people', v_people,
    'peopleLimit', v_limits.people,
    'communeLimit', v_limits.communes);
END;
$$;

REVOKE ALL ON FUNCTION commune_private.normalised_email(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION commune_private.email_hash(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION commune_private.plan_covers(text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION commune_private.plan_limits(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION commune_private.record_store_event(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.my_plan() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.my_plan() TO authenticated;
REVOKE ALL ON FUNCTION public.commune_plan(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.commune_plan(uuid) TO authenticated;

COMMIT;
