-- Alerts on a phone, for what passes between a landlord and a home (0058):
-- residents hear about a notice, a visit or a repair, and the landlord's team
-- about an urgent repair or the answer to a visit.
--
-- The phone app registers its phone (keep_phone) once its owner allows alerts,
-- and takes it away on signing out (forget_phone). An alert is queued in the
-- same transaction as the thing it is about, one row for each phone, and
-- apps/reminder-worker sends it through Expo's push service. Someone with no
-- phone registered queues nothing, so until a phone app with alerts is out
-- these tables stay empty. The email and the notice in the app don't change.
--
-- Nobody is alerted about what they did themselves. An alert says no more than
-- the notice in the app does, and never who in a home sent or answered it.
--
-- Depends on 0057. Local only until it is released.
BEGIN;

CREATE TABLE commune_private.phones (
  -- The address Expo gives one installation of the app.
  token text PRIMARY KEY CHECK (token ~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,80}\]$'),
  user_id text NOT NULL,
  platform text NOT NULL CHECK (platform IN ('ios', 'android')),
  -- What its owner wants to hear about on it: 'home' as a resident, 'landlord' as one of the landlord's team.
  kinds text[] NOT NULL CHECK (kinds <@ ARRAY['home', 'landlord']),
  created_at timestamptz NOT NULL DEFAULT now(),
  seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX phones_user ON commune_private.phones (user_id);

CREATE TABLE commune_private.phone_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- A phone that is taken away takes its waiting alerts with it.
  token text NOT NULL REFERENCES commune_private.phones (token) ON DELETE CASCADE,
  title text NOT NULL,
  body text NOT NULL,
  -- The page a tap opens, and the commune it is about.
  opens text NOT NULL,
  commune_id uuid,
  urgent boolean NOT NULL DEFAULT false,
  queued_by text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  -- Expo's receipt, which says later whether Apple or Google took it.
  receipt_id text,
  receipt_checked_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX phone_alerts_waiting ON commune_private.phone_alerts (next_attempt_at) WHERE status IN ('pending', 'failed', 'sending');
CREATE INDEX phone_alerts_receipts ON commune_private.phone_alerts (updated_at) WHERE status = 'sent' AND receipt_checked_at IS NULL;
CREATE INDEX phone_alerts_token ON commune_private.phone_alerts (token);

REVOKE ALL ON commune_private.phones, commune_private.phone_alerts FROM PUBLIC;

-- Called each time the app opens signed in, and when its owner changes what
-- they hear about. The same phone signed in to another account moves to it.
CREATE FUNCTION public.keep_phone(p_token text, p_platform text, p_kinds text[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_user text := commune_private.data_api_user_id();
BEGIN
  IF p_token IS NULL OR p_token !~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,80}\]$' OR p_platform IS NULL OR p_platform NOT IN ('ios', 'android')
    OR p_kinds IS NULL OR array_position(p_kinds, NULL) IS NOT NULL OR NOT p_kinds <@ ARRAY['home', 'landlord'] THEN
    RAISE EXCEPTION 'This phone couldn''t be set up for alerts' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('phones:' || v_user, 0));
  -- An access token outlives a deleted account by some minutes.
  IF NOT EXISTS (SELECT 1 FROM commune_private.accounts(ARRAY[v_user])) THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  -- Whatever was waiting for the last person on this phone isn't for this one.
  DELETE FROM commune_private.phones WHERE token = p_token AND user_id <> v_user;
  INSERT INTO commune_private.phones (token, user_id, platform, kinds) VALUES (p_token, v_user, p_platform, ARRAY(SELECT DISTINCT unnest(p_kinds) ORDER BY 1))
    ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, kinds = EXCLUDED.kinds, seen_at = now();
  -- Ten phones is plenty for one person: the ones not opened for longest go.
  DELETE FROM commune_private.phones WHERE user_id = v_user AND token IN (
    SELECT token FROM commune_private.phones WHERE user_id = v_user ORDER BY (token = p_token) DESC, seen_at DESC, token OFFSET 10);
END;
$$;

