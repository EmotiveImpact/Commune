-- Tells a host by email, two days before, that
--   'trial_ending'  their free week is about to become a paid month; or
--   'pausing'       a commune of theirs that no plan covers is about to pause
--                   (0054's pause_from is coming, on the week payments open).
-- The app has promised the first since plans were built. SWITCHED OFF by this
-- migration; the owner turns it on, before the first free week can end:
--
--   UPDATE commune_private.plan_settings SET remind_hosts = true;
--
-- The email worker asks for due notices whenever it sweeps, which is at least
-- every six hours, and sends them (apps/reminder-worker/src/planNotices.ts).
-- Looking 54 hours ahead therefore gives every host 48 hours or more.
--
-- One notice per host for each date: a free week that is extended gets one for
-- its new date. Both are about the host's own plan and money, so turning
-- reminder emails off does not stop them; an address that bounces does.
-- Purchases made in a store's sandbox are test purchases and get none.
--
-- Local only until it is released. No client can reach any of this.
BEGIN;

ALTER TABLE commune_private.plan_settings ADD COLUMN remind_hosts boolean NOT NULL DEFAULT false;

CREATE TABLE commune_private.plan_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('trial_ending', 'pausing')),
  -- When the first payment is taken, or the pause starts.
  due_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'suppressed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  provider_message_id text,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, kind, due_at)
);
REVOKE ALL ON commune_private.plan_notices FROM PUBLIC;

-- Adds the notices that have come due. Returns how many. Safe to run at any
-- time and by two sweeps at once.
CREATE FUNCTION commune_private.queue_plan_notices()
RETURNS integer LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_settings commune_private.plan_settings;
  v_ahead constant interval := interval '54 hours';
  v_trials integer;
  v_pauses integer := 0;
BEGIN
  SELECT * INTO v_settings FROM commune_private.plan_settings;
  IF NOT v_settings.remind_hosts THEN RETURN 0; END IF;
  INSERT INTO commune_private.plan_notices (user_id, kind, due_at)
    SELECT h.user_id, 'trial_ending', h.period_ends_at FROM commune_private.host_plans h
    WHERE h.status = 'trial' AND NOT h.sandbox AND h.period_ends_at > now() AND h.period_ends_at <= now() + v_ahead
    ON CONFLICT (user_id, kind, due_at) DO NOTHING;
  GET DIAGNOSTICS v_trials = ROW_COUNT;
  IF v_settings.pause_from > now() AND v_settings.pause_from <= now() + v_ahead THEN
    INSERT INTO commune_private.plan_notices (user_id, kind, due_at)
      SELECT DISTINCT commune_private.commune_host(c.id), 'pausing', v_settings.pause_from FROM public.communes c
      WHERE commune_private.commune_host(c.id) IS NOT NULL AND commune_private.uncovered_reason(c.id) IS NOT NULL
      ON CONFLICT (user_id, kind, due_at) DO NOTHING;
    GET DIAGNOSTICS v_pauses = ROW_COUNT;
  END IF;
  RETURN v_trials + v_pauses;
END;
$$;

-- What a notice says, read again just before each try. Null when it should no
-- longer go: switched off, cancelled, paid for, a changed date, the date gone
-- by, or nowhere to send it. A person who hasn't confirmed their address is
-- still told about a payment, and nothing else.
CREATE FUNCTION commune_private.plan_notice_details(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
  v_notice commune_private.plan_notices;
  v_settings commune_private.plan_settings;
  v_account record;
  v_plan commune_private.host_plans;
  v_event jsonb;
  v_communes jsonb;
BEGIN
  SELECT * INTO v_notice FROM commune_private.plan_notices WHERE id = p_id;
  SELECT * INTO v_settings FROM commune_private.plan_settings;
  IF v_notice.id IS NULL OR NOT v_settings.remind_hosts OR v_notice.due_at <= now() THEN RETURN NULL; END IF;
  SELECT * INTO v_account FROM commune_private.accounts(ARRAY[v_notice.user_id]);
  IF v_account.email IS NULL OR EXISTS (SELECT 1 FROM public.email_suppressions x WHERE x.email = lower(v_account.email)) THEN RETURN NULL; END IF;

  IF v_notice.kind = 'trial_ending' THEN
    SELECT * INTO v_plan FROM commune_private.host_plans WHERE user_id = v_notice.user_id;
    IF v_plan.status IS DISTINCT FROM 'trial' OR v_plan.sandbox OR v_plan.period_ends_at IS DISTINCT FROM v_notice.due_at THEN RETURN NULL; END IF;
    SELECT e.event INTO v_event FROM commune_private.store_events e WHERE e.event_id = v_plan.last_event_id;
    RETURN jsonb_build_object('kind', v_notice.kind, 'email', v_account.email, 'name', v_account.name, 'dueAt', v_notice.due_at,
      'plan', v_plan.plan, 'store', v_plan.store, 'currency', v_event ->> 'currency', 'country', v_event ->> 'country_code');
  END IF;

  IF v_settings.pause_from IS DISTINCT FROM v_notice.due_at OR v_account."emailVerified" IS NOT TRUE THEN RETURN NULL; END IF;
  SELECT jsonb_agg(c.name ORDER BY c.created_at, c.id) INTO v_communes FROM public.communes c
    WHERE commune_private.commune_host(c.id) = v_notice.user_id AND commune_private.uncovered_reason(c.id) IS NOT NULL;
  IF v_communes IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('kind', v_notice.kind, 'email', v_account.email, 'name', v_account.name, 'dueAt', v_notice.due_at,
    'communes', v_communes);
END;
$$;

-- As before, and old notices.
CREATE OR REPLACE FUNCTION commune_private.prune_delivery_records() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_payloads integer; v_invitations integer; v_changes integer; v_reports integer; v_notices integer;
BEGIN
  UPDATE public.reminder_email_outbox SET payload = NULL, payload_amount_minor = NULL
    WHERE payload IS NOT NULL AND created_at < now() - interval '30 days';
  GET DIAGNOSTICS v_payloads = ROW_COUNT;
  DELETE FROM public.invitation_email_deliveries
    WHERE created_at < now() - interval '30 days' AND status IN ('sent', 'failed', 'sending');
  GET DIAGNOSTICS v_invitations = ROW_COUNT;
  -- Marks look back to the start of yesterday at most.
  DELETE FROM commune_private.commune_changes WHERE changed_at < now() - interval '2 days';
  GET DIAGNOSTICS v_changes = ROW_COUNT;
  DELETE FROM commune_private.client_reports WHERE created_at < now() - interval '30 days';
  GET DIAGNOSTICS v_reports = ROW_COUNT;
  -- A sent notice is kept while its date could still come round again.
  DELETE FROM commune_private.plan_notices WHERE due_at < now() - interval '30 days';
  GET DIAGNOSTICS v_notices = ROW_COUNT;
  RETURN jsonb_build_object('reminderPayloads', v_payloads, 'invitationEmails', v_invitations, 'changeMarks', v_changes,
    'clientReports', v_reports, 'planNotices', v_notices);
END;
$$;

REVOKE ALL ON FUNCTION commune_private.queue_plan_notices() FROM PUBLIC;
REVOKE ALL ON FUNCTION commune_private.plan_notice_details(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION commune_private.prune_delivery_records() FROM PUBLIC;

COMMIT;