CREATE FUNCTION public.forget_phone(p_token text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
  DELETE FROM commune_private.phones WHERE token = p_token AND user_id = commune_private.data_api_user_id() $$;

-- One alert for every phone of these people that wants this kind, except the
-- phones of whoever caused it.
CREATE FUNCTION commune_private.queue_phone_alerts(p_people text[], p_kind text, p_title text, p_body text, p_opens text, p_commune_id uuid, p_urgent boolean) RETURNS void
LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_actor text := nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub';
BEGIN
  INSERT INTO commune_private.phone_alerts (token, title, body, opens, commune_id, urgent, queued_by)
    SELECT token, left(p_title, 80), left(p_body, 180), p_opens, p_commune_id, p_urgent, v_actor FROM commune_private.phones
    WHERE user_id = ANY (p_people) AND user_id IS DISTINCT FROM v_actor AND p_kind = ANY (kinds);
END;
$$;

-- As in 0057, and an alert for what a resident would want to know when the app
-- is closed. A member who has said they don't live there isn't alerted.
CREATE OR REPLACE FUNCTION commune_private.notify_home(p_commune_id uuid, p_kind text, p_detail text) RETURNS void
LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $$
BEGIN
  INSERT INTO public.notifications (commune_id, recipient_user_id, actor_user_id, notice_kind, detail)
    SELECT m.commune_id, m.user_id, m.user_id, p_kind, left(p_detail, 240) FROM public.commune_members m WHERE m.commune_id = p_commune_id AND m.active;
  IF p_kind IN ('home_notice', 'home_visit', 'home_repair') THEN
    PERFORM commune_private.queue_phone_alerts(ARRAY(SELECT m.user_id FROM public.commune_members m WHERE m.commune_id = p_commune_id AND m.active
        AND NOT EXISTS (SELECT 1 FROM commune_private.home_not_residents n WHERE n.tenancy_id = commune_private.commune_tenancy(p_commune_id) AND n.user_id = m.user_id)), 'home',
      CASE p_kind WHEN 'home_notice' THEN coalesce('Notice from ' || (commune_private.commune_operator(p_commune_id)).name, 'Notice from your landlord')
        WHEN 'home_visit' THEN 'About a visit' ELSE 'About your repair' END, p_detail, '/your-home', p_commune_id, false);
  END IF;
END;
$$;

-- As in 0057, and an alert for the landlord's team when a home sends an urgent
-- repair or answers a visit. It goes to the roles that deal with each.
CREATE OR REPLACE FUNCTION commune_private.operator_note(p_operator_id uuid, p_actor text, p_kind text, p_home_id uuid DEFAULT NULL, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_home text;
BEGIN
  INSERT INTO commune_private.operator_log (operator_id, actor, kind, home_id, detail) VALUES (p_operator_id, p_actor, p_kind, p_home_id, left(p_detail, 240));
  IF p_kind IN ('repair_urgent', 'visit_yes', 'visit_other') THEN
    SELECT reference INTO v_home FROM commune_private.operator_homes WHERE id = p_home_id;
    PERFORM commune_private.queue_phone_alerts(
      ARRAY(SELECT s.user_id FROM commune_private.operator_staff s WHERE s.operator_id = p_operator_id AND s.active
        AND s.role = ANY (CASE p_kind WHEN 'repair_urgent' THEN ARRAY['owner', 'repairs'] ELSE ARRAY['owner', 'repairs', 'homes'] END)), 'landlord',
      CASE p_kind WHEN 'repair_urgent' THEN 'Urgent repair: ' || v_home WHEN 'visit_yes' THEN v_home || ' said yes to your visit' ELSE v_home || ' suggested another time' END,
      p_detail, CASE p_kind WHEN 'repair_urgent' THEN '/landlord/repairs' ELSE '/landlord/visits' END, NULL, p_kind = 'repair_urgent');
  END IF;
END;
$$;

DO $$
DECLARE v_name text;
BEGIN
  FOR v_name IN SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE (n.nspname = 'commune_private' AND p.proname IN ('queue_phone_alerts', 'notify_home', 'operator_note')) OR (n.nspname = 'public' AND p.proname IN ('keep_phone', 'forget_phone')) LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', v_name);
    IF v_name NOT LIKE 'commune_private.%' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', v_name); END IF;
  END LOOP;
END;
$$;

COMMIT;
