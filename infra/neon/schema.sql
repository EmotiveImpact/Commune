-- The schema that infra/neon/migrations produce, with every function in full.
-- Written by infra/neon/dump-schema.sh, which rewrites it after a migration is
-- added or changed; CI fails while it is out of date. Do not edit it by hand.
-- It is for reading: databases are built from the migrations, never from this
-- file. Neon's auth and neon_auth schemas are left out.

--
-- PostgreSQL database dump
--

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: commune_private; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA commune_private;


--
-- Name: pg_trgm; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;


--
-- Name: EXTENSION pg_trgm; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION pg_trgm IS 'text similarity measurement and index searching based on trigrams';


--
-- Name: pgcrypto; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;


--
-- Name: EXTENSION pgcrypto; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION pgcrypto IS 'cryptographic functions';


--
-- Name: account_for_phone(text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.account_for_phone(p_phone text) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT p.user_id FROM commune_private.confirmed_phones p WHERE p.phone = commune_private.e164_phone(p_phone);
$$;


--
-- Name: accounts(text[]); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.accounts(p_ids text[]) RETURNS TABLE(id text, name text, email text, "emailVerified" boolean)
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $_$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = 'neon_auth."user"'::regclass
      AND a.attname = 'id' AND a.atttypid = 'uuid'::regtype) THEN
    RETURN QUERY SELECT u.id::text, u.name::text, u.email::text, u."emailVerified"::boolean
      FROM neon_auth."user" u
      WHERE u.id = ANY (ARRAY(SELECT k.id::uuid FROM unnest(p_ids) k(id)
        WHERE k.id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'));
  ELSE
    RETURN QUERY SELECT u.id::text, u.name::text, u.email::text, u."emailVerified"::boolean
      FROM neon_auth."user" u
      WHERE u.id::text = ANY (p_ids);
  END IF;
END;
$_$;


--
-- Name: activity_record_type(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.activity_record_type(p_event_id uuid) RETURNS text
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT CASE e.kind
    WHEN 'expenses' THEN CASE WHEN e.details ? 'receiptId' OR e.description LIKE 'Repayment %'
      OR e.description = 'Share confirmed received' THEN 'repayment' ELSE 'expense' END
    WHEN 'funds' THEN CASE WHEN e.details -> 'after' ? 'commitment_id' OR e.description LIKE 'Contribution %' THEN 'contribution'
      WHEN e.details -> 'after' ? 'fund_id' OR e.description LIKE 'Pledge %' THEN 'pledge' ELSE 'fund' END
    WHEN 'operations' THEN coalesce((SELECT o.kind FROM public.commune_operations o WHERE o.id = e.entity_id), 'task')
    WHEN 'recurring' THEN 'recurring'
    WHEN 'templates' THEN 'template'
    WHEN 'notes' THEN 'note'
    WHEN 'members' THEN 'member'
    WHEN 'announcements' THEN 'announcement'
  END
  FROM public.commune_events e WHERE e.id = p_event_id;
$$;


--
-- Name: add_member_by_code(uuid, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.add_member_by_code(p_commune_id uuid, p_user_id text) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  INSERT INTO public.commune_members (commune_id, user_id, role) VALUES (p_commune_id, p_user_id, 'member')
    ON CONFLICT (commune_id, user_id) DO UPDATE SET role = 'member', active = true, left_at = NULL, joined_at = now()
    WHERE NOT public.commune_members.active;
END;
$$;


--
-- Name: admin_actor(text[]); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.admin_actor(p_roles text[]) RETURNS text
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.data_api_user_id();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM commune_private.admin_team t WHERE t.user_id = v_actor AND t.active AND (t.role = 'owner' OR t.role = ANY (p_roles))) THEN
    RAISE EXCEPTION 'This page isn''t for your account' USING ERRCODE = '42501';
  END IF;
  RETURN v_actor;
END;
$$;


--
-- Name: admin_named(text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.admin_named(p_subject text) RETURNS text
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT CASE split_part(p_subject, ':', 1)
    WHEN 'person' THEN coalesce((SELECT left(a.name, 80) FROM commune_private.accounts(ARRAY[substr(p_subject, 8)]) a), 'Former member')
    WHEN 'landlord' THEN coalesce((SELECT o.name FROM commune_private.operators o WHERE o.id::text = substr(p_subject, 10)), 'Former landlord')
    WHEN 'invite' THEN coalesce((SELECT i.email FROM commune_private.admin_invites i WHERE i.id::text = substr(p_subject, 8)), 'Former member')
    ELSE p_subject END $$;


--
-- Name: admin_note(text, text, text, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.admin_note(p_actor text, p_action text, p_subject text, p_detail text) RETURNS void
    LANGUAGE sql
    SET search_path TO 'public', 'pg_temp'
    AS $$
  INSERT INTO commune_private.admin_log (user_id, action, subject, detail)
    VALUES (p_actor, p_action, left(p_subject, 160), left(nullif(btrim(coalesce(p_detail, '')), ''), 300)) $$;


--
-- Name: admin_sees_work(text, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.admin_sees_work(p_role text, p_kind text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT CASE p_role WHEN 'owner' THEN true WHEN 'support' THEN p_kind IN ('person', 'other') WHEN 'checks' THEN p_kind = 'landlord' WHEN 'money' THEN p_kind = 'payment' ELSE false END $$;


--
-- Name: announcement_result(uuid, boolean); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.announcement_result(p_id uuid, p_duplicate boolean) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT jsonb_build_object('id', a.id, 'duplicate', p_duplicate, 'archived', a.archived_at IS NOT NULL)
  FROM public.commune_announcements a WHERE a.id = p_id;
$$;


SET default_table_access_method = heap;

--
-- Name: home_repairs; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.home_repairs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    home_id uuid NOT NULL,
    tenancy_id uuid NOT NULL,
    title text NOT NULL,
    detail text DEFAULT ''::text NOT NULL,
    urgent boolean DEFAULT false NOT NULL,
    file_id uuid,
    sent_by text NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    status text DEFAULT 'new'::text NOT NULL,
    booked_on date,
    booked_from smallint,
    reply text,
    fixed_on date,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT home_repairs_booked_from_check CHECK (((booked_from >= 8) AND (booked_from <= 18))),
    CONSTRAINT home_repairs_check CHECK ((((status <> 'booked'::text) OR ((booked_on IS NOT NULL) AND (booked_from IS NOT NULL))) AND ((status = 'fixed'::text) = (fixed_on IS NOT NULL)))),
    CONSTRAINT home_repairs_detail_check CHECK ((length(detail) <= 600)),
    CONSTRAINT home_repairs_reply_check CHECK ((length(reply) <= 140)),
    CONSTRAINT home_repairs_status_check CHECK ((status = ANY (ARRAY['new'::text, 'booked'::text, 'fixed'::text, 'withdrawn'::text]))),
    CONSTRAINT home_repairs_title_check CHECK (((length(title) >= 3) AND (length(title) <= 80)))
);


--
-- Name: answer_repair(commune_private.home_repairs, integer, boolean, date, smallint, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.answer_repair(p_repair commune_private.home_repairs, p_expected_version integer, p_fixed boolean, p_on date, p_from smallint, p_message text) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_tenancy commune_private.home_tenancies; v_message text := nullif(btrim(coalesce(p_message, '')), '');
BEGIN
  IF p_repair.version IS DISTINCT FROM p_expected_version OR p_repair.status NOT IN ('new', 'booked') THEN
    RAISE EXCEPTION 'That repair has changed. Look again.' USING ERRCODE = 'P0001';
  END IF;
  IF length(v_message) > 140 THEN RAISE EXCEPTION 'Keep the message to 140 characters' USING ERRCODE = '22023'; END IF;
  IF p_fixed THEN
    UPDATE commune_private.home_repairs SET status = 'fixed', fixed_on = commune_private.uk_today(), reply = coalesce(v_message, reply), version = version + 1 WHERE id = p_repair.id;
  ELSE
    IF p_on IS NULL OR p_on < commune_private.uk_today() OR p_on > commune_private.uk_today() + 366 OR p_from IS NULL OR p_from NOT BETWEEN 8 AND 18 THEN
      RAISE EXCEPTION 'Choose today or later' USING ERRCODE = '22023';
    END IF;
    UPDATE commune_private.home_repairs SET status = 'booked', booked_on = p_on, booked_from = p_from, reply = v_message, version = version + 1 WHERE id = p_repair.id;
  END IF;
  SELECT * INTO v_tenancy FROM commune_private.home_tenancies WHERE id = p_repair.tenancy_id;
  IF commune_private.tenancy_live(v_tenancy.status, v_tenancy.ends_on, v_tenancy.commune_id) THEN
    PERFORM commune_private.notify_home(v_tenancy.commune_id, 'home_repair', CASE WHEN p_fixed THEN p_repair.title || ': marked as fixed.'
      ELSE p_repair.title || ': ' || commune_private.visit_words(p_on, p_from) || '.' END);
  END IF;
END;
$$;


--
-- Name: answer_repair_job(text, integer, boolean, date, smallint); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.answer_repair_job(p_token text, p_expected_version integer, p_fixed boolean, p_on date, p_from smallint) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_job commune_private.repair_jobs; v_repair commune_private.home_repairs;
BEGIN
  SELECT r.* INTO v_repair FROM commune_private.repair_jobs j JOIN commune_private.home_repairs r ON r.id = j.repair_id WHERE j.token = p_token FOR UPDATE OF r;
  -- Asked again now that the repair is held: the landlord may have just ended it.
  IF v_repair.id IS NULL OR commune_private.repair_job(p_token) IS NULL THEN RAISE EXCEPTION 'This link has ended' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_job FROM commune_private.repair_jobs WHERE token = p_token;
  PERFORM commune_private.answer_repair(v_repair, p_expected_version, coalesce(p_fixed, false), p_on, p_from, NULL);
  PERFORM commune_private.operator_note((commune_private.home_operator(v_repair.home_id)).id, NULL, CASE WHEN p_fixed THEN 'job_fixed' ELSE 'job_booked' END, v_repair.home_id, v_job.passed_to || ': ' || v_repair.title);
  RETURN commune_private.repair_job(p_token);
END;
$$;


--
-- Name: bump_recurring_bill_version(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.bump_recurring_bill_version() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  NEW.version := OLD.version + 1;
  RETURN NEW;
END;
$$;


--
-- Name: change_mark(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.change_mark(p_commune_id uuid) RETURNS text
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD') || ':' || count(*) || ':' || coalesce(max(c.id), 0)
    FROM commune_private.commune_changes c
    WHERE c.commune_id = p_commune_id
      AND c.changed_at >= (date_trunc('day', now() AT TIME ZONE 'UTC') - interval '1 day') AT TIME ZONE 'UTC';
$$;


--
-- Name: check_plan_limits(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.check_plan_limits() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_host text;
  v_plan text;
  v_limits record;
  v_place bigint;
  -- The next plan up, and nothing on the biggest.
  v_bigger text;
  v_next record;
  v_covers text;
  v_reason text;
BEGIN
  IF NOT coalesce((SELECT enforce_limits FROM commune_private.plan_settings), false) THEN
    RETURN NULL;
  END IF;
  IF commune_private.commune_tenancy(NEW.commune_id) IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('home-people:' || NEW.commune_id, 0));
    IF (SELECT count(*) FROM public.commune_members m WHERE m.commune_id = NEW.commune_id AND m.active) > commune_private.home_people_limit() THEN
      RAISE EXCEPTION 'This home has room for % people, and every place is taken.', commune_private.home_people_limit() USING ERRCODE = 'P0001';
    END IF;
    RETURN NULL;
  END IF;
  v_host := commune_private.commune_host(NEW.commune_id);
  PERFORM pg_advisory_xact_lock(hashtextextended('plan-limits:' || v_host, 0));

  SELECT h.place INTO v_place FROM commune_private.host_communes(v_host) h WHERE h.commune_id = NEW.commune_id;
  SELECT p.plan INTO v_plan FROM commune_private.host_plans p
    WHERE p.user_id = v_host AND commune_private.plan_covers(p.status, p.period_ends_at);
  SELECT * INTO v_limits FROM commune_private.plan_limits(coalesce(v_plan, 'standard'));
  v_bigger := CASE coalesce(v_plan, 'standard') WHEN 'standard' THEN 'Pro' WHEN 'pro' THEN 'Collective' END;
  SELECT * INTO v_next FROM commune_private.plan_limits(lower(v_bigger));
  v_covers := format('%s %s commune%s', CASE WHEN v_plan IS NULL THEN 'Without a plan you can have' ELSE 'Your plan covers' END,
    v_limits.communes, CASE WHEN v_limits.communes = 1 THEN '' ELSE 's' END);

  -- One commune too many: the host starting or rejoining one, or anyone joining
  -- one the plan does not reach.
  IF v_place > v_limits.communes
    OR (NEW.user_id = v_host AND (SELECT count(*) FROM commune_private.host_communes(v_host)) > v_limits.communes) THEN
    v_reason := CASE
      WHEN NEW.user_id <> v_host THEN format('This commune isn''t covered. %s.', v_covers)
      ELSE format('%s.%s', v_covers, ' ' || v_bigger || ' covers up to ' || v_next.communes || '.') END;
  ELSIF commune_private.host_places(v_host, v_limits.communes) > v_limits.people THEN
    v_reason := format('%s for %s people, and every place is taken.%s',
      CASE WHEN v_plan IS NULL THEN 'Without a plan there is room' ELSE 'Your plan has room' END, v_limits.people,
      ' ' || v_bigger || ' has room for ' || v_next.people || '.');
  ELSE
    RETURN NULL;
  END IF;
  IF commune_private.data_api_user_id() IS DISTINCT FROM v_host THEN
    v_reason := 'This commune is full for now. Whoever pays for it can make room.';
  END IF;
  RAISE EXCEPTION '%', v_reason USING ERRCODE = 'P0001';
END;
$$;


--
-- Name: check_share_settlement(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.check_share_settlement() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_bad uuid; v_expense_id uuid; v_share_id uuid;
BEGIN
  -- Each branch is planned only for the table whose row type has that field.
  IF TG_TABLE_NAME = 'expenses' THEN v_expense_id := NEW.id;
  ELSIF TG_TABLE_NAME = 'expense_shares' THEN v_share_id := NEW.id;
  ELSE v_share_id := NEW.share_id;
  END IF;
  SELECT s.id INTO v_bad FROM public.expense_shares s JOIN public.expenses e ON e.id = s.expense_id
  LEFT JOIN LATERAL (SELECT coalesce(sum(r.amount_minor), 0) AS total FROM public.expense_share_receipts r
    WHERE r.share_id = s.id AND r.reversed_at IS NULL) paid ON true
  WHERE (s.id = v_share_id OR s.expense_id = v_expense_id)
    AND (CASE WHEN s.user_id = e.paid_by_user_id
      THEN s.settled_minor <> s.amount_minor OR paid.total <> 0
      ELSE s.settled_minor <> paid.total END)
  LIMIT 1;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'Share % does not match its repayment receipts', v_bad USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;


--
-- Name: claim_operator_bill(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.claim_operator_bill(p_operator_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_bill commune_private.operator_bills;
BEGIN
  UPDATE commune_private.operator_bills b SET attempts = b.attempts + 1, next_attempt_at = now() + make_interval(mins => least(15 * power(2, least(b.attempts, 8))::integer, 720))
    FROM (SELECT x.id FROM commune_private.operator_bills x JOIN commune_private.operator_payers p ON p.operator_id = x.operator_id AND p.card_last4 IS NOT NULL
      WHERE x.status = 'open' AND x.sent_at IS NULL AND x.next_attempt_at <= now() AND (p_operator_id IS NULL OR x.operator_id = p_operator_id)
      ORDER BY x.month, x.id FOR UPDATE OF x SKIP LOCKED LIMIT 1) due
    WHERE b.id = due.id RETURNING b.* INTO v_bill;
  IF v_bill.id IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', v_bill.id, 'month', v_bill.month, 'lines', v_bill.lines, 'totalMinor', v_bill.total_minor, 'invoiceId', v_bill.invoice_id, 'attempts', v_bill.attempts,
    'customerId', (SELECT customer_id FROM commune_private.operator_payers WHERE operator_id = v_bill.operator_id));
END;
$$;


--
-- Name: close_payment_reports(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.close_payment_reports() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF TG_TABLE_NAME = 'expense_shares' THEN
    IF NEW.settled_minor >= NEW.amount_minor THEN
      UPDATE public.expense_share_payment_reports SET status = 'closed', resolved_at = now(),
          resolution_note = 'Share settled'
        WHERE share_id = NEW.id AND status = 'pending';
    END IF;
  ELSIF NEW.voided_at IS NOT NULL THEN
    UPDATE public.expense_share_payment_reports r SET status = 'closed', resolved_at = now(),
        resolution_note = 'Expense voided'
      FROM public.expense_shares s WHERE s.id = r.share_id AND s.expense_id = NEW.id AND r.status = 'pending';
  END IF;
  RETURN NULL;
END;
$$;


--
-- Name: commune_host(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.commune_host(p_commune_id uuid) RETURNS text
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT m.user_id FROM public.commune_members m JOIN public.communes c ON c.id = m.commune_id
  WHERE m.commune_id = p_commune_id AND m.active
  ORDER BY m.user_id = c.created_by DESC, m.role = 'admin' DESC, m.joined_at, m.user_id
  LIMIT 1;
$$;


--
-- Name: operators; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.operators (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    kind text NOT NULL,
    status text DEFAULT 'checking'::text NOT NULL,
    company_number text,
    redress_scheme text,
    redress_number text,
    document_id uuid,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_by text,
    decided_at timestamp with time zone,
    decision_note text,
    payment_failed_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT operators_company_number_check CHECK ((company_number ~ '^[A-Z0-9]{8}$'::text)),
    CONSTRAINT operators_decision_note_check CHECK ((length(decision_note) <= 300)),
    CONSTRAINT operators_kind_check CHECK ((kind = ANY (ARRAY['agent'::text, 'landlord'::text, 'company'::text]))),
    CONSTRAINT operators_name_check CHECK (((length(name) >= 2) AND (length(name) <= 60))),
    CONSTRAINT operators_redress_number_check CHECK (((length(redress_number) >= 3) AND (length(redress_number) <= 20))),
    CONSTRAINT operators_redress_scheme_check CHECK ((redress_scheme = ANY (ARRAY['tpo'::text, 'prs'::text]))),
    CONSTRAINT operators_status_check CHECK ((status = ANY (ARRAY['checking'::text, 'approved'::text, 'refused'::text, 'closed'::text])))
);


--
-- Name: commune_operator(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.commune_operator(p_commune_id uuid) RETURNS commune_private.operators
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT o.* FROM commune_private.home_tenancies t JOIN commune_private.operator_homes h ON h.id = t.home_id
    JOIN commune_private.operators o ON o.id = h.operator_id
  WHERE t.id = commune_private.commune_tenancy(p_commune_id) $$;


--
-- Name: commune_pause(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.commune_pause(p_commune_id uuid) RETURNS text
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT commune_private.uncovered_reason(p_commune_id) FROM commune_private.plan_settings WHERE pause_from <= now();
$$;


--
-- Name: commune_tenancy(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.commune_tenancy(p_commune_id uuid) RETURNS uuid
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT t.id FROM commune_private.home_tenancies t
  WHERE t.commune_id = p_commune_id AND t.status = 'yes' AND commune_private.tenancy_live(t.status, t.ends_on, t.commune_id)
  ORDER BY t.ends_on DESC NULLS FIRST LIMIT 1 $$;


--
-- Name: confirm_phone(text, text, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.confirm_phone(p_user_id text, p_phone text, p_by text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_phone text := commune_private.e164_phone(p_phone);
  v_owner text;
BEGIN
  IF p_user_id IS NULL OR p_user_id = '' THEN
    RAISE EXCEPTION 'confirm_phone needs an account' USING ERRCODE = '22023';
  END IF;
  IF v_phone IS NULL THEN
    RAISE EXCEPTION 'invalid_phone' USING ERRCODE = '22023';
  END IF;
  IF p_by NOT IN ('whatsapp', 'text') THEN
    RAISE EXCEPTION 'invalid_confirmation' USING ERRCODE = '22023';
  END IF;
  -- Two sign-ups proving one number at once: the second waits, then sees the first.
  PERFORM pg_advisory_xact_lock(hashtext('confirmed_phone:' || v_phone));
  SELECT user_id INTO v_owner FROM commune_private.confirmed_phones WHERE phone = v_phone;
  IF v_owner IS NOT NULL AND v_owner <> p_user_id THEN
    RAISE EXCEPTION 'phone_taken' USING ERRCODE = '23505';
  END IF;
  INSERT INTO commune_private.confirmed_phones (user_id, phone, confirmed_by)
    VALUES (p_user_id, v_phone, p_by)
    ON CONFLICT (user_id) DO UPDATE SET phone = EXCLUDED.phone, confirmed_by = EXCLUDED.confirmed_by, confirmed_at = now();
  RETURN v_phone;
END;
$$;


--
-- Name: currency_locked_by(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.currency_locked_by(p_commune_id uuid) RETURNS text[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT array_remove(ARRAY[
    CASE WHEN EXISTS (SELECT 1 FROM public.expenses WHERE commune_id = p_commune_id) THEN 'expenses' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.funds WHERE commune_id = p_commune_id) THEN 'funds' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.recurring_bills WHERE commune_id = p_commune_id) THEN 'recurringBills' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.split_templates WHERE commune_id = p_commune_id AND method = 'Exact')
      THEN 'exactSplitTemplates' END
  ], NULL);
$$;


--
-- Name: data_api_user_id(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.data_api_user_id() RETURNS text
    LANGUAGE plpgsql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE v_claims jsonb; v_user text;
BEGIN
  v_claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  v_user := v_claims ->> 'sub';
  IF jsonb_typeof(v_claims -> 'sub') IS DISTINCT FROM 'string' OR nullif(v_user, '') IS NULL THEN
    RAISE EXCEPTION 'Request identity could not be verified' USING ERRCODE = '28000';
  END IF;
  RETURN v_user;
EXCEPTION WHEN invalid_text_representation THEN
  RAISE EXCEPTION 'Request identity could not be verified' USING ERRCODE = '28000';
END;
$$;


--
-- Name: done_without_names(jsonb, text[]); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.done_without_names(p_done jsonb, p_names text[]) RETURNS jsonb
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT CASE WHEN jsonb_typeof(p_done) IS DISTINCT FROM 'object' THEN p_done ELSE
    (SELECT coalesce(jsonb_object_agg(e.key, CASE WHEN e.key IN ('by', 'markedBy', 'covering') AND e.value #>> '{}' = ANY (p_names)
      THEN to_jsonb('Former member'::text) ELSE e.value END), '{}'::jsonb) FROM jsonb_each(p_done) e) END;
$$;


--
-- Name: e164_phone(text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.e164_phone(p_phone text) RETURNS text
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE
  v text := regexp_replace(coalesce(p_phone, ''), '[\s().-]', '', 'g');
BEGIN
  v := replace(v, '+44(0)', '+44');
  v := regexp_replace(v, '^\+440', '+44');
  IF v LIKE '00%' THEN v := '+' || substr(v, 3);
  ELSIF v ~ '^0[1-9][0-9]{8,9}$' THEN v := '+44' || substr(v, 2);
  END IF;
  RETURN CASE WHEN v ~ '^\+[1-9][0-9]{7,14}$' THEN v END;
END;
$_$;


--
-- Name: email_hash(text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.email_hash(p_email text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT encode(sha256(convert_to('commune-trial:' || commune_private.normalised_email(p_email), 'UTF8')), 'hex')
  WHERE commune_private.normalised_email(p_email) IS NOT NULL;
$$;


--
-- Name: enough_notice(date, smallint); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.enough_notice(p_on date, p_from smallint) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT coalesce(p_from BETWEEN 8 AND 18 AND (p_on + make_interval(hours => p_from)) AT TIME ZONE 'Europe/London' >= now() + interval '24 hours'
    AND p_on <= commune_private.uk_today() + 366, false) $$;


--
-- Name: erase_commune(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.erase_commune(p_commune_id uuid) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  -- These point at rows that would otherwise go first.
  DELETE FROM public.recurring_bill_occurrences o USING public.recurring_bills b
    WHERE b.id = o.bill_id AND b.commune_id = p_commune_id;
  DELETE FROM public.recurring_bills WHERE commune_id = p_commune_id;
  DELETE FROM public.split_templates WHERE commune_id = p_commune_id;
  DELETE FROM public.expense_share_payment_reports r USING public.expense_shares s, public.expenses e
    WHERE s.id = r.share_id AND e.id = s.expense_id AND e.commune_id = p_commune_id;
  DELETE FROM public.expenses WHERE commune_id = p_commune_id;
  DELETE FROM public.funds WHERE commune_id = p_commune_id;
  DELETE FROM public.commune_notes WHERE commune_id = p_commune_id;
  DELETE FROM public.commune_operations WHERE commune_id = p_commune_id;
  DELETE FROM public.commune_invites WHERE commune_id = p_commune_id;
  -- Members, activity, announcements, join codes and notices go with it.
  DELETE FROM public.communes WHERE id = p_commune_id;
END;
$$;


--
-- Name: erase_from_admin(text, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.erase_from_admin(p_user_id text, p_email text) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  -- Invitations first, as joining the team takes them.
  DELETE FROM commune_private.admin_invites WHERE email = p_email;
  UPDATE commune_private.admin_invites SET status = 'withdrawn' WHERE invited_by = p_user_id AND status = 'open';
  DELETE FROM commune_private.admin_team WHERE user_id = p_user_id;
  UPDATE commune_private.admin_work SET holder = NULL, state = 'new', version = version + 1 WHERE holder = p_user_id AND state <> 'done';
  DELETE FROM commune_private.admin_work_notes n USING commune_private.admin_work w WHERE w.id = n.work_id AND w.kind = 'person' AND w.subject = p_user_id;
  DELETE FROM commune_private.admin_work WHERE kind = 'person' AND subject = p_user_id;
  -- A landlord closed with its last person may have lost its name just now.
  UPDATE commune_private.admin_work w SET title = CASE w.kind WHEN 'landlord' THEN 'Check ' || o.name ELSE o.name || '''s payment failed' END
    FROM commune_private.operators o WHERE w.kind IN ('landlord', 'payment') AND o.id::text = w.subject AND o.status = 'closed' AND strpos(w.title, o.name) = 0;
END;
$$;


--
-- Name: erase_from_operators(text, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.erase_from_operators(p_user_id text, p_email text) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_id uuid; v_operator commune_private.operators; v_next text; v_row record; v_billed boolean; v_files uuid[];
  v_name text := (SELECT left(a.name, 80) FROM commune_private.accounts(ARRAY[p_user_id]) a);
BEGIN
  -- The lock joining a team takes, so nobody joins one while they go.
  PERFORM pg_advisory_xact_lock(hashtextextended('operator-person:' || p_user_id, 0));
  SELECT s.operator_id INTO v_id FROM commune_private.operator_staff s WHERE s.user_id = p_user_id AND s.active;
  PERFORM 1 FROM commune_private.operator_homes h WHERE h.operator_id = v_id OR h.id IN (
      SELECT t.home_id FROM commune_private.home_tenancies t WHERE (t.status = 'invited' AND t.email = p_email) OR (t.status = 'yes' AND EXISTS (
        SELECT 1 FROM public.commune_members m WHERE m.commune_id = t.commune_id AND m.user_id = p_user_id AND m.active)))
    ORDER BY h.id FOR UPDATE;
  SELECT * INTO v_operator FROM commune_private.operators WHERE id = v_id FOR UPDATE;
  DELETE FROM commune_private.operator_staff WHERE user_id = p_user_id;

  IF v_operator.id IS NOT NULL THEN
    PERFORM commune_private.operator_note(v_id, NULL, 'staff_left', NULL, 'Former member');
    IF NOT EXISTS (SELECT 1 FROM commune_private.operator_staff WHERE operator_id = v_id AND active AND role = 'owner') THEN
      UPDATE commune_private.operator_staff SET role = 'owner' WHERE operator_id = v_id AND user_id = (
        SELECT s.user_id FROM commune_private.operator_staff s WHERE s.operator_id = v_id AND s.active ORDER BY s.joined_at, s.user_id LIMIT 1)
        RETURNING user_id INTO v_next;
      IF v_next IS NOT NULL THEN
        PERFORM commune_private.operator_note(v_id, NULL, 'staff_owner', NULL, commune_private.member_name(v_next));
      ELSE
        UPDATE commune_private.home_tenancies t SET status = 'withdrawn' FROM commune_private.operator_homes h
          WHERE h.id = t.home_id AND h.operator_id = v_id AND t.status = 'invited';
        FOR v_row IN UPDATE commune_private.home_tenancies t SET ends_on = commune_private.month_end(commune_private.uk_today()) FROM commune_private.operator_homes h
          WHERE h.id = t.home_id AND h.operator_id = v_id AND t.status = 'yes' AND t.ends_on IS NULL RETURNING t.commune_id, t.ends_on LOOP
          PERFORM commune_private.notify_home(v_row.commune_id, 'home_ending', format('%s pays until %s. Everything here stays yours.', v_operator.name, to_char(v_row.ends_on, 'FMDD FMMonth')));
        END LOOP;
        v_billed := EXISTS (SELECT 1 FROM commune_private.operator_bills WHERE operator_id = v_id);
        UPDATE commune_private.operators SET status = 'closed', decision_note = NULL, version = version + 1,
          name = CASE WHEN v_billed THEN name ELSE 'Former landlord' END, company_number = CASE WHEN v_billed THEN company_number END,
          redress_scheme = NULL, redress_number = NULL WHERE id = v_id;
        -- Nobody is left to read the activity or to join.
        DELETE FROM commune_private.operator_log WHERE operator_id = v_id;
        DELETE FROM commune_private.operator_staff_invites WHERE operator_id = v_id;
        -- An unpaid bill still has to be matched to its payment.
        DELETE FROM commune_private.operator_payers WHERE operator_id = v_id
          AND NOT EXISTS (SELECT 1 FROM commune_private.operator_bills b WHERE b.operator_id = v_id AND b.status = 'open');
      END IF;
    END IF;
  END IF;

  SELECT array_agg(f.id) INTO v_files FROM commune_private.home_files f
    WHERE (f.uploaded_by = p_user_id AND (f.kind = 'document' OR f.used_at IS NULL))
      OR f.id = (SELECT o.document_id FROM commune_private.operators o WHERE o.id = v_id AND o.status = 'closed');
  UPDATE commune_private.operators SET document_id = NULL WHERE document_id = ANY (v_files);
  INSERT INTO commune_private.home_files_to_erase (id) SELECT unnest(v_files);
  DELETE FROM commune_private.home_files WHERE id = ANY (v_files);

  -- An unanswered invitation to a home comes back to its landlord as one that ran out.
  UPDATE commune_private.home_tenancies SET email = '', status = CASE WHEN status = 'invited' THEN 'expired' ELSE status END
    WHERE email = p_email OR answered_by = p_user_id;
  DELETE FROM commune_private.operator_staff_invites WHERE email = p_email;
  UPDATE commune_private.operator_staff_invites SET status = 'withdrawn' WHERE invited_by = p_user_id AND status = 'open';
  UPDATE commune_private.operator_log SET detail = 'Former member' WHERE kind LIKE 'staff%' AND detail IN (v_name, p_email);
  DELETE FROM commune_private.home_not_residents WHERE user_id = p_user_id;
  DELETE FROM commune_private.operator_emails WHERE user_id = p_user_id OR email = p_email;
  UPDATE commune_private.operator_emails SET queued_by = NULL WHERE queued_by = p_user_id;
  DELETE FROM commune_private.operator_commands WHERE actor = p_user_id;
  DELETE FROM commune_private.phones WHERE user_id = p_user_id;
  UPDATE commune_private.phone_alerts SET queued_by = NULL WHERE queued_by = p_user_id;
  DELETE FROM commune_private.approvers WHERE user_id = p_user_id;
END;
$$;


--
-- Name: erase_member_name(uuid, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.erase_member_name(p_commune_id uuid, p_user_id text) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE v_names text[]; v_name text;
BEGIN
  -- The name they have now, and any earlier one the records tie to them.
  SELECT array_agg(DISTINCT x.name) INTO v_names FROM (
    SELECT left(a.name, 80) AS name FROM commune_private.accounts(ARRAY[p_user_id]) a
    UNION ALL SELECT left(e.title, 80) FROM public.commune_events e WHERE e.commune_id = p_commune_id AND e.kind = 'members'
      AND e.details -> 'after' ->> 'user_id' = p_user_id
    UNION ALL SELECT o.assignee FROM public.operation_occurrences o WHERE o.commune_id = p_commune_id AND o.assignee_id = p_user_id
    UNION ALL SELECT o.next_assignee FROM public.operation_occurrences o WHERE o.commune_id = p_commune_id AND o.next_assignee_id = p_user_id
    UNION ALL SELECT o.next_last_done ->> 'by' FROM public.operation_occurrences o
      WHERE o.commune_id = p_commune_id AND o.action = 'completed' AND o.done_by_id = p_user_id
  ) x
  WHERE nullif(btrim(x.name), '') IS NOT NULL AND x.name NOT IN ('Member', 'Former member', 'Shared record')
    AND NOT EXISTS (SELECT 1 FROM commune_private.accounts(ARRAY(SELECT m.user_id FROM public.commune_members m
      WHERE m.commune_id = p_commune_id AND m.user_id <> p_user_id)) other WHERE left(other.name, 80) = x.name);

  UPDATE public.commune_events SET title = 'Former member'
    WHERE commune_id = p_commune_id AND kind = 'members' AND details -> 'after' ->> 'user_id' = p_user_id;
  UPDATE public.operation_occurrences SET
      assignee = CASE WHEN assignee_id = p_user_id THEN 'Former member' ELSE assignee END,
      prev_assignee = CASE WHEN prev_assignee_id = p_user_id THEN 'Former member' ELSE prev_assignee END,
      next_assignee = CASE WHEN next_assignee_id = p_user_id THEN 'Former member' ELSE next_assignee END
    WHERE commune_id = p_commune_id AND p_user_id IN (assignee_id, prev_assignee_id, next_assignee_id);
  IF v_names IS NULL THEN RETURN; END IF;

  -- The chore and its history change alike, so what could be undone still can.
  UPDATE public.operation_occurrences SET
      assignee = CASE WHEN assignee = ANY (v_names) THEN 'Former member' ELSE assignee END,
      prev_assignee = CASE WHEN prev_assignee = ANY (v_names) THEN 'Former member' ELSE prev_assignee END,
      next_assignee = CASE WHEN next_assignee = ANY (v_names) THEN 'Former member' ELSE next_assignee END,
      prev_last_done = commune_private.done_without_names(prev_last_done, v_names),
      next_last_done = commune_private.done_without_names(next_last_done, v_names)
    WHERE commune_id = p_commune_id AND (assignee = ANY (v_names) OR prev_assignee = ANY (v_names) OR next_assignee = ANY (v_names)
      OR prev_last_done IS DISTINCT FROM commune_private.done_without_names(prev_last_done, v_names)
      OR next_last_done IS DISTINCT FROM commune_private.done_without_names(next_last_done, v_names));
  PERFORM set_config('commune.occurrence_event', 'on', true);
  UPDATE public.commune_operations SET
      assignee = CASE WHEN assignee = ANY (v_names) THEN 'Former member' ELSE assignee END,
      rotation = CASE WHEN jsonb_typeof(rotation) = 'array' AND rotation ?| v_names THEN (SELECT jsonb_agg(CASE WHEN e.value = ANY (v_names)
        THEN 'Former member' ELSE e.value END ORDER BY e.ord) FROM jsonb_array_elements_text(rotation) WITH ORDINALITY e(value, ord)) ELSE rotation END,
      last_done = commune_private.done_without_names(last_done, v_names)
    WHERE commune_id = p_commune_id AND (assignee = ANY (v_names) OR (jsonb_typeof(rotation) = 'array' AND rotation ?| v_names)
      OR last_done IS DISTINCT FROM commune_private.done_without_names(last_done, v_names));
  PERFORM set_config('commune.occurrence_event', 'off', true);

  -- Only the places where the chore commands write a name, never the words
  -- somebody typed.
  FOREACH v_name IN ARRAY v_names LOOP
    UPDATE public.commune_events SET description = left(regexp_replace(description,
        '(^|Now with |Handed to |Handed back to |covering for |Marked done for |Completed, covering |Next: )'
          || regexp_replace(v_name, '([^[:alnum:][:space:]])', '\\\1', 'g') || '(?= left\.|[.:,]|$)', '\1Former member', 'g'), 240)
      WHERE commune_id = p_commune_id AND kind = 'operations' AND strpos(description, v_name) > 0;
  END LOOP;
END;
$_$;


--
-- Name: erase_sign_in(text, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.erase_sign_in(p_user_id text, p_email text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF p_email IS NOT NULL AND to_regclass('neon_auth.verification') IS NOT NULL THEN
    DELETE FROM neon_auth.verification v WHERE lower(v.identifier) = p_email
      OR right(lower(v.identifier), length(p_email) + 5) = '-otp-' || p_email
      OR strpos(lower(v.value), '"' || p_email || '"') > 0;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = 'neon_auth."user"'::regclass
      AND a.attname = 'id' AND a.atttypid = 'uuid'::regtype) THEN
    DELETE FROM neon_auth."user" u WHERE u.id = p_user_id::uuid;
  ELSE
    DELETE FROM neon_auth."user" u WHERE u.id::text = p_user_id;
  END IF;
  IF EXISTS (SELECT 1 FROM commune_private.accounts(ARRAY[p_user_id])) THEN
    RAISE EXCEPTION 'The account could not be deleted. Nothing was changed.' USING ERRCODE = 'P0001';
  END IF;
END;
$$;


--
-- Name: expense_history(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.expense_history(p_commune_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_since timestamptz := commune_private.expense_window_start();
BEGIN
  RETURN (SELECT jsonb_build_object('since', to_char(v_since AT TIME ZONE 'UTC', 'YYYY-MM-DD'),
      'olderCount', count(*), 'olderVoidedCount', count(*) FILTER (WHERE e.voided_at IS NOT NULL))
    FROM public.expenses e
    WHERE e.commune_id = p_commune_id AND e.created_at < v_since
      AND e.id NOT IN (SELECT commune_private.snapshot_expense_ids(p_commune_id, v_since)));
END;
$$;


--
-- Name: expense_is_voided(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.expense_is_voided(p_expense_id uuid) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT coalesce((SELECT e.voided_at IS NOT NULL FROM public.expenses e WHERE e.id = p_expense_id), false);
$$;


--
-- Name: expense_records(uuid[]); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.expense_records(p_ids uuid[]) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'title',e.title,'category',e.category,'amountMinor',e.amount_minor,'paidByUserId',e.paid_by_user_id,'recordedBy',e.recorded_by,'dueOn',e.due_on,'createdAt',e.created_at,
      'version',e.version,'updatedAt',e.updated_at,'voidedAt',e.voided_at,'voidedBy',e.voided_by,'voidReason',e.void_reason,
      'recurring',EXISTS(SELECT 1 FROM public.recurring_bill_occurrences o WHERE o.expense_id=e.id),
      'revisions',coalesce((SELECT jsonb_agg(jsonb_build_object('id',v.id,'version',v.version,'action',v.action,'actorId',v.actor_id,'reason',v.reason,'before',v.before,'after',v.after,'createdAt',v.created_at) ORDER BY v.version DESC)
        FROM (SELECT * FROM public.expense_revisions rv WHERE rv.expense_id=e.id ORDER BY rv.version DESC LIMIT 20) v),'[]'::jsonb),
      'shares',coalesce((SELECT jsonb_agg(jsonb_build_object('id',s.id,'userId',s.user_id,'amountMinor',s.amount_minor,'settledMinor',s.settled_minor,'settledAt',s.settled_at,
        'receipts',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.id,'amountMinor',r.amount_minor,'receivedOn',r.received_on,'reference',r.reference,'recordedBy',r.recorded_by,'recordedAt',r.recorded_at,'origin',r.origin,
          'reversedAt',r.reversed_at,'reversedBy',r.reversed_by,'reversalReason',r.reversal_reason) ORDER BY r.recorded_at DESC, r.id) FROM public.expense_share_receipts r WHERE r.share_id=s.id),'[]'::jsonb),
        'paymentReports',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'reportedBy',p.reported_by,'amountMinor',p.amount_minor,'sentOn',p.sent_on,'reference',p.reference,
          'reportedAt',p.reported_at,'status',p.status,'resolvedAt',p.resolved_at,'resolvedBy',p.resolved_by,'note',p.resolution_note,'receiptId',p.receipt_id) ORDER BY p.reported_at DESC, p.id)
          FROM (SELECT * FROM public.expense_share_payment_reports x WHERE x.share_id=s.id ORDER BY x.reported_at DESC, x.id LIMIT 10) p),'[]'::jsonb)) ORDER BY s.user_id) FROM public.expense_shares s WHERE s.expense_id=e.id),'[]'::jsonb)) ORDER BY e.created_at DESC, e.id DESC),'[]'::jsonb)
    FROM public.expenses e WHERE e.id = ANY (p_ids);
$$;


--
-- Name: expense_state(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.expense_state(p_expense_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT jsonb_build_object('title', e.title, 'amountMinor', e.amount_minor, 'paidByUserId', e.paid_by_user_id,
    'category', e.category, 'dueOn', e.due_on,
    'shares', coalesce((SELECT jsonb_agg(jsonb_build_object('userId', s.user_id, 'amountMinor', s.amount_minor) ORDER BY s.user_id)
      FROM public.expense_shares s WHERE s.expense_id = e.id), '[]'::jsonb))
  FROM public.expenses e WHERE e.id = p_expense_id;
$$;


--
-- Name: expense_window_start(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.expense_window_start() RETURNS timestamp with time zone
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT (date_trunc('month', now() AT TIME ZONE 'UTC') - interval '1 month') AT TIME ZONE 'UTC';
$$;


--
-- Name: find_accounts(text, integer); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.find_accounts(p_like text, p_most integer) RETURNS TABLE(id text, name text, email text)
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT u.id::text, u.name::text, u.email::text FROM neon_auth."user" u
    WHERE lower(u.email) LIKE p_like OR lower(u.name) LIKE p_like ORDER BY u.name LIMIT p_most $$;


--
-- Name: format_money(bigint, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.format_money(p_minor bigint, p_currency text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $_$
  SELECT CASE p_currency WHEN 'GBP' THEN '£' WHEN 'USD' THEN '$' WHEN 'EUR' THEN '€' ELSE '' END
    || to_char(p_minor / 100.0, 'FM999,999,999,999,990.00');
$_$;


--
-- Name: home_file_access(uuid, text, boolean); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.home_file_access(p_file_id uuid, p_user_id text, p_store boolean) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_file commune_private.home_files; v_home uuid; v_commune uuid; v_ok boolean := false;
BEGIN
  SELECT * INTO v_file FROM commune_private.home_files WHERE id = p_file_id;
  IF v_file.id IS NULL OR p_user_id IS NULL THEN RETURN NULL; END IF;
  IF p_store THEN
    v_ok := v_file.uploaded_by = p_user_id AND v_file.stored_at IS NULL AND v_file.created_at > now() - interval '1 hour';
  ELSIF v_file.stored_at IS NULL THEN
    v_ok := false;
  ELSIF v_file.used_at IS NULL THEN
    v_ok := v_file.uploaded_by = p_user_id;
  ELSIF v_file.kind = 'document' THEN
    v_ok := EXISTS (SELECT 1 FROM commune_private.approvers WHERE user_id = p_user_id)
      OR EXISTS (SELECT 1 FROM commune_private.operators o JOIN commune_private.operator_staff s ON s.operator_id = o.id
        WHERE o.document_id = p_file_id AND s.user_id = p_user_id AND s.active AND s.role = 'owner');
  ELSE
    IF v_file.kind = 'repair' THEN
      SELECT r.home_id, t.commune_id INTO v_home, v_commune FROM commune_private.home_repairs r JOIN commune_private.home_tenancies t ON t.id = r.tenancy_id
        WHERE r.file_id = p_file_id AND r.status <> 'withdrawn';
    ELSE
      SELECT c.home_id, (commune_private.home_tenancy_now(c.home_id)).commune_id INTO v_home, v_commune FROM commune_private.home_certificates c WHERE c.file_id = p_file_id;
    END IF;
    v_ok := EXISTS (SELECT 1 FROM public.commune_members m WHERE m.commune_id = v_commune AND m.user_id = p_user_id AND m.active)
      OR EXISTS (SELECT 1 FROM commune_private.operator_homes h JOIN commune_private.operator_staff s ON s.operator_id = h.operator_id
        JOIN commune_private.operators o ON o.id = h.operator_id
        WHERE h.id = v_home AND s.user_id = p_user_id AND s.active AND s.role <> 'billing' AND o.status <> 'closed');
  END IF;
  RETURN CASE WHEN v_ok THEN jsonb_build_object('contentType', v_file.content_type, 'size', v_file.size_bytes, 'kind', v_file.kind) END;
END;
$$;


--
-- Name: home_file_erased(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.home_file_erased(p_file_id uuid) RETURNS void
    LANGUAGE sql
    SET search_path TO 'public', 'pg_temp'
    AS $$ DELETE FROM commune_private.home_files_to_erase WHERE id = p_file_id $$;


--
-- Name: home_file_stored(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.home_file_stored(p_file_id uuid) RETURNS void
    LANGUAGE sql
    SET search_path TO 'public', 'pg_temp'
    AS $$ UPDATE commune_private.home_files SET stored_at = now() WHERE id = p_file_id AND stored_at IS NULL $$;


--
-- Name: home_operator(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.home_operator(p_home_id uuid) RETURNS commune_private.operators
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT o.* FROM commune_private.operator_homes h JOIN commune_private.operators o ON o.id = h.operator_id WHERE h.id = p_home_id $$;


--
-- Name: home_people(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.home_people(p_tenancy_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT coalesce(jsonb_agg(commune_private.member_name(m.user_id) ORDER BY lower(commune_private.member_name(m.user_id)), m.user_id), '[]'::jsonb)
  FROM commune_private.home_tenancies t JOIN public.commune_members m ON m.commune_id = t.commune_id AND m.active
  WHERE t.id = p_tenancy_id
    AND NOT EXISTS (SELECT 1 FROM commune_private.home_not_residents n WHERE n.tenancy_id = t.id AND n.user_id = m.user_id) $$;


--
-- Name: home_people_limit(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.home_people_limit() RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$ SELECT 8 $$;


--
-- Name: home_tenancies; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.home_tenancies (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    home_id uuid NOT NULL,
    status text DEFAULT 'invited'::text NOT NULL,
    email text NOT NULL,
    invited_by text NOT NULL,
    invited_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '7 days'::interval) NOT NULL,
    sends integer DEFAULT 1 NOT NULL,
    starts_on date,
    answered_at timestamp with time zone,
    answered_by text,
    commune_id uuid,
    ends_on date,
    ended_at timestamp with time zone,
    CONSTRAINT home_tenancies_answered CHECK (((status <> ALL (ARRAY['yes'::text, 'no'::text, 'ended'::text])) OR (answered_at IS NOT NULL))),
    CONSTRAINT home_tenancies_status_check CHECK ((status = ANY (ARRAY['invited'::text, 'yes'::text, 'no'::text, 'withdrawn'::text, 'expired'::text, 'ended'::text])))
);


--
-- Name: home_tenancy_now(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.home_tenancy_now(p_home_id uuid) RETURNS commune_private.home_tenancies
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT t.* FROM commune_private.home_tenancies t JOIN commune_private.operator_homes h ON h.id = t.home_id
  WHERE t.home_id = p_home_id AND commune_private.tenancy_live(t.status, t.ends_on, t.commune_id)
    AND NOT (coalesce(h.moving_on >= commune_private.uk_today(), false) AND t.ends_on IS NULL)
  ORDER BY t.ends_on DESC NULLS FIRST LIMIT 1 $$;


--
-- Name: host_communes(text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.host_communes(p_host text) RETURNS TABLE(commune_id uuid, place bigint)
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT c.id, row_number() OVER (ORDER BY c.created_by = p_host DESC, c.created_at, c.id)
  FROM public.commune_members m JOIN public.communes c ON c.id = m.commune_id
  WHERE m.user_id = p_host AND m.active AND commune_private.commune_host(c.id) = p_host
    AND commune_private.commune_tenancy(c.id) IS NULL;
$$;


--
-- Name: host_places(text, integer); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.host_places(p_host text, p_communes integer) RETURNS bigint
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT count(*) FROM commune_private.host_communes(p_host) h
  JOIN public.commune_members m ON m.commune_id = h.commune_id AND m.active
  WHERE h.place <= p_communes;
$$;


--
-- Name: is_email(text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.is_email(p_text text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $_$
  SELECT coalesce(length(p_text) <= 254 AND p_text ~ '^[^@\s<>",;]+@[^@\s<>",;]+\.[^@\s<>",;.]{2,}$', false) $_$;


--
-- Name: keep_admin_log(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.keep_admin_log() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN RAISE EXCEPTION 'The admin log can''t be changed' USING ERRCODE = '42501'; END; $$;


--
-- Name: keep_operator_bills(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.keep_operator_bills() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_OP = 'DELETE' OR TG_TABLE_NAME = 'operator_bill_homes' THEN RAISE EXCEPTION 'A bill can''t be changed once it is made' USING ERRCODE = 'P0001'; END IF;
  IF (NEW.id, NEW.operator_id, NEW.month, NEW.homes, NEW.lines, NEW.total_minor, NEW.created_at) IS DISTINCT FROM
     (OLD.id, OLD.operator_id, OLD.month, OLD.homes, OLD.lines, OLD.total_minor, OLD.created_at)
    OR OLD.status = 'paid' AND (NEW.status, NEW.paid_at) IS DISTINCT FROM (OLD.status, OLD.paid_at)
    OR OLD.invoice_id IS NOT NULL AND NEW.invoice_id IS DISTINCT FROM OLD.invoice_id THEN
    RAISE EXCEPTION 'A bill can''t be changed once it is made' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: keep_operators_out(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.keep_operators_out() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_operator commune_private.operators;
BEGIN
  IF NOT NEW.active THEN RETURN NEW; END IF;
  v_operator := commune_private.commune_operator(NEW.commune_id);
  IF v_operator.id IS NULL THEN RETURN NEW; END IF;
  -- Joining a team takes the same lock, so the two can't cross.
  PERFORM pg_advisory_xact_lock(hashtextextended('operator-person:' || NEW.user_id, 0));
  IF EXISTS (SELECT 1 FROM commune_private.operator_staff s WHERE s.operator_id = v_operator.id AND s.user_id = NEW.user_id AND s.active) THEN
    RAISE EXCEPTION 'You work for %, who pays for this commune, so this account can''t join it.', v_operator.name USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: commune_join_codes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.commune_join_codes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    commune_id uuid NOT NULL,
    kind text NOT NULL,
    token text NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone,
    revoked_at timestamp with time zone,
    revoked_by text,
    request_id uuid NOT NULL,
    short_code text NOT NULL,
    CONSTRAINT commune_join_codes_expiry CHECK (((kind = 'now'::text) = (expires_at IS NOT NULL))),
    CONSTRAINT commune_join_codes_kind_check CHECK ((kind = ANY (ARRAY['sticker'::text, 'now'::text]))),
    CONSTRAINT commune_join_codes_revoked CHECK (((revoked_at IS NULL) = (revoked_by IS NULL))),
    CONSTRAINT commune_join_codes_short_code_check CHECK ((short_code ~ '^[A-Z]{3,4}[A-HJKMNP-Z2-9]{5}$'::text)),
    CONSTRAINT commune_join_codes_token_check CHECK ((token ~ '^[0-9a-f]{32}$'::text))
);


--
-- Name: live_join_code(text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.live_join_code(p_token text) RETURNS public.commune_join_codes
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $_$
  SELECT j.* FROM public.commune_join_codes j JOIN public.communes c ON c.id = j.commune_id
  WHERE p_token ~ '^[0-9a-f]{32}$' AND j.token = p_token AND j.revoked_at IS NULL
    AND (j.expires_at IS NULL OR j.expires_at > now()) AND c.join_mode <> 'off'
    AND EXISTS (SELECT 1 FROM public.commune_members m WHERE m.commune_id = j.commune_id
      AND m.user_id = j.created_by AND m.active AND m.role = 'admin');
$_$;


--
-- Name: lock_fund_membership(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.lock_fund_membership(p_fund_id uuid) RETURNS void
    LANGUAGE sql
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT 1 FROM public.communes co JOIN public.funds f ON f.commune_id=co.id
    WHERE f.id=p_fund_id FOR UPDATE OF co;
$$;


--
-- Name: looks_like_address(text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.looks_like_address(p_text text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT coalesce(p_text ~* '\m[a-z]{1,2}\d[a-z\d]?\s*\d[a-z]{2}\M'
    OR p_text ~* '\d+\s*[a-z]?\s+\S+.*\m(road|street|lane|avenue|close|drive|way|rd|st|ave)\M', false) $$;


--
-- Name: looks_like_contact(text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.looks_like_contact(p_text text) RETURNS boolean
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    SET search_path TO 'public', 'pg_temp'
    AS $_$
  SELECT coalesce(n.v ~* '://|www\.|[^[:space:]@]@[^[:space:]@]'
    OR n.v ~* '[^[:space:].]\.(com|net|org|io|co|uk|me|app|info|biz|xyz|link|ly|ru|top|site|online|shop)([^a-z0-9]|$)'
    OR n.v ~ ('[0-9]([\t\n\v\f\r\u0020-\u0025\u0027-\u002B\u002D-\u002F\u003A\u003C-\u0040\u005B-\u0060\u007B-\u007E'
      || '\u0080-\u00BF\u00D7\u00F7\u1680\u2000-\u2BFF\u3000-\u303F\U0001F000-\U0001FAFF]*[0-9]){8}'), false)
  FROM (SELECT regexp_replace(normalize(p_text, NFKC),
    '[\u00ad\u034f\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufe00-\ufe0f\ufeff]', '', 'g') AS v) n;
$_$;


--
-- Name: mail_operator_payers(uuid, text, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.mail_operator_payers(p_operator_id uuid, p_kind text, p_queued_by text DEFAULT NULL::text) RETURNS void
    LANGUAGE sql
    SET search_path TO 'public', 'pg_temp'
    AS $$
  INSERT INTO commune_private.operator_emails (kind, operator_id, user_id, queued_by)
    SELECT p_kind, p_operator_id, s.user_id, p_queued_by FROM commune_private.operator_staff s WHERE s.operator_id = p_operator_id AND s.active AND s.role IN ('owner', 'billing') $$;


--
-- Name: make_operator_bills(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.make_operator_bills() RETURNS integer
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_month date := date_trunc('month', commune_private.uk_today()::timestamp)::date; v_operator commune_private.operators; v_homes integer; v_quote jsonb; v_bill uuid; v_made integer := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM commune_private.operator_prices WHERE from_on <= v_month) THEN RETURN 0; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('operator-bills', 0));
  FOR v_operator IN SELECT o.* FROM commune_private.operators o WHERE o.status = 'approved' AND commune_private.operator_in_grace(o.payment_failed_at)
    AND NOT EXISTS (SELECT 1 FROM commune_private.operator_bills b WHERE b.operator_id = o.id AND b.month = v_month) ORDER BY o.id LOOP
    SELECT count(*) INTO v_homes FROM commune_private.operator_billable_homes(v_operator.id, v_month);
    CONTINUE WHEN v_homes = 0;
    v_quote := commune_private.operator_quote(v_homes, v_month);
    INSERT INTO commune_private.operator_bills (operator_id, month, homes, lines, total_minor)
      VALUES (v_operator.id, v_month, v_homes, v_quote -> 'lines', (v_quote ->> 'totalMinor')::integer) RETURNING id INTO v_bill;
    INSERT INTO commune_private.operator_bill_homes (bill_id, home_id, reference) SELECT v_bill, h.id, h.reference FROM commune_private.operator_billable_homes(v_operator.id, v_month) h;
    v_made := v_made + 1;
    IF NOT EXISTS (SELECT 1 FROM commune_private.operator_payers p WHERE p.operator_id = v_operator.id AND p.card_last4 IS NOT NULL) THEN
      PERFORM commune_private.operator_payment_failed(v_bill);
    END IF;
  END LOOP;
  RETURN v_made;
END;
$$;


--
-- Name: masked_address(text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.masked_address(p_email text) RETURNS text
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  v_name text := split_part(p_email, '@', 1);
  v_labels text[] := string_to_array(split_part(p_email, '@', 2), '.');
  v_count integer;
  v_ending integer := 1;
BEGIN
  v_count := coalesce(cardinality(v_labels), 0);
  IF v_name = '' OR v_count < 2 OR v_labels[1] = '' OR v_labels[v_count] = '' THEN RETURN NULL; END IF;
  -- Where names are registered under a second level, as in co.uk or com.au.
  IF v_count > 2 AND v_labels[v_count - 1] IN ('ac', 'co', 'com', 'edu', 'gov', 'ltd', 'net', 'nhs', 'org', 'plc', 'sch') THEN
    v_ending := 2;
  END IF;
  RETURN left(v_name, 1) || '•••@' || left(v_labels[1], 1) || '•••.'
    || array_to_string(v_labels[v_count - v_ending + 1 : v_count], '.');
END;
$$;


--
-- Name: member_by_name(uuid, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.member_by_name(p_commune_id uuid, p_name text) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT CASE WHEN count(*) = 1 THEN min(m.user_id) END
  FROM public.commune_members m JOIN commune_private.accounts(ARRAY(SELECT x.user_id FROM public.commune_members x WHERE x.commune_id = p_commune_id AND x.active)) u ON u.id = m.user_id
  WHERE m.commune_id = p_commune_id AND m.active AND btrim(u.name) = btrim(p_name);
$$;


--
-- Name: member_name(text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.member_name(p_user_id text) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT left(coalesce((SELECT u.name FROM commune_private.accounts(ARRAY[p_user_id]) u), 'Member'), 80);
$$;


--
-- Name: member_names(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.member_names(p_commune_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT coalesce(jsonb_object_agg(a.id, left(coalesce(a.name, 'Member'), 80)), '{}'::jsonb)
  FROM commune_private.accounts(ARRAY(SELECT m.user_id FROM public.commune_members m WHERE m.commune_id = p_commune_id)) a;
$$;


--
-- Name: money_correction_reserve(text, text, jsonb); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.money_correction_reserve(p_kind text, p_description text, p_details jsonb) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT CASE
    WHEN p_description IN ('Expense voided', 'Expense corrected', 'Contribution corrected') THEN 'correction'
    WHEN p_kind = 'expenses' AND p_details ->> 'reversed' = 'true' THEN 'reversal'
  END;
$$;


--
-- Name: month_end(date); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.month_end(p_day date) RETURNS date
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$ SELECT (date_trunc('month', p_day::timestamp) + interval '1 month - 1 day')::date $$;


--
-- Name: my_commune_ids(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.my_commune_ids() RETURNS uuid[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT coalesce(array_agg(m.commune_id), '{}') FROM public.commune_members m
    WHERE m.user_id = commune_private.data_api_user_id() AND m.active;
$$;


--
-- Name: new_join_short_code(text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.new_join_short_code(p_commune_name text) RETURNS text
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_word text;
  v_code text;
  v_bytes bytea;
BEGIN
  -- The first word of three letters or more, as the app's own preview has it.
  SELECT upper(left(w, 4)) INTO v_word
    FROM regexp_split_to_table(regexp_replace(coalesce(p_commune_name, ''), '[^A-Za-z ]', '', 'g'), ' +') WITH ORDINALITY AS t(w, n)
    WHERE length(w) >= 3 ORDER BY n LIMIT 1;
  v_word := coalesce(v_word, 'HOME');
  LOOP
    v_bytes := gen_random_bytes(5);
    v_code := v_word;
    FOR i IN 0..4 LOOP
      -- 248 is the largest multiple of 31 a byte can hold; above it, draw again so no character is favoured.
      WHILE get_byte(v_bytes, i) >= 248 LOOP
        v_bytes := set_byte(v_bytes, i, get_byte(gen_random_bytes(1), 0));
      END LOOP;
      v_code := v_code || substr(v_alphabet, get_byte(v_bytes, i) % 31 + 1, 1);
    END LOOP;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.commune_join_codes WHERE short_code = v_code);
  END LOOP;
  RETURN v_code;
END;
$$;


--
-- Name: next_in_rotation(uuid, jsonb, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.next_in_rotation(p_commune_id uuid, p_rotation jsonb, p_current text) RETURNS text
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  WITH r AS (
    SELECT e.value AS user_id, e.ord FROM jsonb_array_elements_text(p_rotation) WITH ORDINALITY e(value, ord)
    WHERE EXISTS (SELECT 1 FROM public.commune_members m WHERE m.commune_id = p_commune_id AND m.user_id = e.value AND m.active)
  ), here AS (
    SELECT coalesce((SELECT e.ord FROM jsonb_array_elements_text(p_rotation) WITH ORDINALITY e(value, ord)
      WHERE e.value = p_current LIMIT 1), 0) AS ord
  )
  SELECT coalesce(
    (SELECT r.user_id FROM r, here WHERE r.ord > here.ord ORDER BY r.ord LIMIT 1),
    (SELECT r.user_id FROM r ORDER BY r.ord LIMIT 1));
$$;


--
-- Name: next_operation_version(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.next_operation_version() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  NEW.version := OLD.version + 1;
  RETURN NEW;
END;
$$;


--
-- Name: normalised_email(text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.normalised_email(p_email text) RETURNS text
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $_$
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
$_$;


--
-- Name: note_commune_change(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.note_commune_change() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_key uuid := (to_jsonb(CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END) ->> TG_ARGV[0])::uuid;
  v_noted text := coalesce(current_setting('commune.changed_communes', true), '');
  v_commune uuid;
BEGIN
  v_commune := CASE TG_ARGV[0]
    WHEN 'id' THEN v_key
    WHEN 'commune_id' THEN v_key
    WHEN 'expense_id' THEN (SELECT e.commune_id FROM public.expenses e WHERE e.id = v_key)
    WHEN 'share_id' THEN (SELECT e.commune_id FROM public.expense_shares s
      JOIN public.expenses e ON e.id = s.expense_id WHERE s.id = v_key)
    WHEN 'fund_id' THEN (SELECT f.commune_id FROM public.funds f WHERE f.id = v_key)
    WHEN 'commitment_id' THEN (SELECT f.commune_id FROM public.fund_commitments c
      JOIN public.funds f ON f.id = c.fund_id WHERE c.id = v_key)
    WHEN 'reminder_id' THEN (SELECT r.commune_id FROM public.reminders r WHERE r.id = v_key)
    WHEN 'announcement_id' THEN (SELECT a.commune_id FROM public.commune_announcements a WHERE a.id = v_key)
    WHEN 'bill_id' THEN (SELECT b.commune_id FROM public.recurring_bills b WHERE b.id = v_key)
  END;
  -- A row whose parent went first, as in a cascading delete, was noted with
  -- its parent.
  IF v_commune IS NULL OR strpos(v_noted, v_commune::text) > 0 THEN
    RETURN NULL;
  END IF;
  INSERT INTO commune_private.commune_changes (commune_id) VALUES (v_commune);
  PERFORM set_config('commune.changed_communes', v_noted || v_commune::text || ' ', true);
  RETURN NULL;
END;
$$;


--
-- Name: note_content(text, text, text, text, text, jsonb); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.note_content(p_title text, p_pill text, p_kicker text, p_lede text, p_body text, p_facts jsonb) RETURNS jsonb
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_title text := btrim(coalesce(p_title, ''));
BEGIN
  IF length(v_title) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'Give the note a title of up to 80 characters' USING ERRCODE = '22023';
  END IF;
  IF length(coalesce(p_pill, '')) > 80 OR length(coalesce(p_kicker, '')) > 120 OR length(coalesce(p_lede, '')) > 200 THEN
    RAISE EXCEPTION 'The note''s type, label or summary is too long' USING ERRCODE = '22023';
  END IF;
  IF length(coalesce(p_body, '')) > 2000 THEN
    RAISE EXCEPTION 'Keep the note to 2000 characters' USING ERRCODE = '22023';
  END IF;
  IF NOT public.valid_note_facts(coalesce(p_facts, '[]'::jsonb)) THEN
    RAISE EXCEPTION 'A note holds up to 30 details of up to 120 characters each' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('title', v_title, 'pill', coalesce(p_pill, ''), 'kicker', coalesce(p_kicker, ''),
    'lede', coalesce(p_lede, ''), 'body', coalesce(p_body, ''), 'facts', coalesce(p_facts, '[]'::jsonb));
END;
$$;


--
-- Name: note_search_excerpt(text, text, text, jsonb); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.note_search_excerpt(p_pill text, p_body text, p_lede text, p_facts jsonb) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT CASE
    WHEN p_pill = 'Wi-Fi' THEN 'Network and password. Open to view connection details.'
    WHEN p_pill = 'Keys / door' THEN 'Access details. Open to view.'
    WHEN p_pill IN ('Contacts', 'Landlord', 'Emergency') THEN 'Contact details. Open to view.'
    WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(p_facts) f
      WHERE f->>0 ~* 'password|passcode|door code|access code|pin code')
      THEN 'Shared details. Open to view.'
    ELSE left(coalesce(nullif(p_body, ''), p_lede, ''), 160)
  END;
$$;


--
-- Name: notify_home(uuid, text, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.notify_home(p_commune_id uuid, p_kind text, p_detail text) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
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


--
-- Name: notify_ledger(uuid, text, text, uuid, text, bigint, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.notify_ledger(p_commune_id uuid, p_recipient text, p_kind text, p_expense_id uuid, p_actor text, p_amount_minor bigint, p_detail text) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF p_recipient IS NULL OR p_actor IS NULL OR p_recipient = p_actor OR NOT EXISTS (SELECT 1 FROM public.commune_members m
      WHERE m.commune_id = p_commune_id AND m.user_id = p_recipient AND m.active) THEN
    RETURN;
  END IF;
  UPDATE public.notifications SET amount_minor = p_amount_minor, detail = left(p_detail, 240), created_at = now()
    WHERE recipient_user_id = p_recipient AND commune_id = p_commune_id AND expense_id = p_expense_id
      AND notice_kind = p_kind AND actor_user_id = p_actor AND read_at IS NULL;
  IF NOT FOUND THEN
    INSERT INTO public.notifications (commune_id, recipient_user_id, notice_kind, expense_id, actor_user_id, amount_minor, detail)
      VALUES (p_commune_id, p_recipient, p_kind, p_expense_id, p_actor, p_amount_minor, left(p_detail, 240));
  END IF;
END;
$$;


--
-- Name: notify_pledge(uuid, text, text, uuid, text, bigint, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.notify_pledge(p_commune_id uuid, p_recipient text, p_kind text, p_commitment_id uuid, p_actor text, p_amount_minor bigint, p_detail text) RETURNS void
    LANGUAGE sql
    SET search_path TO 'public', 'pg_temp'
    AS $$
  UPDATE public.notifications SET amount_minor = p_amount_minor, detail = left(p_detail, 240), created_at = now()
    WHERE recipient_user_id = p_recipient AND commune_id = p_commune_id AND commitment_id = p_commitment_id
      AND notice_kind = p_kind AND actor_user_id = p_actor AND read_at IS NULL
      AND p_recipient <> p_actor AND EXISTS (SELECT 1 FROM public.commune_members m
        WHERE m.commune_id = p_commune_id AND m.user_id = p_recipient AND m.active);
  INSERT INTO public.notifications (commune_id, recipient_user_id, notice_kind, commitment_id, actor_user_id, amount_minor, detail)
  SELECT p_commune_id, p_recipient, p_kind, p_commitment_id, p_actor, p_amount_minor, left(p_detail, 240)
  WHERE p_recipient <> p_actor AND EXISTS (SELECT 1 FROM public.commune_members m
    WHERE m.commune_id = p_commune_id AND m.user_id = p_recipient AND m.active)
    AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.recipient_user_id = p_recipient
      AND n.commune_id = p_commune_id AND n.commitment_id = p_commitment_id AND n.notice_kind = p_kind
      AND n.actor_user_id = p_actor AND n.read_at IS NULL);
$$;


--
-- Name: occurrence_reason(text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.occurrence_reason(p_reason text) RETURNS text
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  IF length(v_reason) > 200 THEN
    RAISE EXCEPTION 'Keep the reason to 200 characters' USING ERRCODE = '22023';
  END IF;
  RETURN v_reason;
END;
$$;


--
-- Name: occurrence_result(uuid, boolean, uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.occurrence_result(p_id uuid, p_duplicate boolean, p_operation_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT jsonb_build_object('id', p_id, 'duplicate', p_duplicate, 'date', o.date,
    'assignee', CASE WHEN o.assignee_id IS NULL THEN o.assignee ELSE commune_private.member_name(o.assignee_id) END,
    'assigneeId', o.assignee_id, 'turnOwnerId', o.turn_owner_id, 'status', o.status)
  FROM public.commune_operations o WHERE o.id = p_operation_id;
$$;


--
-- Name: operation_content(text, text, text, date, time without time zone, boolean, text, jsonb, text, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.operation_content(p_kind text, p_category text, p_title text, p_date date, p_time time without time zone, p_all_day boolean, p_assignee_id text, p_rotation_ids jsonb, p_repeat text, p_notes text) RETURNS jsonb
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_title text := btrim(coalesce(p_title, ''));
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('task', 'event') THEN
    RAISE EXCEPTION 'Choose a task or an event' USING ERRCODE = '22023';
  END IF;
  IF p_category IS NULL OR p_category NOT IN ('chore', 'delivery', 'visit', 'appointment', 'other') THEN
    RAISE EXCEPTION 'Choose what kind of event this is' USING ERRCODE = '22023';
  END IF;
  IF length(v_title) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'Give it a title of up to 80 characters' USING ERRCODE = '22023';
  END IF;
  IF p_date IS NULL OR p_all_day IS NULL THEN
    RAISE EXCEPTION 'Choose a date, and all day or a time' USING ERRCODE = '22023';
  END IF;
  IF p_repeat IS NULL OR p_repeat NOT IN ('none', 'weekly', 'monthly') THEN
    RAISE EXCEPTION 'Choose how often it repeats' USING ERRCODE = '22023';
  END IF;
  IF length(coalesce(p_notes, '')) > 1000 THEN
    RAISE EXCEPTION 'Keep the details to 1000 characters' USING ERRCODE = '22023';
  END IF;
  -- Keys are the column names, so jsonb_populate_record can read it back.
  RETURN jsonb_build_object('kind', p_kind, 'category', p_category, 'title', v_title, 'date', p_date,
    'time', p_time, 'all_day', p_all_day, 'assignee_id', nullif(p_assignee_id, ''),
    'rotation_ids', CASE WHEN p_rotation_ids = '[]'::jsonb THEN NULL ELSE p_rotation_ids END,
    'repeat', p_repeat, 'notes', coalesce(p_notes, ''));
END;
$$;


--
-- Name: operator_answer(uuid, text, jsonb); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.operator_answer(p_request_id uuid, p_command text, p_result jsonb) RETURNS jsonb
    LANGUAGE sql
    SET search_path TO 'public', 'pg_temp'
    AS $$
  INSERT INTO commune_private.operator_commands (actor, request_id, command, result)
    VALUES (commune_private.data_api_user_id(), p_request_id, p_command, p_result) RETURNING result $$;


--
-- Name: operator_bill_progress(uuid, text, text, boolean, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.operator_bill_progress(p_bill_id uuid, p_invoice_id text, p_invoice_url text, p_sent boolean, p_error text) RETURNS void
    LANGUAGE sql
    SET search_path TO 'public', 'pg_temp'
    AS $$
  UPDATE commune_private.operator_bills SET invoice_id = coalesce(invoice_id, p_invoice_id), invoice_url = coalesce(p_invoice_url, invoice_url),
    sent_at = CASE WHEN p_sent THEN coalesce(sent_at, now()) ELSE sent_at END, last_error = left(p_error, 500) WHERE id = p_bill_id $$;


--
-- Name: operator_homes; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.operator_homes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    operator_id uuid NOT NULL,
    reference text NOT NULL,
    building text NOT NULL,
    moving_on date,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    removed_at timestamp with time zone,
    CONSTRAINT operator_homes_building_check CHECK (((length(building) >= 1) AND (length(building) <= 30))),
    CONSTRAINT operator_homes_reference_check CHECK (((length(reference) >= 1) AND (length(reference) <= 24)))
);


--
-- Name: operator_billable_homes(uuid, date); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.operator_billable_homes(p_operator_id uuid, p_month date) RETURNS SETOF commune_private.operator_homes
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  WITH midnight AS (SELECT p_month::timestamp AT TIME ZONE 'Europe/London' AS at)
  SELECT h.* FROM commune_private.operator_homes h, midnight
  WHERE h.operator_id = p_operator_id AND (
    EXISTS (SELECT 1 FROM commune_private.home_tenancies t WHERE t.home_id = h.id AND t.status IN ('yes', 'ended') AND t.commune_id IS NOT NULL
      AND t.answered_at < midnight.at AND (t.starts_on IS NULL OR t.starts_on <= p_month)
      AND (t.ends_on IS NULL OR t.ends_on >= p_month) AND (t.ended_at IS NULL OR t.ended_at >= midnight.at))
    -- Stopped by the operator in the month before, and never on a bill.
    OR (EXISTS (SELECT 1 FROM commune_private.operator_prices WHERE from_on < p_month)
      AND EXISTS (SELECT 1 FROM commune_private.home_tenancies t WHERE t.home_id = h.id AND t.status = 'yes'
        AND t.ends_on >= (p_month - interval '1 month')::date AND t.ends_on < p_month AND (t.starts_on IS NULL OR t.starts_on <= t.ends_on)
        AND t.answered_at >= (p_month - interval '1 month') AT TIME ZONE 'Europe/London')
      AND NOT EXISTS (SELECT 1 FROM commune_private.operator_bill_homes x JOIN commune_private.operator_bills b ON b.id = x.bill_id
        WHERE x.home_id = h.id AND b.month = (p_month - interval '1 month')::date))) $$;


--
-- Name: operator_command(uuid, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.operator_command(p_request_id uuid, p_command text) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.data_api_user_id(); v_row commune_private.operator_commands;
BEGIN
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'Request id required' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('operator-command:' || v_actor || ':' || p_request_id, 0));
  SELECT * INTO v_row FROM commune_private.operator_commands WHERE actor = v_actor AND request_id = p_request_id;
  IF v_row.command <> p_command THEN RAISE EXCEPTION 'That request was already used for something else' USING ERRCODE = '22023'; END IF;
  RETURN v_row.result;
END;
$$;


--
-- Name: operator_email_details(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.operator_email_details(p_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_mail commune_private.operator_emails; v_operator commune_private.operators; v_account record; v_to text; v_more jsonb := '{}'::jsonb;
BEGIN
  SELECT * INTO v_mail FROM commune_private.operator_emails WHERE id = p_id;
  SELECT * INTO v_operator FROM commune_private.operators WHERE id = v_mail.operator_id;
  IF v_mail.user_id IS NOT NULL THEN
    SELECT * INTO v_account FROM commune_private.accounts(ARRAY[v_mail.user_id]);
    IF v_account."emailVerified" IS NOT TRUE THEN RETURN NULL; END IF;
    v_to := v_account.email;
  ELSE
    v_to := v_mail.email;
  END IF;
  IF v_to IS NULL OR EXISTS (SELECT 1 FROM public.email_suppressions x WHERE x.email = lower(v_to)) THEN RETURN NULL; END IF;
  IF v_mail.kind = 'home_invite' THEN
    SELECT jsonb_build_object('reference', h.reference, 'expiresAt', t.expires_at, 'startsOn', t.starts_on, 'inviteId', t.id) INTO v_more
      FROM commune_private.home_tenancies t JOIN commune_private.operator_homes h ON h.id = t.home_id
      WHERE t.id = v_mail.subject_id AND t.status = 'invited' AND t.expires_at > now() AND v_operator.status = 'approved';
  ELSIF v_mail.kind = 'staff_invite' THEN
    SELECT jsonb_build_object('role', i.role, 'expiresAt', i.expires_at, 'by', commune_private.member_name(i.invited_by)) INTO v_more
      FROM commune_private.operator_staff_invites i WHERE i.id = v_mail.subject_id AND i.status = 'open' AND i.expires_at > now() AND v_operator.status <> 'closed';
  ELSIF v_mail.kind = 'check_waiting' THEN
    IF v_operator.status <> 'checking' THEN RETURN NULL; END IF;
  ELSIF v_mail.kind = 'decided' THEN
    IF v_operator.status = 'checking' THEN RETURN NULL; END IF;
    v_more := jsonb_build_object('status', v_operator.status, 'note', v_operator.decision_note);
  ELSIF v_mail.kind = 'repair_urgent' THEN
    SELECT jsonb_build_object('title', r.title, 'reference', h.reference) INTO v_more FROM commune_private.home_repairs r JOIN commune_private.operator_homes h ON h.id = r.home_id
      WHERE r.id = v_mail.subject_id AND r.status = 'new' AND EXISTS (SELECT 1 FROM commune_private.operator_staff s WHERE s.operator_id = v_operator.id AND s.user_id = v_mail.user_id AND s.active);
  ELSIF v_mail.kind = 'visit_asked' THEN
    -- About their own front door, so it goes even with reminder emails off; it
    -- stops when the visit is answered, moved or called off, or they leave.
    SELECT jsonb_build_object('why', v.why, 'when', commune_private.visit_words(v.visit_on, v.visit_from)) INTO v_more
      FROM commune_private.home_visits v JOIN commune_private.home_tenancies t ON t.id = v.tenancy_id JOIN public.commune_members m ON m.commune_id = t.commune_id AND m.user_id = v_mail.user_id AND m.active
      WHERE v.id = v_mail.subject_id AND v.status = 'asked' AND v.visit_on >= commune_private.uk_today() AND commune_private.tenancy_live(t.status, t.ends_on, t.commune_id);
  ELSIF v_mail.kind = 'certificates_due' THEN
    SELECT jsonb_build_object('certificates', jsonb_agg(jsonb_build_object('reference', h.reference, 'kind', c.kind, 'dueOn', c.due_on) ORDER BY c.due_on, h.reference)) INTO v_more
      FROM commune_private.home_certificate_reminders d JOIN commune_private.home_certificates c ON c.id = d.certificate_id JOIN commune_private.operator_homes h ON h.id = c.home_id
      WHERE h.operator_id = v_operator.id AND h.removed_at IS NULL AND c.replaced_at IS NULL AND d.queued_on = (v_mail.created_at AT TIME ZONE 'Europe/London')::date
        AND EXISTS (SELECT 1 FROM commune_private.operator_staff s WHERE s.operator_id = v_operator.id AND s.user_id = v_mail.user_id AND s.active)
      HAVING count(*) > 0;
  ELSIF v_mail.kind = 'billing_opens' THEN
    SELECT jsonb_build_object('opensOn', p.from_on, 'bands', p.bands) INTO v_more FROM commune_private.operator_prices p
      WHERE p.from_on > commune_private.uk_today() AND v_operator.status = 'approved' AND commune_private.pays_for_operator(v_operator.id, v_mail.user_id)
      ORDER BY p.from_on LIMIT 1;
  ELSIF v_mail.kind IN ('payment_failed', 'payment_last_week') THEN
    SELECT jsonb_build_object('totalMinor', sum(b.total_minor), 'card', max(c.card_brand || ' ending ' || c.card_last4), 'until', (v_operator.payment_failed_at + interval '14 days')) INTO v_more
      FROM commune_private.operator_bills b LEFT JOIN commune_private.operator_payers c ON c.operator_id = b.operator_id
      WHERE b.operator_id = v_operator.id AND b.status = 'open' AND v_operator.payment_failed_at IS NOT NULL AND commune_private.pays_for_operator(v_operator.id, v_mail.user_id)
      HAVING count(*) > 0;
  ELSE
    RETURN NULL;
  END IF;
  IF v_more IS NULL THEN RETURN NULL; END IF;
  RETURN v_more || jsonb_build_object('kind', v_mail.kind, 'email', v_to, 'operator', v_operator.name);
END;
$$;


--
-- Name: operator_for(text[], boolean); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.operator_for(p_roles text[], p_approved boolean DEFAULT false) RETURNS commune_private.operators
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_operator commune_private.operators; v_role text;
BEGIN
  SELECT s.role INTO v_role FROM commune_private.operator_staff s WHERE s.user_id = commune_private.data_api_user_id() AND s.active;
  SELECT o.* INTO v_operator FROM commune_private.operator_staff s JOIN commune_private.operators o ON o.id = s.operator_id
    WHERE s.user_id = commune_private.data_api_user_id() AND s.active;
  IF v_operator.id IS NULL OR v_operator.status = 'closed' OR NOT (v_role = 'owner' OR v_role = ANY (p_roles)) THEN
    RAISE EXCEPTION 'Your role doesn''t cover this. Ask an owner on your team.' USING ERRCODE = '42501';
  END IF;
  IF p_approved AND v_operator.status <> 'approved' THEN
    RAISE EXCEPTION 'This opens once we''ve checked your business.' USING ERRCODE = 'P0001';
  END IF;
  RETURN v_operator;
END;
$$;


--
-- Name: operator_home(uuid, uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.operator_home(p_operator_id uuid, p_home_id uuid) RETURNS commune_private.operator_homes
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_home commune_private.operator_homes;
BEGIN
  SELECT * INTO v_home FROM commune_private.operator_homes WHERE id = p_home_id AND operator_id = p_operator_id AND removed_at IS NULL FOR UPDATE;
  IF v_home.id IS NULL THEN RAISE EXCEPTION 'That home isn''t in your list' USING ERRCODE = '42501'; END IF;
  RETURN v_home;
END;
$$;


--
-- Name: operator_in_grace(timestamp with time zone); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.operator_in_grace(p_failed_at timestamp with time zone) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$ SELECT p_failed_at IS NULL OR p_failed_at > now() - interval '14 days' $$;


--
-- Name: operator_note(uuid, text, text, uuid, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.operator_note(p_operator_id uuid, p_actor text, p_kind text, p_home_id uuid DEFAULT NULL::uuid, p_detail text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_home text;
BEGIN
  INSERT INTO commune_private.operator_log (operator_id, actor, kind, home_id, detail) VALUES (p_operator_id, p_actor, p_kind, p_home_id, left(p_detail, 240));
  IF p_kind IN ('repair_urgent', 'visit_yes', 'visit_other', 'job_booked', 'job_fixed') THEN
    SELECT reference INTO v_home FROM commune_private.operator_homes WHERE id = p_home_id;
    PERFORM commune_private.queue_phone_alerts(
      ARRAY(SELECT s.user_id FROM commune_private.operator_staff s WHERE s.operator_id = p_operator_id AND s.active
        AND s.role = ANY (CASE WHEN p_kind IN ('visit_yes', 'visit_other') THEN ARRAY['owner', 'repairs', 'homes'] ELSE ARRAY['owner', 'repairs'] END)), 'landlord',
      CASE p_kind WHEN 'repair_urgent' THEN 'Urgent repair: ' || v_home WHEN 'visit_yes' THEN v_home || ' said yes to your visit'
        WHEN 'job_booked' THEN 'Booked: ' || v_home WHEN 'job_fixed' THEN 'Fixed: ' || v_home ELSE v_home || ' suggested another time' END,
      p_detail, CASE WHEN p_kind IN ('visit_yes', 'visit_other') THEN '/landlord/visits' ELSE '/landlord/repairs' END, NULL, p_kind = 'repair_urgent');
  END IF;
END;
$$;


--
-- Name: operator_payer(text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.operator_payer(p_user_id text) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT jsonb_build_object('operatorId', o.id, 'name', o.name, 'email', commune_private.verified_email(p_user_id), 'customerId', p.customer_id)
  FROM commune_private.operators o LEFT JOIN commune_private.operator_payers p ON p.operator_id = o.id
  WHERE commune_private.pays_for_operator(o.id, p_user_id) AND EXISTS (SELECT 1 FROM commune_private.operator_prices)
    -- An account that closed still owes what it owes.
    AND (o.status = 'approved' OR EXISTS (SELECT 1 FROM commune_private.operator_bills b WHERE b.operator_id = o.id AND b.status = 'open')) $$;


--
-- Name: operator_payment_failed(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.operator_payment_failed(p_bill_id uuid) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_operator uuid;
BEGIN
  UPDATE commune_private.operator_bills SET failed_at = now() WHERE id = p_bill_id AND status = 'open' AND failed_at IS NULL RETURNING operator_id INTO v_operator;
  -- Stripe tries a card more than once. The operator hears about the first.
  IF v_operator IS NULL THEN RETURN; END IF;
  UPDATE commune_private.operators SET payment_failed_at = coalesce(payment_failed_at, now()) WHERE id = v_operator;
  PERFORM commune_private.operator_note(v_operator, NULL, 'payment_failed');
  PERFORM commune_private.mail_operator_payers(v_operator, 'payment_failed');
END;
$$;


--
-- Name: operator_quote(integer, date); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.operator_quote(p_homes integer, p_month date) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  WITH price AS (SELECT bands FROM commune_private.operator_prices WHERE from_on <= p_month ORDER BY from_on DESC LIMIT 1),
  band AS (
    SELECT b.ordinality AS place, (b.value ->> 'eachMinor')::integer AS each_minor, coalesce((b.value ->> 'upTo')::integer, p_homes) AS up_to,
      coalesce(lag((b.value ->> 'upTo')::integer) OVER (ORDER BY b.ordinality), 0) AS after
    FROM price, jsonb_array_elements(price.bands) WITH ORDINALITY b),
  part AS (SELECT place, each_minor, least(p_homes, up_to) - after AS homes FROM band WHERE least(p_homes, up_to) > after)
  SELECT CASE WHEN EXISTS (SELECT 1 FROM price) THEN jsonb_build_object('homes', p_homes, 'totalMinor', coalesce(sum(homes * each_minor), 0),
    'lines', coalesce(jsonb_agg(jsonb_build_object('homes', homes, 'eachMinor', each_minor) ORDER BY place), '[]'::jsonb)) END FROM part $$;


--
-- Name: pay_links_for(text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.pay_links_for(p_user_id text) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('provider', l.provider, 'handle', l.handle,
      'accountName', l.account_name, 'sortCode', l.sort_code, 'accountNumber', l.account_number,
      'preferred', l.preferred, 'updatedAt', l.updated_at)
    ORDER BY l.preferred DESC, array_position(ARRAY['monzo', 'paypal', 'revolut', 'bank'], l.provider)), '[]'::jsonb)
  FROM public.member_pay_links l WHERE l.user_id = p_user_id;
$$;


--
-- Name: payment_report_result(uuid, boolean); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.payment_report_result(p_id uuid, p_duplicate boolean) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT jsonb_build_object('id', r.id, 'duplicate', p_duplicate, 'status', r.status, 'receiptId', r.receipt_id,
    'settledMinor', s.settled_minor, 'outstandingMinor', s.amount_minor - s.settled_minor)
  FROM public.expense_share_payment_reports r JOIN public.expense_shares s ON s.id = r.share_id WHERE r.id = p_id;
$$;


--
-- Name: pays_for_operator(uuid, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.pays_for_operator(p_operator_id uuid, p_user_id text) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (SELECT 1 FROM commune_private.operator_staff s WHERE s.operator_id = p_operator_id AND s.user_id = p_user_id AND s.active AND s.role IN ('owner', 'billing')) $$;


--
-- Name: place_of(text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.place_of(p_text text) RETURNS TABLE(town text, district text)
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE v_code text[] := regexp_match(upper(coalesce(p_text, '')), '(?:^|[^A-Z0-9])([A-Z]{1,2})([0-9][A-Z0-9]?) ?[0-9][A-Z]{2}(?:$|[^A-Z0-9])');
BEGIN
  IF v_code IS NOT NULL THEN
    RETURN QUERY SELECT a.town, a.area || v_code[2] FROM commune_private.postcode_areas a WHERE a.area = v_code[1];
    IF FOUND THEN RETURN; END IF;
  END IF;
  -- No postcode: the last town named, as in "12 York Road, Leeds". "York Road" on
  -- its own is a street, and a town that is also a word needs its capital.
  RETURN QUERY SELECT t.town, NULL::text FROM commune_private.towns t
    WHERE CASE WHEN t.town IN ('Bath', 'Nice', 'Reading', 'Split') THEN p_text ~ ('(^|[^[:alpha:]])' || t.town || '($|[^[:alpha:]])')
      ELSE lower(coalesce(p_text, '')) ~ ('(^|[^[:alpha:]])' || lower(t.town) || '($|[^[:alpha:]])') END
      AND lower(p_text) !~ (lower(t.town) || ' (road|rd|street|st|avenue|ave|lane|close|way|terrace|place|drive|gardens|grove|court)($|[^[:alpha:]])(?!.*' || lower(t.town) || ')')
    ORDER BY length(p_text) - position(reverse(lower(t.town)) IN reverse(lower(p_text))) DESC, length(t.town) DESC LIMIT 1;
END;
$_$;


--
-- Name: plan_covers(text, timestamp with time zone); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.plan_covers(p_status text, p_ends timestamp with time zone) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT p_status = 'billing_issue'
    OR (p_status IN ('trial', 'active', 'ending') AND (p_ends IS NULL OR p_ends > now() - interval '1 day'));
$$;


--
-- Name: plan_limits(text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.plan_limits(p_plan text) RETURNS TABLE(communes integer, people integer)
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT CASE p_plan WHEN 'standard' THEN 1 WHEN 'pro' THEN 3 WHEN 'collective' THEN 5 END,
         CASE p_plan WHEN 'standard' THEN 8 WHEN 'pro' THEN 30 WHEN 'collective' THEN 100 END;
$$;


--
-- Name: plan_notice_details(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.plan_notice_details(p_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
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


--
-- Name: project_share_settlement(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.project_share_settlement(p_share_id uuid) RETURNS bigint
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_total bigint; v_settled bigint;
BEGIN
  SELECT coalesce(sum(r.amount_minor), 0) INTO v_total FROM public.expense_share_receipts r
    WHERE r.share_id = p_share_id AND r.reversed_at IS NULL;
  UPDATE public.expense_shares s SET settled_minor = v_total,
      settled_at = CASE WHEN v_total < s.amount_minor THEN NULL
        WHEN s.settled_minor >= s.amount_minor THEN coalesce(s.settled_at, now()) ELSE now() END
    WHERE s.id = p_share_id RETURNING s.settled_minor INTO v_settled;
  RETURN v_settled;
END;
$$;


--
-- Name: prune_delivery_records(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.prune_delivery_records() RETURNS jsonb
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


--
-- Name: queue_certificate_reminders(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.queue_certificate_reminders() RETURNS integer
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_today date := commune_private.uk_today(); v_count integer;
BEGIN
  WITH due AS (
    INSERT INTO commune_private.home_certificate_reminders (certificate_id, days, queued_on)
      SELECT c.id, (SELECT min(d) FROM unnest(ARRAY[60, 30, 7]) d WHERE c.due_on - v_today <= d), v_today
      FROM commune_private.home_certificates c JOIN commune_private.operator_homes h ON h.id = c.home_id AND h.removed_at IS NULL
        JOIN commune_private.operators o ON o.id = h.operator_id AND o.status = 'approved'
      WHERE c.replaced_at IS NULL AND c.due_on - v_today BETWEEN 0 AND 60
      ON CONFLICT DO NOTHING RETURNING certificate_id
  )
  INSERT INTO commune_private.operator_emails (kind, operator_id, user_id)
    SELECT DISTINCT 'certificates_due', h.operator_id, s.user_id FROM due JOIN commune_private.home_certificates c ON c.id = due.certificate_id
      JOIN commune_private.operator_homes h ON h.id = c.home_id JOIN commune_private.operator_staff s ON s.operator_id = h.operator_id AND s.active AND s.role IN ('owner', 'repairs')
    WHERE NOT EXISTS (SELECT 1 FROM commune_private.operator_emails e WHERE e.kind = 'certificates_due' AND e.user_id = s.user_id AND (e.created_at AT TIME ZONE 'Europe/London')::date = v_today);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;


--
-- Name: queue_payment_reminders(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.queue_payment_reminders() RETURNS integer
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_operator uuid; v_count integer := 0;
BEGIN
  FOR v_operator IN SELECT o.id FROM commune_private.operators o WHERE o.payment_failed_at <= now() - interval '7 days' AND commune_private.operator_in_grace(o.payment_failed_at)
    AND NOT EXISTS (SELECT 1 FROM commune_private.operator_emails e WHERE e.operator_id = o.id AND e.kind = 'payment_last_week' AND e.created_at > o.payment_failed_at) FOR UPDATE SKIP LOCKED LOOP
    PERFORM commune_private.mail_operator_payers(v_operator, 'payment_last_week');
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$$;


--
-- Name: queue_phone_alerts(text[], text, text, text, text, uuid, boolean); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.queue_phone_alerts(p_people text[], p_kind text, p_title text, p_body text, p_opens text, p_commune_id uuid, p_urgent boolean) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub';
BEGIN
  INSERT INTO commune_private.phone_alerts (token, title, body, opens, commune_id, urgent, queued_by)
    SELECT token, left(p_title, 80), left(p_body, 180), p_opens, p_commune_id, p_urgent, v_actor FROM commune_private.phones
    WHERE user_id = ANY (p_people) AND user_id IS DISTINCT FROM v_actor AND p_kind = ANY (kinds);
END;
$$;


--
-- Name: queue_plan_notices(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.queue_plan_notices() RETURNS integer
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_settings commune_private.plan_settings;
  v_ahead constant interval := interval '54 hours';
  v_trials integer;
  v_pauses integer := 0;
BEGIN
  SELECT * INTO v_settings FROM commune_private.plan_settings;
  IF NOT v_settings.remind_hosts THEN RETURN 0; END IF;
  WITH due AS (
    INSERT INTO commune_private.plan_notices (user_id, kind, due_at)
      SELECT h.user_id, 'trial_ending', h.period_ends_at FROM commune_private.host_plans h
      WHERE h.status = 'trial' AND NOT h.sandbox AND h.period_ends_at > now() AND h.period_ends_at <= now() + v_ahead
      ON CONFLICT (user_id, kind, due_at) DO NOTHING
      RETURNING user_id, due_at
  ), told AS (
    INSERT INTO public.notifications (commune_id, recipient_user_id, actor_user_id, notice_kind, detail)
      SELECT h.commune_id, d.user_id, d.user_id, 'trial_ending', 'Ends on ' || to_char(d.due_at AT TIME ZONE 'Europe/London', 'Dy FMDD Mon')
      FROM due d CROSS JOIN LATERAL commune_private.host_communes(d.user_id) h WHERE h.place = 1
  )
  SELECT count(*) INTO v_trials FROM due;
  -- A commune that is covered after all, or a pause called off or begun, needs no warning.
  DELETE FROM public.notifications n WHERE n.notice_kind = 'commune_pausing'
    AND (v_settings.pause_from IS NULL OR v_settings.pause_from <= now() OR commune_private.uncovered_reason(n.commune_id) IS NULL);
  IF v_settings.pause_from > now() AND v_settings.pause_from <= now() + v_ahead THEN
    WITH uncovered AS MATERIALIZED (
      SELECT c.id, commune_private.commune_host(c.id) AS host FROM public.communes c
      WHERE commune_private.commune_host(c.id) IS NOT NULL AND commune_private.uncovered_reason(c.id) IS NOT NULL
    ), due AS (
      INSERT INTO commune_private.plan_notices (user_id, kind, due_at)
        SELECT DISTINCT host, 'pausing', v_settings.pause_from FROM uncovered
        ON CONFLICT (user_id, kind, due_at) DO NOTHING
        RETURNING user_id, due_at
    ), told AS (
      INSERT INTO public.notifications (commune_id, recipient_user_id, actor_user_id, notice_kind, detail)
        SELECT u.id, d.user_id, d.user_id, 'commune_pausing', 'Pauses on ' || to_char(d.due_at AT TIME ZONE 'Europe/London', 'Dy FMDD Mon')
        FROM due d JOIN uncovered u ON u.host = d.user_id
    )
    SELECT count(*) INTO v_pauses FROM due;
  END IF;
  RETURN v_trials + v_pauses;
END;
$$;


--
-- Name: read_places(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.read_places() RETURNS void
    LANGUAGE sql
    SET search_path TO 'public', 'pg_temp'
    AS $$
  INSERT INTO commune_private.commune_places (commune_id, read_from, town, district)
  SELECT c.id, md5(c.address || '|' || c.destination), p.town, p.district
    FROM public.communes c LEFT JOIN commune_private.commune_places k ON k.commune_id = c.id
    LEFT JOIN LATERAL commune_private.place_of(CASE WHEN c.kind = 'trip' THEN c.destination ELSE c.address END) p ON true
    WHERE k.commune_id IS NULL OR k.read_from <> md5(c.address || '|' || c.destination)
  ON CONFLICT (commune_id) DO UPDATE SET read_from = excluded.read_from, town = excluded.town, district = excluded.district $$;


--
-- Name: reassign_departed_member(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.reassign_departed_member() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_op public.commune_operations%ROWTYPE;
  v_rotation jsonb; v_next text; v_turn_owner text; v_name text := commune_private.member_name(NEW.user_id);
  v_actor text := coalesce(nullif(commune_private.data_api_user_id(), ''), NEW.user_id);
BEGIN
  FOR v_op IN SELECT * FROM public.commune_operations o WHERE o.commune_id = NEW.commune_id AND o.deleted_at IS NULL
      AND (o.assignee_id = NEW.user_id OR o.rotation_ids ? NEW.user_id OR o.turn_owner_id = NEW.user_id)
      ORDER BY o.id FOR UPDATE LOOP
    SELECT jsonb_agg(e.value ORDER BY e.ord) INTO v_rotation
      FROM jsonb_array_elements_text(v_op.rotation_ids) WITH ORDINALITY e(value, ord) WHERE e.value <> NEW.user_id;
    v_next := v_op.assignee_id;
    v_turn_owner := CASE WHEN v_op.turn_owner_id = NEW.user_id THEN NULL ELSE v_op.turn_owner_id END;
    IF v_op.assignee_id = NEW.user_id THEN
      IF v_turn_owner IS NOT NULL THEN
        v_next := v_turn_owner;
        v_turn_owner := NULL;
      ELSE
        v_next := CASE WHEN v_op.rotation_ids IS NULL THEN NULL
          ELSE commune_private.next_in_rotation(v_op.commune_id, v_op.rotation_ids, NEW.user_id) END;
      END IF;
    END IF;
    PERFORM set_config('commune.occurrence_event', 'on', true);
    UPDATE public.commune_operations SET assignee_id = v_next,
        assignee = CASE WHEN v_next IS NULL THEN NULL ELSE commune_private.member_name(v_next) END,
        turn_owner_id = v_turn_owner,
        rotation_ids = v_rotation,
        rotation = CASE WHEN v_rotation IS NULL THEN NULL ELSE
          (SELECT jsonb_agg(commune_private.member_name(e.value) ORDER BY e.ord) FROM jsonb_array_elements_text(v_rotation) WITH ORDINALITY e(value, ord)) END,
        updated_at = now()
      WHERE id = v_op.id;
    PERFORM set_config('commune.occurrence_event', 'off', true);
    IF v_op.assignee_id = NEW.user_id THEN
      INSERT INTO public.commune_events (commune_id, actor_id, kind, entity_id, title, description)
        VALUES (v_op.commune_id, v_actor, 'operations', v_op.id, v_op.title,
          left(v_name || ' left. ' || CASE WHEN v_next IS NULL THEN 'Now unassigned' ELSE 'Now with ' || commune_private.member_name(v_next) END, 240));
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;


--
-- Name: record_commune_change(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.record_commune_change() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_commune uuid;v_title text;v_entity uuid;v_kind text;v_description text;v_details jsonb:='{}';
BEGIN
  IF TG_TABLE_NAME IN ('commune_operations','recurring_bills') AND current_setting('commune.occurrence_event', true)='on' THEN RETURN NEW; END IF;
  v_kind:=CASE TG_TABLE_NAME WHEN 'fund_commitments' THEN 'funds' WHEN 'fund_contributions' THEN 'funds' WHEN 'commune_members' THEN 'members'
    WHEN 'recurring_bills' THEN 'recurring' WHEN 'split_templates' THEN 'templates' WHEN 'commune_notes' THEN 'notes' WHEN 'commune_operations' THEN 'operations' WHEN 'expense_shares' THEN 'expenses' ELSE 'funds' END;
  IF TG_TABLE_NAME='fund_commitments' THEN
    SELECT f.commune_id,f.name INTO v_commune,v_title FROM public.funds f WHERE f.id=NEW.fund_id;v_entity:=NEW.fund_id;
    v_description:=CASE WHEN TG_OP='INSERT' THEN 'Pledge made' WHEN NEW.cancelled_at IS NOT NULL THEN 'Pledge cancelled' ELSE 'Pledge updated' END;
  ELSIF TG_TABLE_NAME='fund_contributions' THEN
    SELECT f.commune_id,f.name,f.id INTO v_commune,v_title,v_entity FROM public.fund_commitments c JOIN public.funds f ON f.id=c.fund_id WHERE c.id=NEW.commitment_id;
    v_description:=CASE WHEN NEW.voided_at IS NOT NULL THEN 'Contribution corrected' ELSE 'Contribution recorded' END;
  ELSIF TG_TABLE_NAME='commune_members' THEN
    v_commune:=NEW.commune_id;v_entity:=NEW.commune_id;
    SELECT coalesce(u.name,'Member') INTO v_title FROM commune_private.accounts(ARRAY[NEW.user_id]) u;
    v_description:=CASE WHEN NOT NEW.active THEN 'Membership ended' WHEN TG_OP='INSERT' THEN 'Joined the commune' ELSE 'Membership updated' END;
  ELSIF TG_TABLE_NAME='expense_shares' THEN
    IF NEW.settled_minor=OLD.settled_minor THEN RETURN NEW; END IF;
    SELECT e.commune_id,e.title,e.id INTO v_commune,v_title,v_entity FROM public.expenses e WHERE e.id=NEW.expense_id;v_description:='Share confirmed received';
  ELSE
    v_commune:=NEW.commune_id;v_entity:=NEW.id;
    IF TG_TABLE_NAME IN ('funds','split_templates') THEN v_title:=NEW.name;
    ELSE v_title:=NEW.title; END IF;
    v_description:=CASE WHEN TG_OP='INSERT' THEN 'Created' ELSE 'Updated' END;
  END IF;
  IF TG_TABLE_NAME NOT IN ('commune_notes','commune_operations') THEN
    v_details:=jsonb_build_object('before',CASE WHEN TG_OP='UPDATE' THEN to_jsonb(OLD) ELSE NULL END,'after',to_jsonb(NEW));
  END IF;
  INSERT INTO public.commune_events(commune_id,actor_id,kind,entity_id,title,description,details)
    VALUES(v_commune,commune_private.data_api_user_id(),v_kind,v_entity,coalesce(v_title,'Shared record'),v_description,v_details);
  RETURN NEW;
END;
$$;


--
-- Name: record_note_revision(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.record_note_revision() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub';
BEGIN
  IF NEW.commune_id IS DISTINCT FROM OLD.commune_id THEN
    RAISE EXCEPTION 'A note cannot move between communes' USING ERRCODE = '22023';
  END IF;
  -- The version is the database's to set, never the client's.
  NEW.version := OLD.version;
  IF (NEW.title, NEW.pill, NEW.kicker, NEW.lede, NEW.body, NEW.facts)
     IS NOT DISTINCT FROM (OLD.title, OLD.pill, OLD.kicker, OLD.lede, OLD.body, OLD.facts) THEN
    NEW.updated_by := OLD.updated_by;
    RETURN NEW;
  END IF;
  INSERT INTO public.note_revisions (note_id, commune_id, version, title, pill, kicker, lede, body, facts,
      edited_by, edited_at, replaced_by, replaced_at)
    VALUES (OLD.id, OLD.commune_id, OLD.version, OLD.title, OLD.pill, OLD.kicker, OLD.lede, OLD.body, OLD.facts,
      OLD.updated_by, OLD.updated_at, v_actor, now());
  DELETE FROM public.note_revisions WHERE note_id = OLD.id AND version <= OLD.version - 50;
  NEW.version := OLD.version + 1;
  NEW.updated_by := coalesce(v_actor, NEW.updated_by);
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;


--
-- Name: record_operator_card(text, text, text, text, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.record_operator_card(p_event_id text, p_customer_id text, p_brand text, p_last4 text, p_user_id text) RETURNS boolean
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_operator uuid;
BEGIN
  SELECT operator_id INTO v_operator FROM commune_private.operator_payers WHERE customer_id = p_customer_id FOR UPDATE;
  IF v_operator IS NULL THEN RETURN false; END IF;
  INSERT INTO commune_private.operator_payment_events (id, kind) VALUES (p_event_id, 'card') ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE commune_private.operator_payers SET card_brand = p_brand, card_last4 = p_last4, card_at = now() WHERE operator_id = v_operator;
  PERFORM commune_private.operator_note(v_operator, CASE WHEN commune_private.pays_for_operator(v_operator, p_user_id) THEN p_user_id END, 'payment_card', NULL, p_brand || ' ending ' || p_last4);
  RETURN true;
END;
$$;


--
-- Name: record_operator_payment(text, text, boolean, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.record_operator_payment(p_event_id text, p_invoice_id text, p_paid boolean, p_invoice_url text) RETURNS boolean
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_bill commune_private.operator_bills;
BEGIN
  SELECT * INTO v_bill FROM commune_private.operator_bills WHERE invoice_id = p_invoice_id FOR UPDATE;
  IF v_bill.id IS NULL THEN RETURN false; END IF;
  INSERT INTO commune_private.operator_payment_events (id, kind) VALUES (p_event_id, CASE WHEN p_paid THEN 'paid' ELSE 'failed' END) ON CONFLICT DO NOTHING;
  IF NOT FOUND OR v_bill.status = 'paid' THEN RETURN false; END IF;
  IF NOT p_paid THEN
    PERFORM commune_private.operator_payment_failed(v_bill.id);
    RETURN true;
  END IF;
  UPDATE commune_private.operator_bills SET status = 'paid', paid_at = now(), sent_at = coalesce(sent_at, now()), invoice_url = coalesce(p_invoice_url, invoice_url), last_error = NULL WHERE id = v_bill.id;
  PERFORM commune_private.operator_note(v_bill.operator_id, NULL, 'payment_paid', NULL, to_char(v_bill.month, 'FMMonth YYYY'));
  -- The homes open again when nothing that failed is still owed.
  UPDATE commune_private.operators o SET payment_failed_at = (SELECT min(b.failed_at) FROM commune_private.operator_bills b WHERE b.operator_id = o.id AND b.status = 'open')
    WHERE o.id = v_bill.operator_id;
  RETURN true;
END;
$$;


--
-- Name: record_receipt_event(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.record_receipt_event() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_commune uuid; v_expense uuid; v_title text; v_currency text; v_description text;
BEGIN
  IF TG_OP = 'UPDATE' AND NOT (OLD.reversed_at IS NULL AND NEW.reversed_at IS NOT NULL) THEN RETURN NEW; END IF;
  SELECT e.commune_id, e.id, e.title, co.currency INTO v_commune, v_expense, v_title, v_currency
    FROM public.expense_shares s JOIN public.expenses e ON e.id = s.expense_id
    JOIN public.communes co ON co.id = e.commune_id WHERE s.id = NEW.share_id;
  v_description := 'Repayment of ' || commune_private.format_money(NEW.amount_minor, v_currency)
    || CASE WHEN TG_OP = 'INSERT' THEN ' recorded' ELSE ' reversed' END;
  INSERT INTO public.commune_events (commune_id, actor_id, kind, entity_id, title, description, details)
    VALUES (v_commune, commune_private.data_api_user_id(), 'expenses', v_expense, v_title, v_description,
      jsonb_build_object('receiptId', NEW.id, 'shareId', NEW.share_id, 'amountMinor', NEW.amount_minor,
        'receivedOn', NEW.received_on, 'reversed', TG_OP = 'UPDATE', 'reason', NEW.reversal_reason));
  RETURN NEW;
END;
$$;


--
-- Name: record_store_event(jsonb); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.record_store_event(p_event jsonb) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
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
$_$;


--
-- Name: recurring_bill_result(uuid, boolean); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.recurring_bill_result(p_id uuid, p_duplicate boolean) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT jsonb_build_object('id', b.id, 'paused', b.paused, 'archivedAt', b.archived_at,
    'version', b.version, 'duplicate', p_duplicate)
  FROM public.recurring_bills b WHERE b.id = p_id;
$$;


--
-- Name: recurring_departed_names(uuid, text, jsonb); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.recurring_departed_names(p_commune_id uuid, p_paid_by text, p_shares jsonb) RETURNS text[]
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT array_agg(coalesce(u.name, 'A former member') ORDER BY p.ord)
  FROM (SELECT x.user_id, min(x.ord) AS ord FROM (
      SELECT p_paid_by AS user_id, 0::bigint AS ord
      UNION ALL SELECT e.value->>'user_id', e.ord FROM jsonb_array_elements(p_shares) WITH ORDINALITY e(value, ord)
    ) x GROUP BY x.user_id) p
  LEFT JOIN commune_private.accounts(ARRAY(SELECT p_paid_by UNION SELECT e->>'user_id' FROM jsonb_array_elements(p_shares) e)) u ON u.id = p.user_id
  WHERE NOT EXISTS (SELECT 1 FROM public.commune_members m
    WHERE m.commune_id = p_commune_id AND m.user_id = p.user_id AND m.active);
$$;


--
-- Name: recurring_next_due(text, date, integer); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.recurring_next_due(p_frequency text, p_due date, p_anchor_day integer) RETURNS date
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT CASE WHEN p_frequency = 'weekly' THEN p_due + 7
    ELSE (date_trunc('month', p_due) + interval '1 month')::date
      + (least(p_anchor_day, extract(day FROM (date_trunc('month', p_due) + interval '2 month - 1 day'))::integer) - 1) END;
$$;


--
-- Name: recurring_period_result(uuid, date, boolean); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.recurring_period_result(p_bill_id uuid, p_due date, p_duplicate boolean) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT jsonb_build_object('status', o.status, 'expenseId', o.expense_id, 'amountMinor', o.amount_minor,
    'dueOn', o.due_on, 'nextDueOn', b.next_due_on, 'duplicate', p_duplicate)
  FROM public.recurring_bill_occurrences o JOIN public.recurring_bills b ON b.id = o.bill_id
  WHERE o.bill_id = p_bill_id AND o.due_on = p_due;
$$;


--
-- Name: refuse_while_paused(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.refuse_while_paused() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_commune uuid;
  v_actor text;
  v_host text;
  v_pause text;
  v_words text;
BEGIN
  IF (SELECT pause_from FROM commune_private.plan_settings) IS NULL THEN RETURN NEW; END IF;
  IF TG_ARGV[0] = 'pledge' THEN
    SELECT f.commune_id INTO v_commune FROM public.funds f WHERE f.id = NEW.fund_id;
  ELSE
    v_commune := NEW.commune_id;
  END IF;
  v_pause := commune_private.commune_pause(v_commune);
  IF v_pause IS NULL OR (v_pause = 'not_started' AND TG_ARGV[0] = 'people') THEN RETURN NEW; END IF;
  v_actor := commune_private.data_api_user_id();
  v_host := commune_private.commune_host(v_commune);
  -- Starting one more commune than the plan covers is 0053's to refuse, in
  -- words that say which plan has room.
  IF v_pause = 'over' AND TG_TABLE_NAME = 'commune_members' AND to_jsonb(NEW)->>'user_id' = v_host THEN RETURN NEW; END IF;
  v_words := CASE
    -- Only the people already in it are told who can start it again.
    WHEN TG_TABLE_NAME IN ('commune_members', 'commune_join_requests') AND to_jsonb(NEW)->>'user_id' = v_actor AND (v_pause = 'sponsor' OR v_actor <> v_host)
      THEN 'This commune is paused, so nobody new can join for now.'
    WHEN v_pause = 'sponsor' THEN format('This commune is paused until %s pays for it. You can still see everything and settle up.',
      (commune_private.commune_operator(v_commune)).name)
    WHEN v_actor = v_host THEN CASE v_pause
      WHEN 'not_started' THEN 'Pick a plan to start using this commune.'
      WHEN 'ended' THEN 'Your plan has ended. Pick one to carry on.'
      ELSE 'This commune is paused. It isn''t one of those your plan covers.' END
    ELSE format('This commune is paused. %s can start it again by picking a plan.', commune_private.member_name(v_host)) END;
  RAISE EXCEPTION '%', v_words USING ERRCODE = '42501';
END;
$$;


--
-- Name: reminder_email_state(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.reminder_email_state(p_reminder_id uuid) RETURNS text
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT coalesce((SELECT CASE
      WHEN q.status = 'suppressed' AND q.last_error IS NOT NULL THEN 'none'
      ELSE 'possible' END
    FROM public.reminder_email_outbox q WHERE q.reminder_id = p_reminder_id), 'none');
$$;


--
-- Name: repair_job(text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.repair_job(p_token text) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT jsonb_build_object('operator', o.name, 'to', j.passed_to, 'title', r.title, 'status', r.status, 'version', r.version, 'today', commune_private.uk_today())
    || CASE WHEN r.status = 'fixed' THEN jsonb_build_object('fixedOn', r.fixed_on)
      ELSE jsonb_build_object('reference', h.reference, 'building', h.building, 'detail', r.detail, 'urgent', r.urgent, 'note', j.note, 'sentAt', r.sent_at, 'bookedOn', r.booked_on, 'bookedFrom', r.booked_from,
        'photo', (SELECT jsonb_build_object('id', f.id, 'contentType', f.content_type) FROM commune_private.home_files f WHERE f.id = r.file_id AND f.stored_at IS NOT NULL)) END
  FROM commune_private.repair_jobs j JOIN commune_private.home_repairs r ON r.id = j.repair_id
    JOIN commune_private.operator_homes h ON h.id = r.home_id JOIN commune_private.operators o ON o.id = h.operator_id
  WHERE j.token = p_token AND j.ended_at IS NULL AND commune_private.repair_job_ends(j, r) > now() AND r.status <> 'withdrawn' AND h.removed_at IS NULL AND o.status = 'approved' $$;


--
-- Name: repair_jobs; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.repair_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    repair_id uuid NOT NULL,
    token text NOT NULL,
    passed_to text NOT NULL,
    note text,
    passed_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_at timestamp with time zone,
    CONSTRAINT repair_jobs_note_check CHECK ((length(note) <= 300)),
    CONSTRAINT repair_jobs_passed_to_check CHECK (((length(passed_to) >= 2) AND (length(passed_to) <= 60))),
    CONSTRAINT repair_jobs_token_check CHECK ((token ~ '^[0-9a-f]{64}$'::text))
);


--
-- Name: repair_job_ends(commune_private.repair_jobs, commune_private.home_repairs); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.repair_job_ends(p_job commune_private.repair_jobs, p_repair commune_private.home_repairs) RETURNS timestamp with time zone
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT greatest(p_job.passed_at + interval '30 days', (p_repair.booked_on + 8)::timestamp AT TIME ZONE 'Europe/London') $$;


--
-- Name: report_text(text, integer); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.report_text(p_text text, p_limit integer) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT CASE WHEN btrim(t.kept, E' \t\r\n') = '' THEN NULL ELSE t.kept END
  FROM (SELECT left(
    regexp_replace(
      regexp_replace(
        regexp_replace(left(p_text, 4 * p_limit),
          '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', ':id', 'gi'),
        '[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}', '[email]', 'g'),
      '(https?://[^\s?#)]*)[?#][^\s)]*', '\1', 'gi'),
    p_limit) AS kept) t
$$;


--
-- Name: resident_tenancy(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.resident_tenancy(p_commune_id uuid) RETURNS commune_private.home_tenancies
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_tenancy commune_private.home_tenancies;
BEGIN
  IF NOT public.is_commune_member(p_commune_id) THEN RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_tenancy FROM commune_private.home_tenancies WHERE id = commune_private.commune_tenancy(p_commune_id) FOR SHARE;
  IF v_tenancy.id IS NULL THEN RAISE EXCEPTION 'No landlord pays for this commune any more' USING ERRCODE = 'P0001'; END IF;
  RETURN v_tenancy;
END;
$$;


--
-- Name: revoke_orphaned_invites(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.revoke_orphaned_invites(p_commune_id uuid) RETURNS integer
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_count integer;
BEGIN
  UPDATE public.commune_invites i SET revoked_at = now()
    WHERE (p_commune_id IS NULL OR i.commune_id = p_commune_id)
      AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
      AND NOT EXISTS (SELECT 1 FROM public.commune_members m WHERE m.commune_id = i.commune_id
        AND m.user_id = i.invited_by AND m.active AND m.role = 'admin');
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;


--
-- Name: save_operator_customer(uuid, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.save_operator_customer(p_operator_id uuid, p_customer_id text) RETURNS text
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  INSERT INTO commune_private.operator_payers (operator_id, customer_id) VALUES (p_operator_id, p_customer_id) ON CONFLICT (operator_id) DO NOTHING;
  RETURN (SELECT customer_id FROM commune_private.operator_payers WHERE operator_id = p_operator_id);
END;
$$;


--
-- Name: scale_recurring_shares(jsonb, bigint); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.scale_recurring_shares(p_shares jsonb, p_amount_minor bigint) RETURNS jsonb
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
  WITH s AS (
    SELECT e.ord, e.value->>'user_id' AS user_id, (e.value->>'amount_minor')::numeric AS amt
    FROM jsonb_array_elements(p_shares) WITH ORDINALITY e(value, ord)
  ), t AS (SELECT sum(amt) AS total FROM s),
  f AS (
    SELECT s.ord, s.user_id, floor(p_amount_minor::numeric * s.amt / t.total) AS base,
      mod(p_amount_minor::numeric * s.amt, t.total) AS rem
    FROM s, t
  ), spare AS (SELECT p_amount_minor - sum(base) AS n FROM f),
  ranked AS (SELECT f.*, row_number() OVER (ORDER BY rem DESC, ord) AS rk FROM f)
  SELECT jsonb_agg(jsonb_build_object('user_id', user_id, 'amount_minor', amount) ORDER BY ord)
  FROM (SELECT ranked.ord, ranked.user_id, (base + CASE WHEN rk <= spare.n THEN 1 ELSE 0 END)::bigint AS amount
        FROM ranked, spare) scaled
  WHERE amount > 0;
$$;


--
-- Name: send_home_invite(uuid, commune_private.operator_homes, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.send_home_invite(p_operator_id uuid, p_home commune_private.operator_homes, p_email text) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.data_api_user_id(); v_email text := lower(btrim(coalesce(p_email, ''))); v_open commune_private.home_tenancies;
  v_moving boolean := p_home.moving_on >= commune_private.uk_today(); v_id uuid;
BEGIN
  IF NOT commune_private.is_email(v_email) THEN
    RAISE EXCEPTION 'Check the email for %', p_home.reference USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_open FROM commune_private.home_tenancies WHERE home_id = p_home.id AND status IN ('invited', 'yes') AND ends_on IS NULL FOR UPDATE;
  IF v_open.status = 'yes' THEN
    RAISE EXCEPTION '% has already said yes', p_home.reference USING ERRCODE = 'P0001';
  END IF;
  IF NOT coalesce(v_moving, false) AND EXISTS (SELECT 1 FROM commune_private.home_tenancies t WHERE t.home_id = p_home.id
      AND commune_private.tenancy_live(t.status, t.ends_on, t.commune_id)) THEN
    RAISE EXCEPTION 'Say when the new residents move into % first', p_home.reference USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT count(*) FROM commune_private.operator_emails e WHERE e.operator_id = p_operator_id AND e.kind = 'home_invite'
      AND e.created_at > now() - interval '1 day') >= 200 THEN
    RAISE EXCEPTION 'You''ve sent 200 invitations today. Send the rest tomorrow.' USING ERRCODE = 'P0001';
  END IF;
  IF v_open.email = v_email AND v_open.expires_at > now() THEN
    IF v_open.sends >= 5 THEN RAISE EXCEPTION 'You''ve sent this one 5 times. Try another way of reaching them.' USING ERRCODE = 'P0001'; END IF;
    UPDATE commune_private.home_tenancies SET expires_at = now() + interval '7 days', sends = sends + 1 WHERE id = v_open.id RETURNING id INTO v_id;
  ELSE
    UPDATE commune_private.home_tenancies SET status = CASE WHEN expires_at <= now() THEN 'expired' ELSE 'withdrawn' END WHERE id = v_open.id;
    INSERT INTO commune_private.home_tenancies (home_id, email, invited_by, starts_on)
      VALUES (p_home.id, v_email, v_actor, CASE WHEN v_moving THEN p_home.moving_on END) RETURNING id INTO v_id;
  END IF;
  INSERT INTO commune_private.operator_emails (kind, operator_id, subject_id, email, queued_by) VALUES ('home_invite', p_operator_id, v_id, v_email, v_actor);
  PERFORM commune_private.operator_note(p_operator_id, v_actor, 'home_invited', p_home.id);
END;
$$;


--
-- Name: set_operation_anchor(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.set_operation_anchor() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF TG_OP = 'INSERT' OR (coalesce(current_setting('commune.occurrence_event', true), '') <> 'on'
     AND (NEW.date IS DISTINCT FROM OLD.date OR NEW.repeat IS DISTINCT FROM OLD.repeat)) THEN
    NEW.anchor_day := extract(day FROM NEW.date)::smallint;
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: set_operation_people(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.set_operation_people() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_command boolean := coalesce(current_setting('commune.occurrence_event', true), '') = 'on';
  v_id text;
BEGIN
  IF NOT v_command THEN
    -- An older client sends names only. On an update the id columns carry
    -- over unchanged, so a changed name with an unchanged id is such a write.
    IF nullif(btrim(NEW.assignee), '') IS NOT NULL AND (
        (TG_OP = 'INSERT' AND NEW.assignee_id IS NULL)
        OR (TG_OP = 'UPDATE' AND NEW.assignee IS DISTINCT FROM OLD.assignee
            AND NEW.assignee_id IS NOT DISTINCT FROM OLD.assignee_id)) THEN
      NEW.assignee_id := commune_private.member_by_name(NEW.commune_id, NEW.assignee);
      IF NEW.assignee_id IS NULL THEN
        RAISE EXCEPTION 'Choose a current member of this commune' USING ERRCODE = '22023';
      END IF;
    END IF;
    IF jsonb_typeof(NEW.rotation) = 'array' AND jsonb_array_length(NEW.rotation) > 0 AND (
        (TG_OP = 'INSERT' AND NEW.rotation_ids IS NULL)
        OR (TG_OP = 'UPDATE' AND NEW.rotation IS DISTINCT FROM OLD.rotation
            AND NEW.rotation_ids IS NOT DISTINCT FROM OLD.rotation_ids)) THEN
      SELECT jsonb_agg(commune_private.member_by_name(NEW.commune_id, e.value) ORDER BY e.ord) INTO NEW.rotation_ids
        FROM jsonb_array_elements_text(NEW.rotation) WITH ORDINALITY e(value, ord);
      IF EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.rotation_ids) e WHERE e.value = 'null'::jsonb)
         OR NOT public.valid_operation_member_ids(NEW.rotation_ids) THEN
        RAISE EXCEPTION 'Choose current members of this commune for the rotation' USING ERRCODE = '22023';
      END IF;
    END IF;
    IF NEW.kind <> 'task' AND (NEW.assignee_id IS NOT NULL OR NEW.rotation_ids IS NOT NULL) THEN
      RAISE EXCEPTION 'Only tasks have people' USING ERRCODE = '22023';
    END IF;
    IF NEW.assignee_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.assignee_id IS DISTINCT FROM OLD.assignee_id)
       AND NOT EXISTS (SELECT 1 FROM public.commune_members m
         WHERE m.commune_id = NEW.commune_id AND m.user_id = NEW.assignee_id AND m.active) THEN
      RAISE EXCEPTION 'Choose a current member of this commune' USING ERRCODE = '22023';
    END IF;
    IF NEW.rotation_ids IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.rotation_ids IS DISTINCT FROM OLD.rotation_ids) THEN
      IF NOT public.valid_operation_member_ids(NEW.rotation_ids) THEN
        RAISE EXCEPTION 'Choose each person in the rotation once' USING ERRCODE = '22023';
      END IF;
      FOR v_id IN SELECT jsonb_array_elements_text(NEW.rotation_ids) LOOP
        IF NOT EXISTS (SELECT 1 FROM public.commune_members m
            WHERE m.commune_id = NEW.commune_id AND m.user_id = v_id AND m.active) THEN
          RAISE EXCEPTION 'Choose current members of this commune for the rotation' USING ERRCODE = '22023';
        END IF;
      END LOOP;
    END IF;
    IF TG_OP = 'INSERT' OR NEW.assignee_id IS DISTINCT FROM OLD.assignee_id
       OR NEW.rotation_ids IS DISTINCT FROM OLD.rotation_ids OR NEW.repeat IS DISTINCT FROM OLD.repeat THEN
      NEW.turn_owner_id := NULL;
    END IF;
    IF NEW.rotation_ids IS NOT NULL AND NEW.assignee_id IS NOT NULL AND NOT NEW.rotation_ids ? NEW.assignee_id
       AND NOT (NEW.turn_owner_id IS NOT NULL AND NEW.rotation_ids ? NEW.turn_owner_id) THEN
      RAISE EXCEPTION 'The person it is with now must be in the rotation' USING ERRCODE = '22023';
    END IF;
  END IF;
  -- Copy names from ids so older readers stay correct. A write that clears
  -- an id clears the copied name with it.
  IF NEW.assignee_id IS NOT NULL THEN
    NEW.assignee := commune_private.member_name(NEW.assignee_id);
  ELSIF NOT v_command AND TG_OP = 'UPDATE' AND OLD.assignee_id IS NOT NULL THEN
    NEW.assignee := NULL;
  END IF;
  IF NEW.rotation_ids IS NOT NULL THEN
    SELECT jsonb_agg(commune_private.member_name(e.value) ORDER BY e.ord) INTO NEW.rotation
      FROM jsonb_array_elements_text(NEW.rotation_ids) WITH ORDINALITY e(value, ord);
  ELSIF NOT v_command AND TG_OP = 'UPDATE' AND OLD.rotation_ids IS NOT NULL THEN
    NEW.rotation := NULL;
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: set_operator_prices(jsonb, date); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.set_operator_prices(p_bands jsonb, p_from_on date) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_band jsonb; v_from integer := 0; v_count integer; v_place integer := 0; v_operator uuid;
BEGIN
  IF p_from_on IS NULL OR extract(day FROM p_from_on) <> 1 OR p_from_on < commune_private.uk_today() + 14 THEN
    RAISE EXCEPTION 'A price starts on the 1st of a month, at least two weeks from today' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_bands) IS DISTINCT FROM 'array' OR jsonb_array_length(p_bands) NOT BETWEEN 1 AND 10 THEN
    RAISE EXCEPTION 'Give between 1 and 10 bands' USING ERRCODE = '22023';
  END IF;
  v_count := jsonb_array_length(p_bands);
  FOR v_band IN SELECT value FROM jsonb_array_elements(p_bands) LOOP
    v_place := v_place + 1;
    IF NOT coalesce((v_band ->> 'eachMinor')::integer BETWEEN 1 AND 10000, false)
      OR (v_place = v_count) <> ((v_band ->> 'upTo') IS NULL) OR coalesce((v_band ->> 'upTo')::integer <= v_from, false) THEN
      RAISE EXCEPTION 'Each band needs a price in pence and a higher number of homes than the one before; the last has no end' USING ERRCODE = '22023';
    END IF;
    v_from := (v_band ->> 'upTo')::integer;
  END LOOP;
  INSERT INTO commune_private.operator_prices (from_on, bands)
    SELECT p_from_on, jsonb_agg(jsonb_build_object('upTo', (value ->> 'upTo')::integer, 'eachMinor', (value ->> 'eachMinor')::integer) ORDER BY ordinality) FROM jsonb_array_elements(p_bands) WITH ORDINALITY
    ON CONFLICT (from_on) DO UPDATE SET bands = EXCLUDED.bands, set_at = now();
  FOR v_operator IN SELECT id FROM commune_private.operators WHERE status = 'approved' LOOP
    PERFORM commune_private.mail_operator_payers(v_operator, 'billing_opens');
  END LOOP;
END;
$$;


--
-- Name: snapshot_announcements(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.snapshot_announcements(p_commune_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'body', a.body, 'authorId', a.author_id,
      'createdAt', a.created_at, 'needsAcknowledgement', a.needs_acknowledgement,
      'acknowledgements', coalesce((SELECT jsonb_agg(jsonb_build_object('userId', k.user_id, 'acknowledgedAt', k.acknowledged_at)
        ORDER BY k.acknowledged_at) FROM public.announcement_acknowledgements k WHERE k.announcement_id = a.id), '[]'::jsonb))
    ORDER BY a.created_at DESC), '[]'::jsonb)
  FROM public.commune_announcements a WHERE a.commune_id = p_commune_id AND a.archived_at IS NULL;
$$;


--
-- Name: snapshot_expense_ids(uuid, timestamp with time zone); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.snapshot_expense_ids(p_commune_id uuid, p_since timestamp with time zone) RETURNS SETOF uuid
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT e.id FROM public.expenses e
    WHERE e.commune_id = p_commune_id
      AND (e.created_at >= p_since OR e.updated_at >= p_since
        OR EXISTS (SELECT 1 FROM public.expense_shares s WHERE s.expense_id = e.id
          AND ((e.voided_at IS NULL AND s.settled_minor < s.amount_minor) OR s.settled_at >= p_since)))
  UNION
  (SELECT e.id FROM public.expenses e WHERE e.commune_id = p_commune_id AND e.voided_at IS NULL
    ORDER BY e.created_at DESC, e.id DESC LIMIT 5);
$$;


--
-- Name: snapshot_expenses(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.snapshot_expenses(p_commune_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT commune_private.expense_records(ARRAY(
    SELECT commune_private.snapshot_expense_ids(p_commune_id, commune_private.expense_window_start())));
$$;


--
-- Name: snapshot_notifications(uuid, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.snapshot_notifications(p_commune_id uuid, p_actor text) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',n.id,'communeId',n.commune_id,
      'kind',coalesce(r.kind,replace(n.notice_kind,'_','-')),'sourceId',coalesce(r.source_id,n.expense_id,n.commitment_id,n.id),
      'amountMinor',coalesce(r.amount_minor,n.amount_minor),'senderUserId',coalesce(r.sender_user_id,n.actor_user_id),
      'expenseId',n.expense_id,'title',coalesce(e.title,pf.name,CASE n.notice_kind
        WHEN 'trial_ending' THEN 'Your free week' WHEN 'commune_pausing' THEN 'Pick a plan'
        WHEN 'home_covered' THEN 'Your commune is paid for' WHEN 'home_ending' THEN 'Your landlord stops paying'
        WHEN 'home_notice' THEN 'From your landlord' WHEN 'home_visit' THEN 'A visit' WHEN 'home_repair' THEN 'Your repair'
        WHEN 'home_certificate' THEN 'Safety certificate' WHEN 'home_pack' THEN 'Home pack' END),
      'detail',n.detail,'createdAt',n.created_at,'readAt',n.read_at) ORDER BY n.created_at DESC),'[]'::jsonb)
    FROM (SELECT * FROM public.notifications x WHERE x.commune_id=p_commune_id AND x.recipient_user_id=p_actor
      ORDER BY x.read_at IS NULL DESC, x.created_at DESC LIMIT 100) n LEFT JOIN public.reminders r ON r.id=n.reminder_id
    LEFT JOIN public.expenses e ON e.id=n.expense_id
    LEFT JOIN public.fund_commitments pc ON pc.id=n.commitment_id LEFT JOIN public.funds pf ON pf.id=pc.fund_id
    WHERE n.commune_id=p_commune_id AND n.recipient_user_id=p_actor;
$$;


--
-- Name: snapshot_operations(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.snapshot_operations(p_commune_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  WITH names AS MATERIALIZED (SELECT commune_private.member_names(p_commune_id) AS map)
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',o.id,'hubId',o.commune_id,'kind',o.kind,'category',o.category,'title',o.title,'date',o.date,'time',o.time,'allDay',o.all_day,
      'version',o.version,'createdBy',o.created_by,
      'assignee',CASE WHEN o.assignee_id IS NULL THEN o.assignee ELSE coalesce(names.map->>o.assignee_id, commune_private.member_name(o.assignee_id)) END,
      'assigneeId',o.assignee_id,
      'turnOwnerId',o.turn_owner_id,
      'turnOwner',CASE WHEN o.turn_owner_id IS NULL THEN NULL ELSE coalesce(names.map->>o.turn_owner_id, commune_private.member_name(o.turn_owner_id)) END,
      'rotation',CASE WHEN o.rotation_ids IS NULL THEN o.rotation ELSE
        (SELECT jsonb_agg(coalesce(names.map->>e.value, commune_private.member_name(e.value)) ORDER BY e.ord) FROM jsonb_array_elements_text(o.rotation_ids) WITH ORDINALITY e(value, ord)) END,
      'rotationIds',o.rotation_ids,
      'lastDone',o.last_done,'repeat',o.repeat,'anchorDay',o.anchor_day,'status',o.status,'notes',o.notes,
      -- The latest action, only while the task is still exactly as it left it.
      'undoOccurrenceId',(SELECT u.id FROM public.operation_occurrences u WHERE u.operation_id=o.id AND u.undone_at IS NULL
        AND u.next_date=o.date AND u.next_assignee_id IS NOT DISTINCT FROM o.assignee_id
        AND (o.assignee_id IS NOT NULL OR u.next_assignee IS NOT DISTINCT FROM o.assignee)
        AND u.next_turn_owner_id IS NOT DISTINCT FROM o.turn_owner_id
        AND u.next_status=o.status AND u.next_last_done IS NOT DISTINCT FROM o.last_done
        AND NOT EXISTS(SELECT 1 FROM public.operation_occurrences later WHERE later.operation_id=o.id AND later.undone_at IS NULL AND later.id<>u.id AND later.acted_at>=u.acted_at)
        ORDER BY u.acted_at DESC LIMIT 1),
      'history',coalesce((SELECT jsonb_agg(jsonb_build_object('id',h.id,'action',h.action,'dueOn',h.due_on,
          'assignee',CASE WHEN h.assignee_id IS NULL THEN h.assignee ELSE coalesce(names.map->>h.assignee_id, commune_private.member_name(h.assignee_id)) END,'assigneeId',h.assignee_id,
          'actorId',h.actor_id,'actedOn',h.acted_on,'actedAt',h.acted_at,'nextDate',h.next_date,
          'nextAssignee',CASE WHEN h.next_assignee_id IS NULL THEN h.next_assignee ELSE coalesce(names.map->>h.next_assignee_id, commune_private.member_name(h.next_assignee_id)) END,'nextAssigneeId',h.next_assignee_id,
          'reason',h.reason,'doneById',h.done_by_id,
          'undoneAt',h.undone_at,'undoneBy',h.undone_by) ORDER BY h.acted_at DESC, h.id)
        FROM (SELECT * FROM public.operation_occurrences x WHERE x.operation_id=o.id ORDER BY x.acted_at DESC, x.id LIMIT 12) h),'[]'::jsonb)
    ) ORDER BY o.date,o.time),'[]'::jsonb)
    FROM public.commune_operations o CROSS JOIN names WHERE o.commune_id=p_commune_id AND o.deleted_at IS NULL;
$$;


--
-- Name: snapshot_pay_links(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.snapshot_pay_links(p_commune_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT coalesce(jsonb_object_agg(m.user_id, commune_private.pay_links_for(m.user_id)), '{}'::jsonb)
  FROM public.commune_members m
  WHERE m.commune_id = p_commune_id AND m.active
    AND EXISTS (SELECT 1 FROM public.member_pay_links l WHERE l.user_id = m.user_id);
$$;


--
-- Name: snapshot_sent_reminders(uuid, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.snapshot_sent_reminders(p_commune_id uuid, p_actor text) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'kind',r.kind,'sourceId',r.source_id,'recipientUserId',r.recipient_user_id,'amountMinor',r.amount_minor,'createdAt',r.created_at,
      'emailStatus',commune_private.reminder_email_state(r.id)) ORDER BY r.created_at DESC),'[]'::jsonb)
    FROM (SELECT * FROM public.reminders sent WHERE sent.commune_id=p_commune_id AND sent.sender_user_id=p_actor
      AND sent.created_at > now() - interval '30 days' ORDER BY sent.created_at DESC LIMIT 50) r;
$$;


--
-- Name: start_note_version(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.start_note_version() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  NEW.version := 1;
  NEW.updated_by := NEW.created_by;
  RETURN NEW;
END;
$$;


--
-- Name: tenancy_live(text, date, uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.tenancy_live(p_status text, p_ends_on date, p_commune_id uuid) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT p_status = 'yes' AND p_commune_id IS NOT NULL AND (p_ends_on IS NULL OR p_ends_on >= commune_private.uk_today()) $$;


--
-- Name: typed_join_code(text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.typed_join_code(p_code text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT translate(upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')), '01', 'OI');
$$;


--
-- Name: uk_today(); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.uk_today() RETURNS date
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$ SELECT (now() AT TIME ZONE 'Europe/London')::date $$;


--
-- Name: uncovered_reason(uuid); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.uncovered_reason(p_commune_id uuid) RETURNS text
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_host text := commune_private.commune_host(p_commune_id);
  v_plan commune_private.host_plans;
  v_operator commune_private.operators := commune_private.commune_operator(p_commune_id);
BEGIN
  IF v_operator.id IS NOT NULL THEN
    RETURN CASE WHEN commune_private.operator_in_grace(v_operator.payment_failed_at) THEN NULL ELSE 'sponsor' END;
  END IF;
  SELECT * INTO v_plan FROM commune_private.host_plans WHERE user_id = v_host;
  IF v_plan.user_id IS NULL THEN RETURN 'not_started'; END IF;
  IF NOT commune_private.plan_covers(v_plan.status, v_plan.period_ends_at) THEN RETURN 'ended'; END IF;
  IF (SELECT h.place FROM commune_private.host_communes(v_host) h WHERE h.commune_id = p_commune_id)
    <= (SELECT l.communes FROM commune_private.plan_limits(v_plan.plan) l) THEN
    RETURN NULL;
  END IF;
  RETURN 'over';
END;
$$;


--
-- Name: unread_notice_count(uuid, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.unread_notice_count(p_commune_id uuid, p_user_id text) RETURNS integer
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT count(*)::integer FROM public.notifications n
    WHERE n.recipient_user_id = p_user_id AND n.commune_id = p_commune_id AND n.read_at IS NULL;
$$;


--
-- Name: use_home_file(uuid, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.use_home_file(p_file_id uuid, p_kind text) RETURNS uuid
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF p_file_id IS NULL THEN RETURN NULL; END IF;
  UPDATE commune_private.home_files SET used_at = now() WHERE id = p_file_id AND kind = p_kind AND uploaded_by = commune_private.data_api_user_id()
    AND stored_at IS NOT NULL AND used_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'That file didn''t arrive. Add it again.' USING ERRCODE = '22023'; END IF;
  RETURN p_file_id;
END;
$$;


--
-- Name: validate_expense_split(uuid, bigint, jsonb); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.validate_expense_split(p_commune_id uuid, p_amount bigint, p_shares jsonb) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_count integer; v_distinct integer; v_sum numeric;
BEGIN
  IF p_amount IS NULL OR p_amount NOT BETWEEN 1 AND 1000000000000
     OR jsonb_typeof(p_shares) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid expense amount or split' USING ERRCODE = '22023';
  END IF;
  SELECT count(*), count(DISTINCT s.user_id), sum(s.amount_minor)
    INTO v_count, v_distinct, v_sum FROM jsonb_to_recordset(p_shares) AS s(user_id text, amount_minor bigint);
  IF v_count NOT BETWEEN 1 AND 100 OR v_count <> v_distinct OR v_sum IS DISTINCT FROM p_amount
    OR EXISTS (SELECT 1 FROM jsonb_to_recordset(p_shares) AS s(user_id text, amount_minor bigint)
      WHERE s.amount_minor IS NULL OR s.amount_minor <= 0 OR NOT EXISTS (
        SELECT 1 FROM public.commune_members m WHERE m.commune_id = p_commune_id
          AND m.user_id = s.user_id AND m.active)) THEN
    RAISE EXCEPTION 'Shares must be positive, unique, belong to active members, and total the expense' USING ERRCODE = '22023';
  END IF;
END;
$$;


--
-- Name: verified_email(text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.verified_email(p_user_id text) RETURNS text
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT lower(a.email) FROM commune_private.accounts(ARRAY[p_user_id]) a WHERE a."emailVerified" IS TRUE $$;


--
-- Name: visit_words(date, smallint); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.visit_words(p_on date, p_from smallint) RETURNS text
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT to_char(p_on, 'FMDay FMDD FMMonth') || ', ' || CASE WHEN p_from > 12 THEN p_from - 12 ELSE p_from END || CASE WHEN p_from < 12 THEN 'am' ELSE 'pm' END
    || ' to ' || CASE WHEN p_from + 2 > 12 THEN p_from - 10 ELSE p_from + 2 END || CASE WHEN p_from + 2 < 12 THEN 'am' ELSE 'pm' END $$;


--
-- Name: withdraw_member(uuid, text); Type: FUNCTION; Schema: commune_private; Owner: -
--

CREATE FUNCTION commune_private.withdraw_member(p_commune_id uuid, p_user_id text) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_bill record; v_pledge record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.commune_members WHERE commune_id = p_commune_id AND active AND role = 'admin' AND user_id <> p_user_id) THEN
    UPDATE public.commune_members SET role = 'admin' WHERE commune_id = p_commune_id AND user_id = (
      SELECT m.user_id FROM public.commune_members m WHERE m.commune_id = p_commune_id AND m.active AND m.user_id <> p_user_id
        ORDER BY m.joined_at, m.user_id LIMIT 1);
  END IF;

  -- The bill stays as it was set up, for the others to change and start again.
  FOR v_bill IN SELECT b.id, b.title FROM public.recurring_bills b
      WHERE b.commune_id = p_commune_id AND NOT b.paused AND (b.paid_by_user_id = p_user_id
        OR EXISTS (SELECT 1 FROM jsonb_array_elements(b.shares) s WHERE s ->> 'user_id' = p_user_id))
      ORDER BY b.id FOR UPDATE LOOP
    PERFORM set_config('commune.occurrence_event', 'on', true);
    UPDATE public.recurring_bills SET paused = true, updated_at = now() WHERE id = v_bill.id;
    PERFORM set_config('commune.occurrence_event', 'off', true);
    INSERT INTO public.commune_events (commune_id, actor_id, kind, entity_id, title, description)
      VALUES (p_commune_id, p_user_id, 'recurring', v_bill.id, v_bill.title, 'Paused, because someone in it left');
  END LOOP;

  -- What was put in stays recorded. What was only promised is let go.
  FOR v_pledge IN SELECT c.id, c.amount_minor, (SELECT coalesce(sum(x.amount_minor), 0) FROM public.fund_contributions x
        WHERE x.commitment_id = c.id AND x.voided_at IS NULL) AS paid
      FROM public.fund_commitments c JOIN public.funds f ON f.id = c.fund_id
      WHERE f.commune_id = p_commune_id AND c.user_id = p_user_id AND c.cancelled_at IS NULL
      ORDER BY c.id FOR UPDATE OF c LOOP
    IF v_pledge.paid = 0 THEN
      UPDATE public.fund_commitments SET cancelled_at = now() WHERE id = v_pledge.id;
    ELSIF v_pledge.paid < v_pledge.amount_minor THEN
      UPDATE public.fund_commitments SET amount_minor = v_pledge.paid WHERE id = v_pledge.id;
    END IF;
  END LOOP;

  -- Nobody is left to confirm a payment to them. One they sent to somebody
  -- else still waits for that person.
  UPDATE public.expense_share_payment_reports r SET status = 'closed', resolved_at = now(),
      resolution_note = 'The person who paid this bill has left'
    FROM public.expense_shares s JOIN public.expenses e ON e.id = s.expense_id
    WHERE s.id = r.share_id AND e.commune_id = p_commune_id AND e.paid_by_user_id = p_user_id AND r.status = 'pending';

  -- Their chores pass on through the same trigger as for anyone who leaves.
  UPDATE public.commune_members SET active = false, left_at = now() WHERE commune_id = p_commune_id AND user_id = p_user_id;
  PERFORM commune_private.revoke_orphaned_invites(p_commune_id);
END;
$$;


--
-- Name: accept_commune_invite(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.accept_commune_invite(p_token text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE v_invite public.commune_invites%ROWTYPE;v_actor text:=commune_private.data_api_user_id();v_email text;
BEGIN
  IF v_actor IS NULL OR p_token IS NULL OR p_token !~ '^[0-9a-f]{64}$'
    OR NOT EXISTS(SELECT 1 FROM commune_private.accounts(ARRAY[v_actor])) THEN
    RAISE EXCEPTION 'Invite unavailable for this verified account' USING ERRCODE='42501'; END IF;
  -- Use the same commune -> invitation order as invitation creation.
  PERFORM 1 FROM public.communes co JOIN public.commune_invites i ON i.commune_id=co.id WHERE i.token_hash=digest(p_token,'sha256') FOR UPDATE OF co;
  SELECT * INTO v_invite FROM public.commune_invites WHERE token_hash=digest(p_token,'sha256') FOR UPDATE;
  IF NOT FOUND OR v_invite.expires_at<=now() OR v_invite.accepted_at IS NOT NULL OR v_invite.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invite unavailable for this verified account' USING ERRCODE='42501'; END IF;
  IF v_invite.email IS NOT NULL THEN
    SELECT lower(email) INTO v_email FROM commune_private.accounts(ARRAY[v_actor]) WHERE "emailVerified" IS TRUE;
    IF v_email IS NULL OR v_invite.email<>v_email THEN
      RAISE EXCEPTION 'Invite unavailable for this verified account' USING ERRCODE='42501'; END IF;
  END IF;
  -- The sender must still be an active admin of this commune.
  IF NOT EXISTS(SELECT 1 FROM public.commune_members m WHERE m.commune_id=v_invite.commune_id AND m.user_id=v_invite.invited_by AND m.active AND m.role='admin') THEN
    RAISE EXCEPTION 'Invite unavailable for this verified account' USING ERRCODE='42501'; END IF;
  IF EXISTS(SELECT 1 FROM public.commune_members WHERE commune_id=v_invite.commune_id AND user_id=v_actor AND active) THEN
    RAISE EXCEPTION 'Already a member of this commune' USING ERRCODE='P0001'; END IF;
  INSERT INTO public.commune_members(commune_id,user_id,role) VALUES(v_invite.commune_id,v_actor,v_invite.role)
    ON CONFLICT(commune_id,user_id) DO UPDATE SET role=excluded.role,active=true,left_at=NULL,joined_at=now();
  UPDATE public.commune_invites SET accepted_at=now(),accepted_by=v_actor WHERE id=v_invite.id;
  RETURN v_invite.commune_id;
END;
$_$;


--
-- Name: accept_my_invite(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.accept_my_invite(p_invite_id uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_invite public.commune_invites%ROWTYPE; v_actor text := commune_private.data_api_user_id();
BEGIN
  -- The same commune -> invitation order as creation and the link.
  PERFORM 1 FROM public.communes co JOIN public.commune_invites i ON i.commune_id = co.id WHERE i.id = p_invite_id FOR UPDATE OF co;
  SELECT * INTO v_invite FROM public.commune_invites WHERE id = p_invite_id FOR UPDATE;
  IF v_actor IS NULL OR NOT FOUND
    OR NOT EXISTS (SELECT 1 FROM commune_private.accounts(ARRAY[v_actor]))
    OR NOT EXISTS (SELECT 1 FROM commune_private.invite_addressees a WHERE a.invite_id = p_invite_id AND a.user_id = v_actor
      AND (a.declined_at > now() - interval '30 days' OR (a.declined_at IS NULL AND v_invite.expires_at > now())))
    OR v_invite.accepted_at IS NOT NULL OR v_invite.revoked_at IS NOT NULL
    OR NOT EXISTS (SELECT 1 FROM public.commune_members m WHERE m.commune_id = v_invite.commune_id AND m.user_id = v_invite.invited_by AND m.active AND m.role = 'admin') THEN
    RAISE EXCEPTION 'This invitation is no longer open' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.commune_members WHERE commune_id = v_invite.commune_id AND user_id = v_actor AND active) THEN
    RAISE EXCEPTION 'Already a member of this commune' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.commune_members (commune_id, user_id, role) VALUES (v_invite.commune_id, v_actor, v_invite.role)
    ON CONFLICT (commune_id, user_id) DO UPDATE SET role = excluded.role, active = true, left_at = NULL, joined_at = now();
  UPDATE public.commune_invites SET accepted_at = now(), accepted_by = v_actor WHERE commune_invites.id = v_invite.id;
  -- They changed their mind, so an earlier no from them no longer counts.
  UPDATE commune_private.invite_addressees a SET declined_at = NULL FROM public.commune_invites x
    WHERE x.id = a.invite_id AND a.user_id = v_actor AND x.commune_id = v_invite.commune_id AND x.invited_by = v_invite.invited_by;
  RETURN v_invite.commune_id;
END;
$$;


--
-- Name: acknowledge_announcement(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.acknowledge_announcement(p_announcement_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_announcement public.commune_announcements%ROWTYPE;
  v_inserted integer;
BEGIN
  SELECT * INTO v_announcement FROM public.commune_announcements WHERE id = p_announcement_id;
  IF v_announcement.id IS NULL OR NOT public.is_commune_member(v_announcement.commune_id) THEN
    RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501';
  END IF;
  IF NOT v_announcement.needs_acknowledgement THEN
    RAISE EXCEPTION 'This announcement does not ask for confirmation' USING ERRCODE = '22023';
  END IF;
  IF v_announcement.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'This announcement has been taken down' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.announcement_acknowledgements (announcement_id, user_id)
    VALUES (p_announcement_id, v_actor) ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN commune_private.announcement_result(p_announcement_id, v_inserted = 0);
END;
$$;


--
-- Name: add_admin_work(text, text, text, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.add_admin_work(p_title text, p_detail text, p_town text, p_holder text, p_request_id uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.admin_actor(ARRAY['support']); v_id uuid;
BEGIN
  IF length(btrim(coalesce(p_title, ''))) NOT BETWEEN 1 AND 120 OR length(coalesce(p_detail, '')) > 500 OR length(p_town) > 60 OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'Say what needs doing' USING ERRCODE = '22023';
  END IF;
  IF p_holder IS NOT NULL AND NOT EXISTS (SELECT 1 FROM commune_private.admin_team t WHERE t.user_id = p_holder AND t.active AND t.role <> 'viewer') THEN
    RAISE EXCEPTION 'They can''t take work' USING ERRCODE = '22023';
  END IF;
  INSERT INTO commune_private.admin_work (kind, title, detail, town, state, holder, created_by, request_id)
    VALUES ('other', btrim(p_title), btrim(coalesce(p_detail, '')), nullif(btrim(coalesce(p_town, '')), ''), CASE WHEN p_holder IS NULL THEN 'new' ELSE 'doing' END, p_holder, v_actor, p_request_id)
    ON CONFLICT (request_id) DO NOTHING RETURNING id INTO v_id;
  RETURN coalesce(v_id, (SELECT w.id FROM commune_private.admin_work w WHERE w.request_id = p_request_id AND w.created_by = v_actor));
END;
$$;


--
-- Name: add_home_certificate(uuid, text, date, date, uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.add_home_certificate(p_home_id uuid, p_kind text, p_checked_on date, p_due_on date, p_file_id uuid, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_operator commune_private.operators := commune_private.operator_for(ARRAY['repairs', 'homes']); v_result jsonb := commune_private.operator_command(p_request_id, 'certificate');
  v_home commune_private.operator_homes; v_old commune_private.home_certificates; v_due date; v_tenancy commune_private.home_tenancies;
BEGIN
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  v_home := commune_private.operator_home(v_operator.id, p_home_id);
  IF p_kind IS NULL OR p_kind NOT IN ('gas', 'electrics') OR p_checked_on IS NULL OR p_checked_on > commune_private.uk_today() OR p_checked_on < commune_private.uk_today() - 3700 THEN
    RAISE EXCEPTION 'Choose the day it was checked, today or earlier' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_old FROM commune_private.home_certificates WHERE home_id = p_home_id AND kind = p_kind AND replaced_at IS NULL FOR UPDATE;
  IF v_old.checked_on >= p_checked_on THEN RAISE EXCEPTION 'You already have a newer one than that' USING ERRCODE = 'P0001'; END IF;
  v_due := (p_checked_on + CASE p_kind WHEN 'gas' THEN interval '1 year' ELSE interval '5 years' END)::date;
  IF p_kind = 'gas' AND p_checked_on <= v_old.due_on AND p_checked_on >= (v_old.due_on - interval '2 months')::date THEN v_due := (v_old.due_on + interval '1 year')::date; END IF;
  IF p_due_on IS NOT NULL THEN
    IF p_due_on <= p_checked_on OR p_due_on > v_due THEN RAISE EXCEPTION 'It runs out on % at the latest', to_char(v_due, 'FMDD FMMonth YYYY') USING ERRCODE = '22023'; END IF;
    v_due := p_due_on;
  END IF;
  IF p_file_id IS NULL THEN RAISE EXCEPTION 'Add the certificate, so the residents get their copy' USING ERRCODE = '22023'; END IF;
  UPDATE commune_private.home_certificates SET replaced_at = now() WHERE id = v_old.id;
  INSERT INTO commune_private.home_certificates (home_id, kind, checked_on, due_on, file_id, added_by)
    VALUES (p_home_id, p_kind, p_checked_on, v_due, commune_private.use_home_file(p_file_id, 'certificate'), commune_private.data_api_user_id());
  v_tenancy := commune_private.home_tenancy_now(p_home_id);
  IF v_tenancy.id IS NOT NULL THEN
    PERFORM commune_private.notify_home(v_tenancy.commune_id, 'home_certificate', format('%s checked on %s. Your copy is in Your home.', CASE p_kind WHEN 'gas' THEN 'Gas was' ELSE 'The electrics were' END, to_char(p_checked_on, 'FMDD FMMonth')));
  END IF;
  PERFORM commune_private.operator_note(v_operator.id, commune_private.data_api_user_id(), 'certificate_added', p_home_id, p_kind);
  RETURN commune_private.operator_answer(p_request_id, 'certificate', jsonb_build_object('dueOn', v_due));
END;
$$;


--
-- Name: add_operator_homes(jsonb, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.add_operator_homes(p_homes jsonb, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_operator commune_private.operators := commune_private.operator_for(ARRAY['homes']); v_result jsonb := commune_private.operator_command(p_request_id, 'homes');
  v_item jsonb; v_reference text; v_building text; v_home commune_private.operator_homes; v_invited integer := 0;
BEGIN
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF jsonb_typeof(p_homes) IS DISTINCT FROM 'array' OR jsonb_array_length(p_homes) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Add between 1 and 200 homes at a time' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('operator-homes:' || v_operator.id, 0));
  IF (SELECT count(*) FROM commune_private.operator_homes WHERE operator_id = v_operator.id AND removed_at IS NULL) + jsonb_array_length(p_homes) > 1000 THEN
    RAISE EXCEPTION 'An account holds up to 1,000 homes. Write to us if you have more.' USING ERRCODE = 'P0001';
  END IF;
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_homes) LOOP
    v_reference := regexp_replace(btrim(coalesce(v_item ->> 'reference', '')), '\s+', ' ', 'g');
    v_building := coalesce(nullif(regexp_replace(btrim(coalesce(v_item ->> 'building', '')), '\s+', ' ', 'g'), ''), 'Other homes');
    IF length(v_reference) NOT BETWEEN 1 AND 24 OR v_reference ~ '[[:cntrl:]]' OR length(v_building) > 30 OR v_building ~ '[[:cntrl:]]'
      OR commune_private.looks_like_contact(v_reference) OR commune_private.looks_like_contact(v_building) THEN
      RAISE EXCEPTION 'Give each home a short reference and a building or group' USING ERRCODE = '22023';
    END IF;
    IF commune_private.looks_like_address(v_reference) THEN
      RAISE EXCEPTION '% looks like an address. Use a reference your team knows.', v_reference USING ERRCODE = '22023';
    END IF;
    BEGIN
      INSERT INTO commune_private.operator_homes (operator_id, reference, building) VALUES (v_operator.id, v_reference, v_building) RETURNING * INTO v_home;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION '% is already in your list', v_reference USING ERRCODE = 'P0001';
    END;
    IF nullif(btrim(coalesce(v_item ->> 'email', '')), '') IS NOT NULL THEN
      IF v_operator.status <> 'approved' THEN RAISE EXCEPTION 'Invitations open once we''ve checked your business.' USING ERRCODE = 'P0001'; END IF;
      PERFORM commune_private.send_home_invite(v_operator.id, v_home, v_item ->> 'email');
      v_invited := v_invited + 1;
    END IF;
  END LOOP;
  PERFORM commune_private.operator_note(v_operator.id, commune_private.data_api_user_id(), 'homes_added', NULL, jsonb_array_length(p_homes)::text);
  RETURN commune_private.operator_answer(p_request_id, 'homes', jsonb_build_object('added', jsonb_array_length(p_homes), 'invited', v_invited));
END;
$$;


--
-- Name: admin_allow_mail(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_allow_mail(p_user_id text, p_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.admin_actor(ARRAY['support']); v_person record;
BEGIN
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN RAISE EXCEPTION 'Say why' USING ERRCODE = '22023'; END IF;
  SELECT a.* INTO v_person FROM commune_private.accounts(ARRAY[p_user_id]) a;
  DELETE FROM public.email_suppressions x WHERE x.email = lower(v_person.email) AND x.reason = 'bounce';
  IF NOT FOUND THEN RAISE EXCEPTION 'There is nothing to put right for this address' USING ERRCODE = 'P0001'; END IF;
  PERFORM commune_private.admin_note(v_actor, 'allowed_mail', 'person:' || p_user_id, p_reason);
END;
$$;


--
-- Name: admin_board(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_board() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.admin_actor(ARRAY['support', 'checks', 'money']); v_role text;
BEGIN
  SELECT role INTO v_role FROM commune_private.admin_team WHERE user_id = v_actor;
  INSERT INTO commune_private.admin_work (kind, subject, title, detail, due_at, created_at)
    SELECT 'landlord', o.id::text, 'Check ' || o.name, initcap(CASE o.kind WHEN 'agent' THEN 'letting agent' ELSE o.kind END), o.created_at + interval '1 day', o.created_at
    FROM commune_private.operators o WHERE o.status = 'checking' ON CONFLICT DO NOTHING;
  INSERT INTO commune_private.admin_work (kind, subject, title, detail, due_at, created_at)
    SELECT 'payment', o.id::text, o.name || '''s payment failed', 'Landlord', o.payment_failed_at + interval '3 days', o.payment_failed_at
    FROM commune_private.operators o WHERE o.status = 'approved' AND o.payment_failed_at IS NOT NULL ON CONFLICT DO NOTHING;
  -- Somebody sending far more invitations than a home needs. Seen once a week each.
  INSERT INTO commune_private.admin_work (kind, subject, title, detail, due_at)
    SELECT 'person', i.invited_by, i.sent || ' invitations in a day', commune_private.member_name(i.invited_by) || '. ' || i.taken || ' accepted.', now() + interval '1 day'
    FROM (SELECT invited_by, count(*) AS sent, count(accepted_at) AS taken FROM public.commune_invites WHERE created_at > now() - interval '1 day' GROUP BY invited_by HAVING count(*) >= 25) i
    WHERE NOT EXISTS (SELECT 1 FROM commune_private.admin_work w WHERE w.kind = 'person' AND w.subject = i.invited_by AND (w.state <> 'done' OR w.created_at > now() - interval '7 days'))
    ON CONFLICT DO NOTHING;
  UPDATE commune_private.admin_work w SET state = 'done', done_at = now(), version = version + 1 WHERE w.state <> 'done'
    AND ((w.kind = 'landlord' AND NOT EXISTS (SELECT 1 FROM commune_private.operators o WHERE o.id::text = w.subject AND o.status = 'checking'))
      OR (w.kind = 'payment' AND w.subject IS NOT NULL AND NOT EXISTS (SELECT 1 FROM commune_private.operators o WHERE o.id::text = w.subject AND o.status = 'approved' AND o.payment_failed_at IS NOT NULL)));
  RETURN jsonb_build_object(
    'work', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'kind', w.kind, 'subject', w.subject, 'title', w.title, 'detail', w.detail, 'town', w.town, 'state', w.state,
        'holder', w.holder, 'dueAt', w.due_at, 'createdAt', w.created_at, 'doneAt', w.done_at, 'version', w.version,
        'notes', (SELECT coalesce(jsonb_agg(jsonb_build_object('by', commune_private.admin_named('person:' || n.user_id), 'body', n.body, 'at', n.at) ORDER BY n.at), '[]'::jsonb) FROM commune_private.admin_work_notes n WHERE n.work_id = w.id))
        ORDER BY w.due_at NULLS LAST, w.created_at), '[]'::jsonb)
      FROM commune_private.admin_work w WHERE (w.state <> 'done' OR w.done_at > now() - interval '1 day') AND (w.holder = v_actor OR commune_private.admin_sees_work(v_role, w.kind))),
    'people', (SELECT jsonb_agg(jsonb_build_object('id', t.user_id, 'name', commune_private.member_name(t.user_id), 'role', t.role, 'here', t.seen_at > now() - interval '10 minutes') ORDER BY t.added_at)
      FROM commune_private.admin_team t WHERE t.active));
END;
$$;


--
-- Name: admin_find_people(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_find_people(p_query text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_like text := '%' || replace(replace(replace(lower(btrim(coalesce(p_query, ''))), '\', '\\'), '%', '\%'), '_', '\_') || '%';
BEGIN
  PERFORM commune_private.admin_actor(ARRAY['support', 'money']);
  IF length(btrim(coalesce(p_query, ''))) NOT BETWEEN 3 AND 120 THEN
    RAISE EXCEPTION 'Type at least three letters' USING ERRCODE = '22023';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'email', f.email, 'plan', p.plan, 'status', p.status,
      'blocked', EXISTS (SELECT 1 FROM public.email_suppressions x WHERE x.email = lower(f.email))) ORDER BY f.name), '[]'::jsonb)
    FROM commune_private.find_accounts(v_like, 20) f
    LEFT JOIN commune_private.host_plans p ON p.user_id = f.id AND NOT p.sandbox);
END;
$$;


--
-- Name: admin_health(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_health() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  PERFORM commune_private.admin_actor(ARRAY['support', 'viewer']);
  RETURN jsonb_build_object(
    'errors', (SELECT coalesce(jsonb_agg(jsonb_build_object('message', e.message, 'route', e.route, 'people', e.people, 'times', e.times, 'browsers', e.browsers, 'release', e.release, 'last', e.last) ORDER BY e.people DESC, e.last DESC), '[]'::jsonb)
      FROM (SELECT left(r.message, 160) AS message, r.route, count(DISTINCT r.user_id) AS people, count(*) AS times, count(DISTINCT r.browser) AS browsers, max(r.release) AS release, max(r.created_at) AS last
        FROM commune_private.client_reports r WHERE r.kind = 'error' AND r.created_at > now() - interval '7 days' GROUP BY 1, 2 ORDER BY 3 DESC, 7 DESC LIMIT 20) e),
    'days', (SELECT jsonb_agg(jsonb_build_object('day', d.day::date,
        'errors', (SELECT count(*) FROM commune_private.client_reports r WHERE r.kind = 'error' AND r.created_at >= d.day AND r.created_at < d.day + interval '1 day'),
        'openMs', (SELECT round(percentile_cont(0.75) WITHIN GROUP (ORDER BY r.lcp_ms)) FROM commune_private.client_reports r WHERE r.lcp_ms IS NOT NULL AND r.created_at >= d.day AND r.created_at < d.day + interval '1 day')) ORDER BY d.day)
      FROM generate_series(date_trunc('day', now()) - interval '29 days', date_trunc('day', now()), interval '1 day') d(day)),
    'mail', jsonb_build_object('waiting', (SELECT count(*) FROM public.reminder_email_outbox WHERE status IN ('pending', 'sending')) + (SELECT count(*) FROM public.invitation_email_deliveries WHERE status = 'sending'),
      'oldest', (SELECT min(created_at) FROM public.reminder_email_outbox WHERE status = 'pending' AND next_attempt_at <= now()),
      'sentWeek', (SELECT count(*) FROM public.reminder_email_outbox WHERE status = 'sent' AND updated_at > now() - interval '7 days') + (SELECT count(*) FROM public.invitation_email_deliveries WHERE status = 'sent' AND updated_at > now() - interval '7 days'),
      'failedWeek', (SELECT count(*) FROM public.reminder_email_outbox WHERE status = 'failed' AND updated_at > now() - interval '7 days') + (SELECT count(*) FROM public.invitation_email_deliveries WHERE status = 'failed' AND updated_at > now() - interval '7 days'),
      'refused', (SELECT coalesce(jsonb_agg(jsonb_build_object('company', x.company, 'addresses', x.n) ORDER BY x.n DESC), '[]'::jsonb) FROM (SELECT CASE WHEN split_part(email, '@', 2) IN ('gmail.com', 'googlemail.com') THEN 'Gmail'
          WHEN split_part(email, '@', 2) ~ '^(outlook|hotmail|live|msn)\.' THEN 'Outlook and Hotmail' WHEN split_part(email, '@', 2) IN ('icloud.com', 'me.com', 'mac.com') THEN 'iCloud' WHEN split_part(email, '@', 2) ~ '^yahoo\.' THEN 'Yahoo' ELSE 'Everyone else' END AS company, count(*) AS n
        FROM public.email_suppressions WHERE created_at > now() - interval '30 days' GROUP BY 1) x)),
    'databaseBytes', pg_database_size(current_database()));
END;
$$;


--
-- Name: admin_local(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_local() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  PERFORM commune_private.admin_actor(ARRAY['support', 'viewer']);
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('district', d.district, 'town', d.town, 'communes', d.communes, 'people', d.people, 'active', d.active,
      'state', a.state, 'note', a.note) ORDER BY d.communes DESC), '[]'::jsonb)
    FROM (SELECT p.district, p.town, count(*) AS communes, sum(m.people) AS people,
        count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.commune_events v WHERE v.commune_id = c.id AND v.created_at > now() - interval '28 days')) AS active
      FROM public.communes c JOIN commune_private.commune_places p ON p.commune_id = c.id AND p.district IS NOT NULL
        JOIN LATERAL (SELECT count(*) AS people FROM public.commune_members x WHERE x.commune_id = c.id AND x.active) m ON m.people > 0
      WHERE c.kind <> 'trip' GROUP BY p.district, p.town HAVING count(*) >= 5) d
    LEFT JOIN commune_private.local_areas a ON a.district = d.district);
END;
$$;


--
-- Name: admin_me(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_me() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.data_api_user_id(); v_role text; v_invite text;
BEGIN
  UPDATE commune_private.admin_team SET seen_at = now() WHERE user_id = v_actor AND active RETURNING role INTO v_role;
  IF v_role IS NULL THEN
    SELECT i.role INTO v_invite FROM commune_private.admin_invites i
      WHERE i.email = commune_private.verified_email(v_actor) AND i.status = 'open' AND i.expires_at > now();
    IF v_invite IS NULL THEN RETURN NULL; END IF;
  END IF;
  RETURN jsonb_build_object('id', v_actor, 'name', commune_private.member_name(v_actor), 'role', v_role, 'invitedAs', v_invite);
END;
$$;


--
-- Name: admin_money(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_money() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.admin_actor(ARRAY['money', 'viewer']); v_names boolean;
BEGIN
  v_names := EXISTS (SELECT 1 FROM commune_private.admin_team t WHERE t.user_id = v_actor AND t.role IN ('owner', 'money'));
  RETURN jsonb_build_object(
    'plans', (SELECT coalesce(jsonb_agg(jsonb_build_object('plan', p.plan, 'status', p.status, 'hosts', p.n)), '[]'::jsonb)
      FROM (SELECT plan, status, count(*) AS n FROM commune_private.host_plans WHERE NOT sandbox GROUP BY plan, status) p),
    'landlordMonths', (SELECT coalesce(jsonb_agg(jsonb_build_object('month', b.month, 'homes', b.homes, 'totalMinor', b.total, 'paidMinor', b.paid) ORDER BY b.month), '[]'::jsonb)
      FROM (SELECT month, sum(homes) AS homes, sum(total_minor) AS total, coalesce(sum(total_minor) FILTER (WHERE status = 'paid'), 0) AS paid
        FROM commune_private.operator_bills WHERE month > commune_private.uk_today() - 400 GROUP BY month) b),
    'hostsFailed', (SELECT count(*) FROM commune_private.host_plans WHERE NOT sandbox AND status = 'billing_issue'),
    'landlords', CASE WHEN v_names THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'failedAt', o.payment_failed_at,
        'lastMinor', (SELECT b.total_minor FROM commune_private.operator_bills b WHERE b.operator_id = o.id ORDER BY b.month DESC LIMIT 1),
        'owesMinor', (SELECT coalesce(sum(b.total_minor), 0) FROM commune_private.operator_bills b WHERE b.operator_id = o.id AND b.status = 'open')) ORDER BY o.payment_failed_at NULLS LAST, o.name), '[]'::jsonb)
      FROM commune_private.operators o WHERE o.status = 'approved') END);
END;
$$;


--
-- Name: admin_overview(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_overview() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    SET jit TO 'off'
    AS $$
DECLARE v_first date := (date_trunc('week', commune_private.uk_today()) - interval '52 weeks')::date; v_answer jsonb;
BEGIN
  PERFORM commune_private.admin_actor(ARRAY['support', 'checks', 'money', 'viewer']);
  PERFORM commune_private.read_places();
  WITH live AS MATERIALIZED (
    SELECT c.id, c.kind, date_trunc('week', c.created_at AT TIME ZONE 'Europe/London')::date AS week, p.town, p.district, m.people
    FROM public.communes c JOIN LATERAL (SELECT count(*) AS people FROM public.commune_members x WHERE x.commune_id = c.id AND x.active) m ON m.people > 0
    LEFT JOIN commune_private.commune_places p ON p.commune_id = c.id
  ), weeks AS (SELECT generate_series(v_first, date_trunc('week', commune_private.uk_today())::date, interval '7 days')::date AS week),
  homes AS (
    SELECT p.town, count(*) AS homes FROM commune_private.home_tenancies t JOIN commune_private.commune_places p ON p.commune_id = t.commune_id
    WHERE commune_private.tenancy_live(t.status, t.ends_on, t.commune_id) GROUP BY p.town
  ), towns AS (
    SELECT l.town, count(*) AS communes, sum(l.people) AS people FROM live l WHERE l.kind <> 'trip' AND l.town IS NOT NULL GROUP BY l.town HAVING count(*) >= 5
  ),
  -- Each of these reads its table once for the whole year, so the answer stays quick as Commune grows.
  begun AS MATERIALIZED (SELECT l.week, count(*) AS n FROM live l GROUP BY l.week),
  joined AS MATERIALIZED (SELECT date_trunc('week', m.joined_at AT TIME ZONE 'Europe/London')::date AS week, count(*) AS n FROM public.commune_members m GROUP BY 1),
  gone AS MATERIALIZED (SELECT date_trunc('week', m.left_at AT TIME ZONE 'Europe/London')::date AS week, count(*) AS n FROM public.commune_members m WHERE m.left_at IS NOT NULL GROUP BY 1),
  town_weeks AS MATERIALIZED (SELECT l.town, l.week, count(*) AS n FROM live l WHERE l.kind <> 'trip' AND l.town IS NOT NULL GROUP BY l.town, l.week),
  first_homes AS MATERIALIZED (
    SELECT DISTINCT ON (m.user_id) m.user_id, o.town FROM live o JOIN towns t ON t.town = o.town JOIN public.commune_members m ON m.commune_id = o.id AND m.active
    WHERE o.kind <> 'trip' ORDER BY m.user_id, m.joined_at, o.id
  )
  SELECT jsonb_build_object(
    'today', commune_private.uk_today(),
    'communes', (SELECT count(*) FROM live), 'people', (SELECT count(DISTINCT m.user_id) FROM public.commune_members m WHERE m.active),
    'kinds', (SELECT coalesce(jsonb_object_agg(k.kind, k.n), '{}'::jsonb) FROM (SELECT kind, count(*) AS n FROM live GROUP BY kind) k),
    'noPlace', (SELECT count(*) FROM live WHERE town IS NULL),
    'smallPlaces', (SELECT count(*) FROM live l WHERE l.kind <> 'trip' AND l.town IS NOT NULL AND NOT EXISTS (SELECT 1 FROM towns t WHERE t.town = l.town)),
    'landlords', (SELECT count(*) FROM commune_private.operators WHERE status = 'approved'),
    'homes', (SELECT count(*) FROM commune_private.home_tenancies t WHERE commune_private.tenancy_live(t.status, t.ends_on, t.commune_id)),
    'before', (SELECT count(*) FROM live WHERE week < v_first),
    'weeks', (SELECT jsonb_agg(jsonb_build_object('start', w.week,
        'communes', coalesce(b.n, 0), 'people', coalesce(j.n, 0), 'left', coalesce(g.n, 0)) ORDER BY w.week)
      FROM weeks w LEFT JOIN begun b ON b.week = w.week LEFT JOIN joined j ON j.week = w.week LEFT JOIN gone g ON g.week = w.week),
    'towns', (SELECT coalesce(jsonb_agg(jsonb_build_object('town', t.town, 'country', g.country, 'communes', t.communes, 'people', t.people,
        'homes', coalesce((SELECT h.homes FROM homes h WHERE h.town = t.town), 0),
        'before', (SELECT coalesce(sum(x.n), 0) FROM town_weeks x WHERE x.town = t.town AND x.week < v_first),
        'weeks', (SELECT jsonb_agg(coalesce(x.n, 0) ORDER BY w.week) FROM weeks w LEFT JOIN town_weeks x ON x.town = t.town AND x.week = w.week))
        ORDER BY t.communes DESC, t.town), '[]'::jsonb) FROM towns t JOIN commune_private.towns g ON g.town = t.town),
    'districts', (SELECT coalesce(jsonb_agg(jsonb_build_object('district', d.district, 'town', d.town, 'communes', d.communes, 'people', d.people) ORDER BY d.communes DESC, d.district), '[]'::jsonb)
      FROM (SELECT l.district, l.town, count(*) AS communes, sum(l.people) AS people FROM live l WHERE l.kind <> 'trip' AND l.district IS NOT NULL
        GROUP BY l.district, l.town HAVING count(*) >= 5) d),
    'trips', (SELECT coalesce(jsonb_agg(jsonb_build_object('to', d.town, 'country', g.country, 'communes', d.communes) ORDER BY d.communes DESC, d.town), '[]'::jsonb)
      FROM (SELECT l.town, count(*) AS communes FROM live l WHERE l.kind = 'trip' AND l.town IS NOT NULL GROUP BY l.town HAVING count(*) >= 5) d
        JOIN commune_private.towns g ON g.town = d.town),
    -- From the town of the first home the trip's host joined, among towns big enough to name, where five or more trips agree.
    'routes', (SELECT coalesce(jsonb_agg(jsonb_build_object('from', r.home, 'to', r.town, 'communes', r.communes) ORDER BY r.communes DESC, r.home, r.town), '[]'::jsonb)
      FROM (SELECT h.town AS home, l.town, count(*) AS communes FROM live l JOIN public.communes c ON c.id = l.id
          JOIN first_homes h ON h.user_id = c.created_by AND h.town <> l.town
        WHERE l.kind = 'trip' AND l.town IS NOT NULL GROUP BY h.town, l.town HAVING count(*) >= 5) r)
  ) INTO v_answer;
  RETURN v_answer;
END;
$$;


--
-- Name: admin_people(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_people() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  PERFORM commune_private.admin_actor(ARRAY[]::text[]);
  RETURN jsonb_build_object(
    'team', (SELECT jsonb_agg(jsonb_build_object('id', t.user_id, 'name', a.name, 'email', a.email, 'role', t.role, 'addedAt', t.added_at, 'seenAt', t.seen_at,
        'holds', (SELECT count(*) FROM commune_private.admin_work w WHERE w.holder = t.user_id AND w.state <> 'done')) ORDER BY t.added_at)
      FROM commune_private.admin_team t LEFT JOIN LATERAL commune_private.accounts(ARRAY[t.user_id]) a ON true WHERE t.active),
    'invites', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'email', i.email, 'role', i.role, 'expiresAt', i.expires_at) ORDER BY i.created_at), '[]'::jsonb)
      FROM commune_private.admin_invites i WHERE i.status = 'open' AND i.expires_at > now()),
    'log', (SELECT coalesce(jsonb_agg(jsonb_build_object('at', l.at, 'by', commune_private.admin_named('person:' || l.user_id), 'action', l.action, 'subject', commune_private.admin_named(l.subject), 'detail', l.detail) ORDER BY l.id DESC), '[]'::jsonb)
      FROM (SELECT * FROM commune_private.admin_log ORDER BY id DESC LIMIT 200) l));
END;
$$;


--
-- Name: admin_person(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_person(p_user_id text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.admin_actor(ARRAY['support', 'money']); v_person record;
BEGIN
  SELECT a.* INTO v_person FROM commune_private.accounts(ARRAY[p_user_id]) a;
  IF v_person.id IS NULL THEN RAISE EXCEPTION 'That account no longer exists' USING ERRCODE = 'P0002'; END IF;
  PERFORM commune_private.admin_note(v_actor, 'opened_person', 'person:' || p_user_id, NULL);
  RETURN jsonb_build_object('id', v_person.id, 'name', v_person.name, 'email', v_person.email, 'confirmed', v_person."emailVerified",
    'phone', EXISTS (SELECT 1 FROM commune_private.confirmed_phones f WHERE f.user_id = p_user_id),
    'plan', (SELECT jsonb_build_object('plan', p.plan, 'status', p.status, 'store', p.store, 'endsAt', p.period_ends_at) FROM commune_private.host_plans p WHERE p.user_id = p_user_id AND NOT p.sandbox),
    'refusedMail', (SELECT jsonb_build_object('reason', x.reason, 'at', x.created_at) FROM public.email_suppressions x WHERE x.email = lower(v_person.email)),
    'communes', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', c.name, 'kind', c.kind, 'host', c.created_by = p_user_id, 'since', m.joined_at,
        'people', (SELECT count(*) FROM public.commune_members x WHERE x.commune_id = c.id AND x.active)) ORDER BY m.joined_at), '[]'::jsonb)
      FROM public.commune_members m JOIN public.communes c ON c.id = m.commune_id WHERE m.user_id = p_user_id AND m.active),
    'mail', (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', e.kind, 'state', e.state, 'at', e.at) ORDER BY e.at DESC), '[]'::jsonb) FROM (
      SELECT 'reminder' AS kind, o.status AS state, o.updated_at AS at FROM public.reminder_email_outbox o JOIN public.reminders r ON r.id = o.reminder_id WHERE r.recipient_user_id = p_user_id
      UNION ALL SELECT 'invitation', d.status, d.updated_at FROM public.invitation_email_deliveries d WHERE lower(d.recipient_email) = lower(v_person.email)
      ORDER BY 3 DESC LIMIT 8) e));
END;
$$;


--
-- Name: admin_switches(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_switches() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  PERFORM commune_private.admin_actor(ARRAY[]::text[]);
  RETURN (SELECT jsonb_build_object('remind', s.remind_hosts, 'limits', s.enforce_limits, 'pauseFrom', s.pause_from,
    'hosts', (SELECT count(DISTINCT c.created_by) FROM public.communes c)) FROM commune_private.plan_settings s);
END;
$$;


--
-- Name: admin_watch(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_watch() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    SET jit TO 'off'
    AS $$
DECLARE v_now date := date_trunc('week', commune_private.uk_today())::date; v_answer jsonb;
BEGIN
  PERFORM commune_private.admin_actor(ARRAY[]::text[]);
  -- Every table is read once and counted by week, so the answer stays quick as Commune grows.
  WITH weeks AS (SELECT generate_series(v_now - 182, v_now - 7, interval '7 days')::date AS week),
  begun AS MATERIALIZED (
    SELECT c.id, c.kind, c.created_at, date_trunc('week', c.created_at AT TIME ZONE 'Europe/London')::date AS week,
      e.first_bill, coalesce(m.week_people, 0) AS week_people, coalesce(o.first < c.created_at + interval '7 days', false) AS week_chore,
      coalesce(n.first < c.created_at + interval '7 days', false) AS week_note, coalesce(r.first < c.created_at + interval '7 days', false) AS week_repeat,
      coalesce(v.latest >= c.created_at + interval '28 days', false) AS stayed
    FROM public.communes c
      LEFT JOIN (SELECT commune_id, min(created_at) AS first_bill FROM public.expenses GROUP BY 1) e ON e.commune_id = c.id
      LEFT JOIN (SELECT x.commune_id, count(*) AS week_people FROM public.commune_members x JOIN public.communes y ON y.id = x.commune_id AND x.joined_at < y.created_at + interval '7 days' GROUP BY 1) m ON m.commune_id = c.id
      LEFT JOIN (SELECT commune_id, min(created_at) AS first FROM public.commune_operations GROUP BY 1) o ON o.commune_id = c.id
      LEFT JOIN (SELECT commune_id, min(created_at) AS first FROM public.commune_notes GROUP BY 1) n ON n.commune_id = c.id
      LEFT JOIN (SELECT commune_id, min(created_at) AS first FROM public.recurring_bills GROUP BY 1) r ON r.commune_id = c.id
      LEFT JOIN (SELECT commune_id, max(created_at) AS latest FROM public.commune_events GROUP BY 1) v ON v.commune_id = c.id
  ), started AS MATERIALIZED (SELECT b.week, count(*) AS n, count(*) FILTER (WHERE b.first_bill < b.created_at + interval '3 days') AS billed FROM begun b GROUP BY b.week),
  used AS MATERIALIZED (SELECT DISTINCT v.commune_id, date_trunc('week', v.created_at AT TIME ZONE 'Europe/London')::date AS week, date_trunc('month', v.created_at AT TIME ZONE 'Europe/London')::date AS month
    FROM public.commune_events v WHERE v.created_at > now() - interval '9 months'),
  used_weeks AS MATERIALIZED (SELECT u.week, count(DISTINCT u.commune_id) AS n FROM used u GROUP BY u.week),
  asked AS MATERIALIZED (SELECT date_trunc('week', i.created_at AT TIME ZONE 'Europe/London')::date AS week, count(*) AS n, count(i.accepted_at) AS accepted FROM public.commune_invites i GROUP BY 1),
  settled AS MATERIALIZED (SELECT date_trunc('week', r.recorded_at AT TIME ZONE 'Europe/London')::date AS week,
      round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM r.recorded_at - e.created_at) / 86400))::numeric, 1) AS days
    FROM public.expense_share_receipts r JOIN public.expense_shares s ON s.id = r.share_id JOIN public.expenses e ON e.id = s.expense_id
    WHERE r.reversed_at IS NULL AND r.recorded_at > now() - interval '9 months' GROUP BY 1),
  chased AS MATERIALIZED (SELECT date_trunc('week', r.created_at AT TIME ZONE 'Europe/London')::date AS week, count(*) AS n FROM public.reminders r GROUP BY 1),
  cohorts AS MATERIALIZED (SELECT b.id, date_trunc('month', b.created_at AT TIME ZONE 'Europe/London')::date AS month FROM begun b WHERE b.created_at > now() - interval '9 months'),
  kept AS MATERIALIZED (SELECT c.month, u.month AS used, count(DISTINCT u.commune_id) AS n FROM used u JOIN cohorts c ON c.id = u.commune_id GROUP BY c.month, u.month
  ), old AS (SELECT * FROM begun WHERE created_at < now() - interval '35 days' AND created_at > now() - interval '365 days'),
  -- Trips are left out: one that is over is meant to go quiet.
  last_used AS MATERIALIZED (SELECT v.commune_id, max(v.created_at) AS at, count(DISTINCT v.created_at::date) FILTER (WHERE v.created_at > now() - interval '42 days' AND v.created_at <= now() - interval '14 days') AS days_before
    FROM public.commune_events v JOIN public.communes c ON c.id = v.commune_id AND c.kind <> 'trip' WHERE v.created_at > now() - interval '90 days' GROUP BY v.commune_id),
  carriers AS (SELECT e.commune_id, max(e.n)::numeric / sum(e.n) AS share FROM (SELECT commune_id, recorded_by, count(*) AS n FROM public.expenses
      WHERE voided_at IS NULL AND created_at > now() - interval '60 days' GROUP BY commune_id, recorded_by) e GROUP BY e.commune_id HAVING sum(e.n) >= 6),
  shared AS (SELECT k.share FROM carriers k WHERE (SELECT count(*) FROM public.commune_members m WHERE m.commune_id = k.commune_id AND m.active) >= 3)
  SELECT jsonb_build_object(
    'weeks', (SELECT jsonb_agg(jsonb_build_object('start', w.week,
        'started', coalesce(b.n, 0), 'billed', coalesce(b.billed, 0), 'used', coalesce(u.n, 0), 'invited', coalesce(i.n, 0), 'accepted', coalesce(i.accepted, 0), 'settleDays', s.days, 'chased', coalesce(r.n, 0),
        'bounced', (SELECT count(*) FROM public.email_suppressions x WHERE x.created_at >= w.week AND x.created_at < w.week + 7),
        'errors', (SELECT count(*) FROM commune_private.client_reports x WHERE x.kind = 'error' AND x.created_at >= w.week AND x.created_at < w.week + 7)) ORDER BY w.week)
      FROM weeks w LEFT JOIN started b ON b.week = w.week LEFT JOIN used_weeks u ON u.week = w.week LEFT JOIN asked i ON i.week = w.week LEFT JOIN settled s ON s.week = w.week LEFT JOIN chased r ON r.week = w.week),
    'habits', (SELECT jsonb_agg(jsonb_build_object('habit', h.habit, 'with', h.n, 'withStayed', h.s, 'without', h.n0, 'withoutStayed', h.s0) ORDER BY h.habit) FROM (
      SELECT x.habit, count(*) FILTER (WHERE x.did) AS n, count(*) FILTER (WHERE x.did AND x.stayed) AS s, count(*) FILTER (WHERE NOT x.did) AS n0, count(*) FILTER (WHERE NOT x.did AND x.stayed) AS s0
      FROM old o CROSS JOIN LATERAL (VALUES ('people', o.week_people >= 3, o.stayed), ('bill', coalesce(o.first_bill < o.created_at + interval '3 days', false), o.stayed),
        ('chore', o.week_chore, o.stayed), ('note', o.week_note, o.stayed), ('repeat', o.week_repeat, o.stayed)) x(habit, did, stayed) GROUP BY x.habit) h),
    -- Communes that started in a month, and how many of them were used in each full month after it.
    'kept', (SELECT coalesce(jsonb_agg(jsonb_build_object('month', k.month, 'started', k.n, 'after', (SELECT jsonb_agg(CASE WHEN k.month + make_interval(months => g.i + 1) <= now()
          THEN coalesce((SELECT x.n FROM kept x WHERE x.month = k.month AND x.used = (k.month + make_interval(months => g.i))::date), 0) END ORDER BY g.i) FROM generate_series(1, 6) g(i))) ORDER BY k.month), '[]'::jsonb)
      FROM (SELECT c.month, count(*) AS n FROM cohorts c WHERE c.month >= (date_trunc('month', commune_private.uk_today()) - interval '7 months')::date GROUP BY c.month) k),
    'quiet', jsonb_build_object('communes', (SELECT count(*) FROM last_used l WHERE l.at <= now() - interval '14 days' AND l.days_before >= 3),
      'paying', (SELECT count(*) FROM last_used l JOIN public.communes c ON c.id = l.commune_id JOIN commune_private.host_plans p ON p.user_id = c.created_by AND NOT p.sandbox AND p.status IN ('active', 'ending', 'billing_issue')
        WHERE l.at <= now() - interval '14 days' AND l.days_before >= 3),
      'towns', (SELECT coalesce(jsonb_agg(jsonb_build_object('town', q.town, 'communes', q.n) ORDER BY q.n DESC), '[]'::jsonb) FROM (SELECT p.town, count(*) AS n FROM last_used l
        JOIN commune_private.commune_places p ON p.commune_id = l.commune_id WHERE p.town IS NOT NULL AND l.at <= now() - interval '14 days' AND l.days_before >= 3 GROUP BY p.town HAVING count(*) >= 5) q)),
    'carry', jsonb_build_object('communes', (SELECT count(*) FROM shared), 'oneCarries', (SELECT count(*) FROM shared WHERE share >= 0.8)),
    'hours', (SELECT coalesce(jsonb_agg(jsonb_build_array(h.d, h.h, h.n)), '[]'::jsonb) FROM (SELECT extract(isodow FROM v.created_at AT TIME ZONE 'Europe/London')::int AS d,
        extract(hour FROM v.created_at AT TIME ZONE 'Europe/London')::int AS h, count(*) AS n FROM public.commune_events v WHERE v.created_at > now() - interval '56 days' GROUP BY 1, 2) h)
  ) INTO v_answer;
  RETURN v_answer;
END;
$$;


--
-- Name: answer_home_invite(uuid, boolean, uuid, text, text[], uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.answer_home_invite(p_invite_id uuid, p_accept boolean, p_commune_id uuid, p_name text, p_elsewhere text[], p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_result jsonb := commune_private.operator_command(p_request_id, 'answer');
  v_tenancy commune_private.home_tenancies;
  v_home commune_private.operator_homes;
  v_operator commune_private.operators;
  v_commune uuid := p_commune_id;
  v_member text;
BEGIN
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  -- Home, then invitation, then commune: the order every command uses.
  SELECT h.* INTO v_home FROM commune_private.operator_homes h JOIN commune_private.home_tenancies t ON t.home_id = h.id WHERE t.id = p_invite_id FOR UPDATE OF h;
  SELECT * INTO v_tenancy FROM commune_private.home_tenancies WHERE id = p_invite_id FOR UPDATE;
  SELECT * INTO v_operator FROM commune_private.operators WHERE id = v_home.operator_id;
  IF v_tenancy.id IS NULL OR v_tenancy.status <> 'invited' OR v_tenancy.expires_at <= now() OR v_operator.status <> 'approved' OR v_home.removed_at IS NOT NULL
    OR v_tenancy.email IS DISTINCT FROM commune_private.verified_email(v_actor) THEN
    RAISE EXCEPTION 'This invitation is no longer open' USING ERRCODE = '42501';
  END IF;
  IF p_accept IS NOT TRUE THEN
    UPDATE commune_private.home_tenancies SET status = 'no', answered_at = now(), answered_by = v_actor WHERE id = p_invite_id;
    PERFORM commune_private.operator_note(v_operator.id, NULL, 'home_no', v_home.id);
    RETURN commune_private.operator_answer(p_request_id, 'answer', '{}'::jsonb);
  END IF;

  IF v_commune IS NULL THEN
    IF length(btrim(coalesce(p_name, ''))) NOT BETWEEN 1 AND 80 OR commune_private.looks_like_contact(p_name) THEN
      RAISE EXCEPTION 'Give your commune a name' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.communes (name, kind, currency, created_by) VALUES (btrim(p_name), 'household', 'GBP', v_actor) RETURNING id INTO v_commune;
  ELSE
    PERFORM 1 FROM public.communes WHERE id = v_commune AND kind <> 'trip' FOR UPDATE;
    IF NOT FOUND OR NOT public.is_commune_admin(v_commune) THEN
      RAISE EXCEPTION 'Only an admin of that commune can choose it' USING ERRCODE = '42501';
    END IF;
    IF commune_private.commune_tenancy(v_commune) IS NOT NULL THEN
      RAISE EXCEPTION 'A landlord already pays for that commune' USING ERRCODE = 'P0001';
    END IF;
    IF (SELECT count(*) FROM public.commune_members WHERE commune_id = v_commune AND active) > commune_private.home_people_limit() THEN
      RAISE EXCEPTION 'A home covers up to % people, and that commune has more', commune_private.home_people_limit() USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- Paid for from here, so starting it doesn't count against the resident's own plan.
  UPDATE commune_private.home_tenancies SET status = 'yes', answered_at = now(), answered_by = v_actor, commune_id = v_commune WHERE id = p_invite_id;
  IF p_commune_id IS NULL THEN
    INSERT INTO public.commune_members (commune_id, user_id, role) VALUES (v_commune, v_actor, 'admin');
  END IF;
  -- The same check joining makes, for everyone already in it.
  FOR v_member IN SELECT user_id FROM public.commune_members WHERE commune_id = v_commune AND active ORDER BY user_id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('operator-person:' || v_member, 0));
    IF EXISTS (SELECT 1 FROM commune_private.operator_staff s WHERE s.operator_id = v_operator.id AND s.user_id = v_member AND s.active) THEN
      RAISE EXCEPTION '% works for %, so they can''t be in this home''s commune', CASE WHEN v_member = v_actor THEN 'This account' ELSE commune_private.member_name(v_member) END, v_operator.name
        USING ERRCODE = 'P0001';
    END IF;
  END LOOP;
  INSERT INTO commune_private.home_not_residents (tenancy_id, user_id, marked_by)
    SELECT p_invite_id, m.user_id, v_actor FROM public.commune_members m
    WHERE m.commune_id = v_commune AND m.active AND m.user_id = ANY (coalesce(p_elsewhere, ARRAY[]::text[])) AND m.user_id <> v_actor;
  PERFORM commune_private.notify_home(v_commune, 'home_covered', format('%s pays for it now, and can see the names of the people who live here.', v_operator.name));
  PERFORM commune_private.operator_note(v_operator.id, NULL, 'home_yes', v_home.id);
  RETURN commune_private.operator_answer(p_request_id, 'answer', jsonb_build_object('communeId', v_commune));
END;
$$;


--
-- Name: answer_home_repair(uuid, integer, boolean, date, smallint, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.answer_home_repair(p_repair_id uuid, p_expected_version integer, p_fixed boolean, p_on date, p_from smallint, p_message text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_operator commune_private.operators := commune_private.operator_for(ARRAY['repairs'], true); v_repair commune_private.home_repairs;
BEGIN
  SELECT r.* INTO v_repair FROM commune_private.home_repairs r JOIN commune_private.operator_homes h ON h.id = r.home_id WHERE r.id = p_repair_id AND h.operator_id = v_operator.id FOR UPDATE OF r;
  IF v_repair.id IS NULL THEN RAISE EXCEPTION 'That repair isn''t in your list' USING ERRCODE = '42501'; END IF;
  PERFORM commune_private.answer_repair(v_repair, p_expected_version, p_fixed, p_on, p_from, p_message);
  PERFORM commune_private.operator_note(v_operator.id, commune_private.data_api_user_id(), CASE WHEN p_fixed THEN 'repair_fixed' ELSE 'repair_booked' END, v_repair.home_id, v_repair.title);
END;
$$;


--
-- Name: answer_home_visit(uuid, date, smallint, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.answer_home_visit(p_visit_id uuid, p_on date, p_from smallint, p_expected_version integer) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_visit commune_private.home_visits; v_commune uuid;
BEGIN
  SELECT t.commune_id INTO v_commune FROM commune_private.home_visits v JOIN commune_private.home_tenancies t ON t.id = v.tenancy_id WHERE v.id = p_visit_id;
  IF v_commune IS NULL THEN RAISE EXCEPTION 'That visit isn''t yours to answer' USING ERRCODE = '42501'; END IF;
  PERFORM commune_private.resident_tenancy(v_commune);
  SELECT * INTO v_visit FROM commune_private.home_visits WHERE id = p_visit_id FOR UPDATE;
  IF v_visit.version IS DISTINCT FROM p_expected_version OR v_visit.status = 'cancelled' OR (p_on IS NULL AND v_visit.status <> 'asked')
    OR v_visit.visit_on < commune_private.uk_today() THEN
    RAISE EXCEPTION 'That visit has changed. Look again.' USING ERRCODE = 'P0001';
  END IF;
  IF p_on IS NULL THEN
    UPDATE commune_private.home_visits SET status = 'yes', version = version + 1 WHERE id = p_visit_id;
  ELSE
    IF p_from IS NULL OR p_from NOT BETWEEN 8 AND 18 OR p_on < commune_private.uk_today() OR p_on > commune_private.uk_today() + 90 THEN
      RAISE EXCEPTION 'Choose a day in the next three months' USING ERRCODE = '22023';
    END IF;
    UPDATE commune_private.home_visits SET status = 'other', other_on = p_on, other_from = p_from, version = version + 1 WHERE id = p_visit_id;
  END IF;
  PERFORM commune_private.operator_note((commune_private.home_operator(v_visit.home_id)).id, NULL, CASE WHEN p_on IS NULL THEN 'visit_yes' ELSE 'visit_other' END, v_visit.home_id, v_visit.why);
END;
$$;


--
-- Name: answer_operator_staff_invite(uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.answer_operator_staff_invite(p_invite_id uuid, p_accept boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.data_api_user_id(); v_invite commune_private.operator_staff_invites; v_operator commune_private.operators;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('operator-person:' || v_actor, 0));
  SELECT * INTO v_invite FROM commune_private.operator_staff_invites WHERE id = p_invite_id FOR UPDATE;
  SELECT * INTO v_operator FROM commune_private.operators WHERE id = v_invite.operator_id;
  IF v_invite.id IS NULL OR v_invite.status <> 'open' OR v_invite.expires_at <= now() OR v_operator.status = 'closed'
    OR v_invite.email IS DISTINCT FROM commune_private.verified_email(v_actor) THEN
    RAISE EXCEPTION 'This invitation is no longer open' USING ERRCODE = '42501';
  END IF;
  IF p_accept IS NOT TRUE THEN
    UPDATE commune_private.operator_staff_invites SET status = 'declined' WHERE id = p_invite_id;
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM commune_private.operator_staff WHERE user_id = v_actor AND active) THEN
    RAISE EXCEPTION 'This account already belongs to a team. Use a different email for this one.' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.commune_members m WHERE m.user_id = v_actor AND m.active
      AND (commune_private.commune_operator(m.commune_id)).id = v_operator.id) THEN
    RAISE EXCEPTION 'You live in a home % pays for, so this account can''t join their team. Use a work email.', v_operator.name USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO commune_private.operator_staff (operator_id, user_id, role) VALUES (v_operator.id, v_actor, v_invite.role)
    ON CONFLICT (operator_id, user_id) DO UPDATE SET role = excluded.role, active = true, removed_at = NULL, joined_at = now(), seen_at = now();
  UPDATE commune_private.operator_staff_invites SET status = 'accepted' WHERE id = p_invite_id;
  PERFORM commune_private.operator_note(v_operator.id, v_actor, 'staff_joined');
END;
$$;


--
-- Name: archive_announcement(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.archive_announcement(p_announcement_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_announcement public.commune_announcements%ROWTYPE;
BEGIN
  SELECT * INTO v_announcement FROM public.commune_announcements WHERE id = p_announcement_id FOR UPDATE;
  IF v_announcement.id IS NULL OR NOT public.is_commune_member(v_announcement.commune_id) THEN
    RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501';
  END IF;
  IF v_announcement.author_id <> v_actor AND NOT public.is_commune_admin(v_announcement.commune_id) THEN
    RAISE EXCEPTION 'Only the person who posted it or an admin can take it down' USING ERRCODE = '42501';
  END IF;
  IF v_announcement.archived_at IS NOT NULL THEN
    RETURN commune_private.announcement_result(p_announcement_id, true);
  END IF;
  UPDATE public.commune_announcements SET archived_at = now(), archived_by = v_actor WHERE id = p_announcement_id;
  INSERT INTO public.commune_events (commune_id, actor_id, kind, entity_id, title, description)
    VALUES (v_announcement.commune_id, v_actor, 'announcements', p_announcement_id, v_announcement.title, 'Taken down');
  RETURN commune_private.announcement_result(p_announcement_id, false);
END;
$$;


--
-- Name: ask_home_visit(uuid, text, date, smallint, uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.ask_home_visit(p_home_id uuid, p_why text, p_on date, p_from smallint, p_visit_id uuid, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_operator commune_private.operators := commune_private.operator_for(ARRAY['repairs', 'homes'], true); v_result jsonb := commune_private.operator_command(p_request_id, 'visit');
  v_home commune_private.operator_homes; v_tenancy commune_private.home_tenancies; v_id uuid; v_why text := regexp_replace(btrim(coalesce(p_why, '')), '\s+', ' ', 'g'); v_actor text := commune_private.data_api_user_id();
BEGIN
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  v_home := commune_private.operator_home(v_operator.id, p_home_id);
  v_tenancy := commune_private.home_tenancy_now(p_home_id);
  IF v_tenancy.id IS NULL THEN RAISE EXCEPTION '% hasn''t said yes, so there''s nobody to ask', v_home.reference USING ERRCODE = 'P0001'; END IF;
  IF length(v_why) NOT BETWEEN 3 AND 80 THEN RAISE EXCEPTION 'Say why you''re visiting' USING ERRCODE = '22023'; END IF;
  IF NOT commune_private.enough_notice(p_on, p_from) THEN RAISE EXCEPTION 'Give at least 24 hours'' notice' USING ERRCODE = '22023'; END IF;
  IF p_visit_id IS NOT NULL THEN
    UPDATE commune_private.home_visits SET status = 'cancelled', version = version + 1 WHERE id = p_visit_id AND home_id = p_home_id AND status IN ('asked', 'other');
    IF NOT FOUND THEN RAISE EXCEPTION 'That visit has changed. Look again.' USING ERRCODE = 'P0001'; END IF;
  END IF;
  IF (SELECT count(*) FROM commune_private.home_visits WHERE home_id = p_home_id AND asked_at > now() - interval '1 day') >= 6 THEN
    RAISE EXCEPTION 'You''ve asked this home 6 times today. Wait for an answer.' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO commune_private.home_visits (home_id, tenancy_id, why, visit_on, visit_from, asked_by) VALUES (p_home_id, v_tenancy.id, v_why, p_on, p_from, v_actor) RETURNING id INTO v_id;
  PERFORM commune_private.notify_home(v_tenancy.commune_id, 'home_visit', format('%s asks to visit: %s. %s.', v_operator.name, v_why, commune_private.visit_words(p_on, p_from)));
  INSERT INTO commune_private.operator_emails (kind, operator_id, subject_id, user_id, queued_by)
    SELECT 'visit_asked', v_operator.id, v_id, m.user_id, v_actor FROM public.commune_members m WHERE m.commune_id = v_tenancy.commune_id AND m.active
      AND NOT EXISTS (SELECT 1 FROM commune_private.home_not_residents n WHERE n.tenancy_id = v_tenancy.id AND n.user_id = m.user_id);
  PERFORM commune_private.operator_note(v_operator.id, v_actor, 'visit_asked', p_home_id, v_why);
  RETURN commune_private.operator_answer(p_request_id, 'visit', jsonb_build_object('id', v_id));
END;
$$;


--
-- Name: cancel_join_request(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cancel_join_request(p_join_request_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  UPDATE public.commune_join_requests SET status = 'cancelled', decided_at = now(), decided_by = user_id
    WHERE id = p_join_request_id AND user_id = commune_private.data_api_user_id() AND status = 'pending';
END;
$$;


--
-- Name: change_admin(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.change_admin(p_user_id text, p_role text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.admin_actor(ARRAY[]::text[]); v_old text;
BEGIN
  IF p_role IS NOT NULL AND p_role NOT IN ('owner', 'support', 'checks', 'money', 'viewer') THEN RAISE EXCEPTION 'Choose a role' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('commune-admin-team', 0));
  SELECT t.role INTO v_old FROM commune_private.admin_team t WHERE t.user_id = p_user_id AND t.active FOR UPDATE;
  IF v_old IS NULL THEN RAISE EXCEPTION 'They''re no longer on the team' USING ERRCODE = 'P0001'; END IF;
  IF v_old = 'owner' AND p_role IS DISTINCT FROM 'owner' AND (SELECT count(*) FROM commune_private.admin_team t WHERE t.active AND t.role = 'owner') = 1 THEN
    RAISE EXCEPTION 'Commune needs at least one owner' USING ERRCODE = 'P0001';
  END IF;
  UPDATE commune_private.admin_team SET role = coalesce(p_role, role), active = p_role IS NOT NULL WHERE user_id = p_user_id;
  UPDATE commune_private.admin_work w SET holder = NULL, state = 'new', version = version + 1
    WHERE w.holder = p_user_id AND w.state <> 'done' AND (p_role IS NULL OR NOT commune_private.admin_sees_work(p_role, w.kind));
  PERFORM commune_private.admin_note(v_actor, CASE WHEN p_role IS NULL THEN 'removed' ELSE 'changed_role' END, 'person:' || p_user_id, p_role);
END;
$$;


--
-- Name: change_home_repair(uuid, text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.change_home_repair(p_repair_id uuid, p_action text, p_expected_version integer) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_repair commune_private.home_repairs; v_commune uuid;
BEGIN
  SELECT t.commune_id INTO v_commune FROM commune_private.home_repairs r JOIN commune_private.home_tenancies t ON t.id = r.tenancy_id WHERE r.id = p_repair_id;
  IF v_commune IS NULL THEN RAISE EXCEPTION 'That repair isn''t yours to change' USING ERRCODE = '42501'; END IF;
  PERFORM commune_private.resident_tenancy(v_commune);
  SELECT * INTO v_repair FROM commune_private.home_repairs WHERE id = p_repair_id FOR UPDATE;
  IF v_repair.version IS DISTINCT FROM p_expected_version OR NOT coalesce((p_action = 'withdraw' AND v_repair.status = 'new') OR (p_action = 'still_broken' AND v_repair.status = 'fixed'), false) THEN
    RAISE EXCEPTION 'That repair has changed. Look again.' USING ERRCODE = 'P0001';
  END IF;
  IF p_action = 'withdraw' THEN
    UPDATE commune_private.home_repairs SET status = 'withdrawn', version = version + 1 WHERE id = p_repair_id;
  ELSE
    UPDATE commune_private.home_repairs SET status = 'new', fixed_on = NULL, booked_on = NULL, booked_from = NULL, version = version + 1 WHERE id = p_repair_id;
  END IF;
  PERFORM commune_private.operator_note((commune_private.home_operator(v_repair.home_id)).id, NULL, CASE p_action WHEN 'withdraw' THEN 'repair_withdrawn' ELSE 'repair_again' END, v_repair.home_id, v_repair.title);
END;
$$;


--
-- Name: change_home_visit(uuid, text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.change_home_visit(p_visit_id uuid, p_action text, p_expected_version integer) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_operator commune_private.operators := commune_private.operator_for(ARRAY['repairs', 'homes'], true); v_visit commune_private.home_visits; v_tenancy commune_private.home_tenancies;
BEGIN
  SELECT v.* INTO v_visit FROM commune_private.home_visits v JOIN commune_private.operator_homes h ON h.id = v.home_id WHERE v.id = p_visit_id AND h.operator_id = v_operator.id FOR UPDATE OF v;
  IF v_visit.id IS NULL THEN RAISE EXCEPTION 'That visit isn''t in your list' USING ERRCODE = '42501'; END IF;
  IF v_visit.version IS DISTINCT FROM p_expected_version OR NOT coalesce((p_action = 'agree' AND v_visit.status = 'other') OR (p_action = 'cancel' AND v_visit.status <> 'cancelled'), false) THEN
    RAISE EXCEPTION 'That visit has changed. Look again.' USING ERRCODE = 'P0001';
  END IF;
  IF p_action = 'agree' THEN
    UPDATE commune_private.home_visits SET status = 'yes', visit_on = other_on, visit_from = other_from, other_on = NULL, other_from = NULL, version = version + 1 WHERE id = p_visit_id RETURNING * INTO v_visit;
  ELSE
    UPDATE commune_private.home_visits SET status = 'cancelled', version = version + 1 WHERE id = p_visit_id;
  END IF;
  SELECT * INTO v_tenancy FROM commune_private.home_tenancies WHERE id = v_visit.tenancy_id;
  IF commune_private.tenancy_live(v_tenancy.status, v_tenancy.ends_on, v_tenancy.commune_id) THEN
    PERFORM commune_private.notify_home(v_tenancy.commune_id, 'home_visit', CASE WHEN p_action = 'agree' THEN format('Agreed: %s. %s.', v_visit.why, commune_private.visit_words(v_visit.visit_on, v_visit.visit_from))
      ELSE format('Cancelled: %s.', v_visit.why) END);
  END IF;
END;
$$;


--
-- Name: change_operator_home(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.change_operator_home(p_home_id uuid, p_action text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_operator commune_private.operators := commune_private.operator_for(ARRAY['homes']);
  v_home commune_private.operator_homes := commune_private.operator_home(v_operator.id, p_home_id);
  v_actor text := commune_private.data_api_user_id();
  v_moving boolean := coalesce(v_home.moving_on >= commune_private.uk_today(), false);
  v_open commune_private.home_tenancies;
  v_now commune_private.home_tenancies;
BEGIN
  SELECT * INTO v_open FROM commune_private.home_tenancies WHERE home_id = p_home_id AND status IN ('invited', 'yes') AND ends_on IS NULL FOR UPDATE;
  SELECT * INTO v_now FROM commune_private.home_tenancies t WHERE t.home_id = p_home_id AND t.ends_on IS NOT NULL
    AND commune_private.tenancy_live(t.status, t.ends_on, t.commune_id) ORDER BY t.ends_on DESC LIMIT 1 FOR UPDATE;
  IF p_action = 'cancel_invite' AND v_open.status = 'invited' THEN
    UPDATE commune_private.home_tenancies SET status = 'withdrawn' WHERE id = v_open.id;
  ELSIF p_action = 'stop' AND v_open.status = 'yes' AND NOT v_moving THEN
    UPDATE commune_private.home_tenancies SET ends_on = commune_private.month_end(commune_private.uk_today()) WHERE id = v_open.id RETURNING * INTO v_now;
    PERFORM commune_private.notify_home(v_now.commune_id, 'home_ending', format('%s pays until %s. Everything here stays yours.', v_operator.name, to_char(v_now.ends_on, 'FMDD FMMonth')));
  ELSIF p_action = 'keep' AND v_now.id IS NOT NULL AND NOT v_moving AND v_open.id IS NULL THEN
    UPDATE commune_private.home_tenancies SET ends_on = NULL WHERE id = v_now.id;
    PERFORM commune_private.notify_home(v_now.commune_id, 'home_covered', format('%s is still paying for this commune.', v_operator.name));
  ELSIF p_action = 'cancel_move' AND v_moving THEN
    IF v_open.status = 'yes' THEN RAISE EXCEPTION 'The new residents have already said yes. Stop paying for them instead.' USING ERRCODE = 'P0001'; END IF;
    UPDATE commune_private.home_tenancies SET status = 'withdrawn' WHERE id = v_open.id;
    UPDATE commune_private.operator_homes SET moving_on = NULL WHERE id = p_home_id;
    IF v_now.id IS NOT NULL THEN
      UPDATE commune_private.home_tenancies SET ends_on = NULL WHERE id = v_now.id;
      PERFORM commune_private.notify_home(v_now.commune_id, 'home_covered', format('%s is still paying for this commune.', v_operator.name));
    END IF;
  ELSE
    RAISE EXCEPTION 'That home has changed. Reload the page.' USING ERRCODE = 'P0001';
  END IF;
  PERFORM commune_private.operator_note(v_operator.id, v_actor, 'home_' || p_action, p_home_id);
END;
$$;


--
-- Name: change_operator_staff(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.change_operator_staff(p_user_id text, p_role text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.data_api_user_id(); v_operator commune_private.operators; v_member commune_private.operator_staff;
BEGIN
  v_operator := commune_private.operator_for(CASE WHEN p_user_id = v_actor AND p_role IS NULL THEN ARRAY['billing', 'homes', 'repairs'] ELSE ARRAY[]::text[] END);
  PERFORM 1 FROM commune_private.operators WHERE id = v_operator.id FOR UPDATE;
  SELECT * INTO v_member FROM commune_private.operator_staff WHERE operator_id = v_operator.id AND user_id = p_user_id AND active FOR UPDATE;
  IF v_member.user_id IS NULL OR (p_role IS NOT NULL AND p_role NOT IN ('owner', 'billing', 'homes', 'repairs')) THEN
    RAISE EXCEPTION 'They aren''t on your team' USING ERRCODE = '22023';
  END IF;
  IF v_member.role = 'owner' AND p_role IS DISTINCT FROM 'owner' AND NOT EXISTS (SELECT 1 FROM commune_private.operator_staff s
      WHERE s.operator_id = v_operator.id AND s.active AND s.role = 'owner' AND s.user_id <> p_user_id) THEN
    RAISE EXCEPTION 'Keep at least one owner. Make somebody else one first.' USING ERRCODE = 'P0001';
  END IF;
  IF p_role IS NULL THEN
    UPDATE commune_private.operator_staff SET active = false, removed_at = now() WHERE operator_id = v_operator.id AND user_id = p_user_id;
  ELSE
    UPDATE commune_private.operator_staff SET role = p_role WHERE operator_id = v_operator.id AND user_id = p_user_id;
  END IF;
  PERFORM commune_private.operator_note(v_operator.id, v_actor, CASE WHEN p_role IS NULL THEN 'staff_left' ELSE 'staff_changed' END, NULL, commune_private.member_name(p_user_id));
END;
$$;


--
-- Name: commune_expense_page(uuid, date, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.commune_expense_page(p_commune_id uuid, p_before date, p_months integer) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_window uuid[];
  v_before timestamptz;
  v_from timestamptz;
  v_newest timestamptz;
BEGIN
  IF NOT public.is_commune_member(p_commune_id) THEN RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501'; END IF;
  IF p_months IS NOT NULL AND p_months NOT BETWEEN 1 AND 12 THEN
    RAISE EXCEPTION 'Ask for 1 to 12 months of expenses at a time' USING ERRCODE = '22023';
  END IF;
  v_window := ARRAY(SELECT commune_private.snapshot_expense_ids(p_commune_id, commune_private.expense_window_start()));
  v_before := date_trunc('month', coalesce(p_before::timestamp, commune_private.expense_window_start() AT TIME ZONE 'UTC')) AT TIME ZONE 'UTC';
  SELECT max(e.created_at) INTO v_newest FROM public.expenses e
    WHERE e.commune_id = p_commune_id AND e.created_at < v_before AND NOT (e.id = ANY (v_window));
  v_from := CASE WHEN p_months IS NULL OR v_newest IS NULL THEN NULL
    ELSE least((date_trunc('month', v_before AT TIME ZONE 'UTC') - make_interval(months => p_months)) AT TIME ZONE 'UTC',
      date_trunc('month', v_newest AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') END;
  RETURN jsonb_build_object(
    'expenses', commune_private.expense_records(ARRAY(SELECT e.id FROM public.expenses e
      WHERE e.commune_id = p_commune_id AND e.created_at < v_before AND e.created_at >= coalesce(v_from, '-infinity')
        AND NOT (e.id = ANY (v_window)))),
    'before', to_char(v_before AT TIME ZONE 'UTC', 'YYYY-MM-DD'),
    'from', to_char(v_from AT TIME ZONE 'UTC', 'YYYY-MM-DD'))
    || (SELECT jsonb_build_object('olderCount', count(*), 'olderVoidedCount', count(*) FILTER (WHERE e.voided_at IS NOT NULL))
      FROM public.expenses e
      WHERE e.commune_id = p_commune_id AND e.created_at < coalesce(v_from, '-infinity') AND NOT (e.id = ANY (v_window)));
END;
$$;


--
-- Name: commune_expense_records(uuid, uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.commune_expense_records(p_commune_id uuid, p_ids uuid[]) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF NOT public.is_commune_member(p_commune_id) THEN RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501'; END IF;
  IF p_ids IS NULL OR cardinality(p_ids) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Ask for 1 to 50 expenses at a time' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('expenses', commune_private.expense_records(ARRAY(SELECT e.id FROM public.expenses e
    WHERE e.commune_id = p_commune_id AND e.id = ANY (p_ids))));
END;
$$;


--
-- Name: commune_join_state(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.commune_join_state(p_commune_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_mode text;
BEGIN
  IF NOT public.is_commune_member(p_commune_id) THEN
    RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501';
  END IF;
  SELECT join_mode INTO v_mode FROM public.communes WHERE id = p_commune_id;
  IF NOT public.is_commune_admin(p_commune_id) THEN
    RETURN jsonb_build_object('joinMode', v_mode, 'codes', '[]'::jsonb, 'requests', '[]'::jsonb);
  END IF;
  RETURN jsonb_build_object('joinMode', v_mode,
    'codes', coalesce((SELECT jsonb_agg(jsonb_build_object('id', j.id, 'kind', j.kind, 'token', j.token,
        'code', left(j.short_code, -5) || '-' || right(j.short_code, 5),
        'createdAt', j.created_at, 'expiresAt', j.expires_at) ORDER BY j.created_at DESC)
      FROM public.commune_join_codes j WHERE j.commune_id = p_commune_id AND j.revoked_at IS NULL
        AND (j.expires_at IS NULL OR j.expires_at > now())), '[]'::jsonb),
    'requests', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'userId', r.user_id,
        'name', coalesce(nullif(btrim(a.name), ''), 'Someone'), 'email', a.email, 'createdAt', r.created_at,
        'codeKind', j.kind) ORDER BY r.created_at)
      FROM public.commune_join_requests r JOIN public.commune_join_codes j ON j.id = r.code_id
      LEFT JOIN commune_private.accounts(ARRAY(SELECT x.user_id FROM public.commune_join_requests x
        WHERE x.commune_id = p_commune_id AND x.status = 'pending')) a ON a.id = r.user_id
      WHERE r.commune_id = p_commune_id AND r.status = 'pending'), '[]'::jsonb));
END;
$$;


--
-- Name: commune_plan(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.commune_plan(p_commune_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_host text;
  v_is_host boolean;
  v_plan commune_private.host_plans;
  v_paid boolean;
  v_place bigint;
  v_limits record;
  v_people bigint;
  v_used bigint;
  v_operator commune_private.operators;
  v_ends date;
BEGIN
  IF NOT public.is_commune_member(p_commune_id) THEN
    RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501';
  END IF;
  v_host := commune_private.commune_host(p_commune_id);
  v_is_host := v_host = commune_private.data_api_user_id();
  SELECT * INTO v_plan FROM commune_private.host_plans WHERE user_id = v_host;
  v_paid := v_plan.user_id IS NOT NULL AND commune_private.plan_covers(v_plan.status, v_plan.period_ends_at);
  SELECT * INTO v_limits FROM commune_private.plan_limits(v_plan.plan);
  SELECT h.place INTO v_place FROM commune_private.host_communes(v_host) h WHERE h.commune_id = p_commune_id;
  SELECT count(*) INTO v_people FROM public.commune_members WHERE commune_id = p_commune_id AND active;
  v_operator := commune_private.commune_operator(p_commune_id);
  IF v_operator.id IS NOT NULL THEN
    SELECT t.ends_on INTO v_ends FROM commune_private.home_tenancies t WHERE t.id = commune_private.commune_tenancy(p_commune_id);
    v_used := v_people;
  ELSIF v_is_host AND v_paid THEN
    v_used := commune_private.host_places(v_host, v_limits.communes);
  END IF;
  RETURN jsonb_build_object(
    'hostUserId', v_host,
    'hostName', commune_private.member_name(v_host),
    'youAreHost', v_is_host,
    'plan', v_plan.plan,
    'status', coalesce(CASE WHEN v_plan.user_id IS NOT NULL AND NOT v_paid THEN 'lapsed' ELSE v_plan.status END, 'none'),
    'endsAt', v_plan.period_ends_at,
    'covered', CASE WHEN v_operator.id IS NOT NULL THEN commune_private.operator_in_grace(v_operator.payment_failed_at)
      ELSE coalesce(v_paid AND v_place <= v_limits.communes, false) END,
    'paused', commune_private.commune_pause(p_commune_id),
    'people', v_people,
    'peopleUsed', v_used,
    'peopleLimit', CASE WHEN v_operator.id IS NOT NULL THEN commune_private.home_people_limit() ELSE v_limits.people END,
    'communeLimit', v_limits.communes,
    'paidBy', CASE WHEN v_operator.id IS NOT NULL THEN jsonb_build_object('name', v_operator.name, 'endsOn', v_ends) END);
END;
$$;


--
-- Name: commune_snapshot(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.commune_snapshot(p_commune_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text:=commune_private.data_api_user_id();v_result jsonb;
BEGIN
  IF NOT public.is_commune_member(p_commune_id) THEN RAISE EXCEPTION 'Not a commune member' USING ERRCODE='42501'; END IF;
  SELECT jsonb_build_object(
    'commune',jsonb_build_object('id',co.id,'name',co.name,'kind',co.kind,'currency',co.currency,'address',co.address,'destination',co.destination,'stayName',co.stay_name,'stayAddress',co.stay_address,'chatLink',co.chat_link,'role',m.role,
      'memberCount',(SELECT count(*) FROM public.commune_members cm WHERE cm.commune_id=co.id AND cm.active),
      'currencyLockedBy',to_jsonb(commune_private.currency_locked_by(co.id)),
      'unreadNotices',commune_private.unread_notice_count(co.id,v_actor)),
    'members',coalesce((SELECT jsonb_agg(jsonb_build_object('userId',mp.id,'name',mp.name,'email',mp.email,'role',mp.role,'active',mp.active)) FROM public.member_profiles_with_status(co.id) mp),'[]'::jsonb),
    'expenses',commune_private.snapshot_expenses(co.id),
    'expenseHistory',commune_private.expense_history(co.id),'changeMark',commune_private.change_mark(co.id),
    'funds',coalesce((SELECT jsonb_agg(jsonb_build_object('id',f.id,'name',f.name,'targetMinor',f.target_minor,'createdBy',f.created_by,'archivedAt',f.archived_at,
      'commitments',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'userId',c.user_id,'amountMinor',c.amount_minor,'dueOn',c.due_on,'cancelledAt',c.cancelled_at,
        'contributedMinor',(SELECT coalesce(sum(fc.amount_minor),0) FROM public.fund_contributions fc WHERE fc.commitment_id=c.id AND fc.voided_at IS NULL),
        'contributions',coalesce((SELECT jsonb_agg(jsonb_build_object('id',fc.id,'amountMinor',fc.amount_minor,'contributedAt',fc.contributed_at,'voidedAt',fc.voided_at,'voidReason',fc.void_reason) ORDER BY fc.contributed_at DESC) FROM public.fund_contributions fc WHERE fc.commitment_id=c.id),'[]'::jsonb)) ORDER BY c.created_at) FROM public.fund_commitments c WHERE c.fund_id=f.id),'[]'::jsonb)) ORDER BY f.created_at DESC) FROM public.funds f WHERE f.commune_id=co.id),'[]'::jsonb),
    'notifications',commune_private.snapshot_notifications(co.id,v_actor),
    'reminderTargets',coalesce((SELECT jsonb_agg(jsonb_build_object('kind',rt.kind,'sourceId',rt.source_id,'recipientUserId',rt.recipient_user_id,'amountMinor',rt.amount_minor,'currency',rt.currency,'label',rt.label,'dueOn',rt.due_on,'lastSentAt',rt.last_sent_at)) FROM public.list_reminder_targets(co.id) rt),'[]'::jsonb),
    'sentReminders',commune_private.snapshot_sent_reminders(co.id,v_actor),
    'notes',coalesce((SELECT jsonb_agg(jsonb_build_object('id',n.id,'title',n.title,'pill',n.pill,'kicker',n.kicker,'lede',n.lede,'body',n.body,'facts',n.facts,
      'version',n.version,'createdBy',n.created_by,'updatedBy',n.updated_by,'updatedAt',n.updated_at,
      'revisions',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.id,'version',r.version,'title',r.title,'editedBy',r.edited_by,'editedAt',r.edited_at,
          'replacedBy',r.replaced_by,'replacedAt',r.replaced_at) ORDER BY r.version DESC)
        FROM (SELECT * FROM public.note_revisions x WHERE x.note_id=n.id ORDER BY x.version DESC LIMIT 10) r),'[]'::jsonb)) ORDER BY n.created_at DESC) FROM public.commune_notes n WHERE n.commune_id=co.id AND n.deleted_at IS NULL),'[]'::jsonb),
    'operations',commune_private.snapshot_operations(co.id),
    'announcements',commune_private.snapshot_announcements(co.id),
    'payLinks',commune_private.snapshot_pay_links(co.id),
    'recurringBills',coalesce((SELECT jsonb_agg(jsonb_build_object('id',b.id,'title',b.title,'amountMinor',b.amount_minor,'paidByUserId',b.paid_by_user_id,'allocations',(SELECT jsonb_agg(jsonb_build_object('userId',s->>'user_id','amountMinor',(s->>'amount_minor')::bigint)) FROM jsonb_array_elements(b.shares) s),'frequency',b.frequency,'nextDueOn',b.next_due_on,'paused',b.paused,'createdBy',b.created_by,'version',b.version,'archivedAt',b.archived_at,
      'history',coalesce((SELECT jsonb_agg(jsonb_build_object('dueOn',h.due_on,'status',h.status,'amountMinor',h.amount_minor,'expenseId',h.expense_id,
        'actorId',h.actor_id,'actedAt',h.acted_at,'note',h.note) ORDER BY h.due_on DESC)
        FROM (SELECT * FROM public.recurring_bill_occurrences x WHERE x.bill_id=b.id ORDER BY x.due_on DESC LIMIT 12) h),'[]'::jsonb)) ORDER BY b.next_due_on) FROM public.recurring_bills b WHERE b.commune_id=co.id),'[]'::jsonb),
    'splitTemplates',coalesce((SELECT jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'method',t.method,'participants',(SELECT jsonb_agg(jsonb_build_object('userId',p->>'user_id','value',coalesce(p->>'value',''))) FROM jsonb_array_elements(t.participants) p),'createdBy',t.created_by,'archivedAt',t.archived_at) ORDER BY t.created_at DESC) FROM public.split_templates t WHERE t.commune_id=co.id),'[]'::jsonb),
    'activityEvents',coalesce((SELECT jsonb_agg(jsonb_build_object('id',a.id,'actorId',a.actor_id,'kind',a.kind,'entityId',a.entity_id,'title',a.title,'description',a.description,'createdAt',a.created_at,'recordType',commune_private.activity_record_type(a.id)) ORDER BY a.created_at DESC) FROM ((SELECT ev.id, ev.actor_id, ev.kind, ev.entity_id, ev.title, ev.description, ev.created_at
        FROM public.commune_events ev WHERE ev.commune_id=co.id ORDER BY ev.created_at DESC LIMIT 100)
      UNION (SELECT ev.id, ev.actor_id, ev.kind, ev.entity_id, ev.title, ev.description, ev.created_at
        FROM public.commune_events ev WHERE ev.commune_id=co.id
          AND commune_private.money_correction_reserve(ev.kind, ev.description, ev.details) = 'correction'
          AND ev.created_at > now() - interval '90 days' ORDER BY ev.created_at DESC LIMIT 50)
      UNION (SELECT ev.id, ev.actor_id, ev.kind, ev.entity_id, ev.title, ev.description, ev.created_at
        FROM public.commune_events ev WHERE ev.commune_id=co.id
          AND commune_private.money_correction_reserve(ev.kind, ev.description, ev.details) = 'reversal'
          AND ev.created_at > now() - interval '90 days' ORDER BY ev.created_at DESC LIMIT 50)) a),'[]'::jsonb)
  ) INTO v_result FROM public.communes co JOIN public.commune_members m ON m.commune_id=co.id AND m.user_id=v_actor AND m.active WHERE co.id=p_commune_id;
  IF v_result IS NULL THEN RAISE EXCEPTION 'Commune not found' USING ERRCODE='42501'; END IF;
  RETURN v_result;
END;
$$;


--
-- Name: commune_summary(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.commune_summary(p_commune_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_full jsonb := public.commune_snapshot(p_commune_id);
BEGIN
  RETURN v_full || jsonb_build_object('detail', 'summary',
    'expenses', (SELECT coalesce(jsonb_agg(x.item || jsonb_build_object('revisions', '[]'::jsonb,
        'shares', (SELECT coalesce(jsonb_agg(y.item || jsonb_build_object('receipts', '[]'::jsonb, 'paymentReports',
            coalesce((SELECT jsonb_agg(r.report ORDER BY r.ord) FROM jsonb_array_elements(y.item -> 'paymentReports') WITH ORDINALITY r(report, ord)
              WHERE r.report ->> 'status' = 'pending'), '[]'::jsonb)) ORDER BY y.ord), '[]'::jsonb)
          FROM jsonb_array_elements(x.item -> 'shares') WITH ORDINALITY y(item, ord))) ORDER BY x.ord), '[]'::jsonb)
      FROM jsonb_array_elements(v_full -> 'expenses') WITH ORDINALITY x(item, ord)),
    'notes', (SELECT coalesce(jsonb_agg(x.item || '{"body": "", "revisions": []}'::jsonb ORDER BY x.ord), '[]'::jsonb)
      FROM jsonb_array_elements(v_full -> 'notes') WITH ORDINALITY x(item, ord)),
    'operations', (SELECT coalesce(jsonb_agg(x.item || '{"history": []}'::jsonb ORDER BY x.ord), '[]'::jsonb)
      FROM jsonb_array_elements(v_full -> 'operations') WITH ORDINALITY x(item, ord)),
    'recurringBills', (SELECT coalesce(jsonb_agg(x.item || '{"history": []}'::jsonb ORDER BY x.ord), '[]'::jsonb)
      FROM jsonb_array_elements(v_full -> 'recurringBills') WITH ORDINALITY x(item, ord)),
    'announcements', '[]'::jsonb, 'splitTemplates', '[]'::jsonb, 'sentReminders', '[]'::jsonb,
    'notifications', '[]'::jsonb);
END;
$$;


--
-- Name: confirm_expense_share(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.confirm_expense_share(p_share_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.data_api_user_id(); v_outstanding bigint; v_payer text; v_debtor text; v_commune uuid;
BEGIN
  PERFORM 1 FROM public.communes co JOIN public.expenses e ON e.commune_id = co.id
    JOIN public.expense_shares s ON s.expense_id = e.id WHERE s.id = p_share_id FOR UPDATE OF co;
  SELECT s.amount_minor - s.settled_minor, e.paid_by_user_id, s.user_id, e.commune_id
    INTO v_outstanding, v_payer, v_debtor, v_commune
    FROM public.expense_shares s JOIN public.expenses e ON e.id = s.expense_id WHERE s.id = p_share_id FOR UPDATE OF s;
  IF v_payer IS NULL OR NOT public.is_commune_member(v_commune)
     OR v_actor IS DISTINCT FROM v_payer OR v_debtor = v_payer THEN
    RAISE EXCEPTION 'Only the bill payer can confirm an outstanding share' USING ERRCODE = '42501';
  END IF;
  IF v_outstanding <= 0 THEN RETURN; END IF;
  PERFORM public.record_share_receipt(p_share_id, v_outstanding, current_date, NULL, gen_random_uuid());
END;
$$;


--
-- Name: correct_expense(uuid, integer, text, bigint, jsonb, date, text, text, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.correct_expense(p_expense_id uuid, p_expected_version integer, p_title text, p_amount_minor bigint, p_shares jsonb, p_due_on date, p_paid_by text, p_category text, p_reason text, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_expense public.expenses%ROWTYPE;
  v_replay public.expense_revisions%ROWTYPE;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_title text := btrim(coalesce(p_title, ''));
  v_category text := btrim(coalesce(p_category, ''));
  v_payer text;
  v_before jsonb; v_after jsonb; v_new_shares jsonb;
  v_financial boolean; v_admin boolean; v_blocked text; v_member record;
BEGIN
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'A request id is required to correct an expense' USING ERRCODE = '22023';
  END IF;
  -- Commune, then expense, then shares: the order every money write uses.
  PERFORM 1 FROM public.communes co JOIN public.expenses e ON e.commune_id = co.id
    WHERE e.id = p_expense_id FOR UPDATE OF co;
  SELECT * INTO v_expense FROM public.expenses WHERE id = p_expense_id FOR UPDATE;
  v_admin := v_expense.id IS NOT NULL AND public.is_commune_admin(v_expense.commune_id);
  IF v_expense.id IS NULL OR NOT public.is_commune_member(v_expense.commune_id)
     OR (v_actor IS DISTINCT FROM v_expense.paid_by_user_id AND NOT v_admin) THEN
    RAISE EXCEPTION 'Only the bill payer or an admin can correct this expense' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_shares) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid expense amount or split' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('userId', s.user_id, 'amountMinor', s.amount_minor) ORDER BY s.user_id), '[]'::jsonb)
    INTO v_new_shares FROM jsonb_to_recordset(p_shares) AS s(user_id text, amount_minor bigint);
  SELECT * INTO v_replay FROM public.expense_revisions WHERE actor_id = v_actor AND request_id = p_request_id;
  IF FOUND THEN
    -- A replay must be the same decision: same expense, reason and outcome.
    IF v_replay.expense_id <> p_expense_id OR v_replay.action <> 'corrected' OR v_replay.reason <> v_reason
       OR v_replay.after IS DISTINCT FROM jsonb_build_object('title', v_title, 'amountMinor', p_amount_minor,
         'paidByUserId', coalesce(p_paid_by, v_replay.after ->> 'paidByUserId'), 'category', v_category,
         'dueOn', p_due_on, 'shares', v_new_shares) THEN
      RAISE EXCEPTION 'This request was already used for a different change' USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object('version', v_replay.version, 'duplicate', true);
  END IF;
  IF v_expense.voided_at IS NOT NULL THEN
    RAISE EXCEPTION 'This expense was voided and can no longer be changed' USING ERRCODE = 'P0001';
  END IF;
  IF p_expected_version IS DISTINCT FROM v_expense.version THEN
    RAISE EXCEPTION 'This expense was changed by someone else. Review the latest version before saving your correction.' USING ERRCODE = 'P0001';
  END IF;
  IF length(v_reason) NOT BETWEEN 3 AND 240 THEN
    RAISE EXCEPTION 'Give a reason for the correction (3 to 240 characters)' USING ERRCODE = '22023';
  END IF;
  IF length(v_title) NOT BETWEEN 1 AND 80 OR length(v_category) NOT BETWEEN 1 AND 40 THEN
    RAISE EXCEPTION 'Invalid expense details' USING ERRCODE = '22023';
  END IF;
  v_payer := coalesce(p_paid_by, v_expense.paid_by_user_id);
  v_before := commune_private.expense_state(p_expense_id);
  v_financial := p_amount_minor IS DISTINCT FROM v_expense.amount_minor
    OR v_payer <> v_expense.paid_by_user_id OR v_new_shares <> (v_before -> 'shares');
  IF NOT v_financial AND v_title = v_expense.title AND v_category = v_expense.category
     AND p_due_on IS NOT DISTINCT FROM v_expense.due_on THEN
    RAISE EXCEPTION 'Nothing has changed, so there is nothing to correct' USING ERRCODE = '22023';
  END IF;

  IF v_financial THEN
    IF v_payer <> v_expense.paid_by_user_id AND NOT v_admin THEN
      RAISE EXCEPTION 'Only an admin can change who paid' USING ERRCODE = '42501';
    END IF;
    -- Never move or silently absorb recorded money.
    IF EXISTS (SELECT 1 FROM public.expense_share_receipts r JOIN public.expense_shares s ON s.id = r.share_id
      WHERE s.expense_id = p_expense_id AND r.reversed_at IS NULL) THEN
      RAISE EXCEPTION 'Repayments are recorded on this expense. Reverse them before changing the amount, payer or split.' USING ERRCODE = 'P0001';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.commune_members WHERE commune_id = v_expense.commune_id AND user_id = v_payer AND active) THEN
      RAISE EXCEPTION 'Invalid payer or expense details' USING ERRCODE = '22023';
    END IF;
    PERFORM commune_private.validate_expense_split(v_expense.commune_id, p_amount_minor, p_shares);
    -- A reversed repayment is still history that belongs to that person.
    SELECT coalesce(u.name, 'A former member') INTO v_blocked FROM public.expense_shares s
      LEFT JOIN commune_private.accounts(ARRAY(SELECT x.user_id FROM public.expense_shares x WHERE x.expense_id = p_expense_id)) u ON u.id = s.user_id
      WHERE s.expense_id = p_expense_id
        AND EXISTS (SELECT 1 FROM public.expense_share_receipts r WHERE r.share_id = s.id)
        AND NOT EXISTS (SELECT 1 FROM jsonb_to_recordset(p_shares) AS n(user_id text, amount_minor bigint) WHERE n.user_id = s.user_id)
      LIMIT 1;
    IF v_blocked IS NOT NULL THEN
      RAISE EXCEPTION '% has repayment history on this expense and must stay in the split. Void the expense and record it again instead.', v_blocked USING ERRCODE = 'P0001';
    END IF;
    DELETE FROM public.expense_shares s WHERE s.expense_id = p_expense_id
      AND NOT EXISTS (SELECT 1 FROM jsonb_to_recordset(p_shares) AS n(user_id text, amount_minor bigint) WHERE n.user_id = s.user_id);
    -- With no active repayments, only the payer's own share is settled.
    INSERT INTO public.expense_shares (expense_id, user_id, amount_minor, settled_minor, settled_at)
      SELECT p_expense_id, n.user_id, n.amount_minor,
        CASE WHEN n.user_id = v_payer THEN n.amount_minor ELSE 0 END,
        CASE WHEN n.user_id = v_payer THEN now() ELSE NULL END
      FROM jsonb_to_recordset(p_shares) AS n(user_id text, amount_minor bigint)
    ON CONFLICT (expense_id, user_id) DO UPDATE SET amount_minor = excluded.amount_minor,
      settled_minor = excluded.settled_minor, settled_at = excluded.settled_at;
  END IF;

  UPDATE public.expenses SET title = v_title, category = v_category, due_on = p_due_on,
      amount_minor = CASE WHEN v_financial THEN p_amount_minor ELSE amount_minor END,
      paid_by_user_id = v_payer, version = version + 1, updated_at = now()
    WHERE id = p_expense_id;
  v_after := commune_private.expense_state(p_expense_id);
  INSERT INTO public.expense_revisions (expense_id, version, action, actor_id, reason, before, after, request_id)
    VALUES (p_expense_id, v_expense.version + 1, 'corrected', v_actor, v_reason, v_before, v_after, p_request_id);
  INSERT INTO public.commune_events (commune_id, actor_id, kind, entity_id, title, description, details)
    VALUES (v_expense.commune_id, v_actor, 'expenses', p_expense_id, v_title, 'Expense corrected',
      jsonb_build_object('version', v_expense.version + 1, 'reason', v_reason, 'before', v_before, 'after', v_after));

  IF v_financial THEN
    -- Tell everyone whose own figure moved: a changed, added or removed share,
    -- or a change of who they owe.
    FOR v_member IN
      SELECT coalesce(b.user_id, a.user_id) AS user_id, a.amount_minor
      FROM (SELECT x->>'userId' AS user_id, (x->>'amountMinor')::bigint AS amount_minor FROM jsonb_array_elements(v_before->'shares') x) b
      FULL JOIN (SELECT x->>'userId' AS user_id, (x->>'amountMinor')::bigint AS amount_minor FROM jsonb_array_elements(v_after->'shares') x) a
        ON a.user_id = b.user_id
      WHERE a.amount_minor IS DISTINCT FROM b.amount_minor OR v_payer <> v_expense.paid_by_user_id
      UNION
      SELECT p.user_id, NULL::bigint FROM (VALUES (v_payer), (v_expense.paid_by_user_id)) AS p(user_id)
        WHERE v_payer <> v_expense.paid_by_user_id
          AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_after->'shares') x WHERE x->>'userId' = p.user_id)
          AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_before->'shares') x WHERE x->>'userId' = p.user_id)
    LOOP
      PERFORM commune_private.notify_ledger(v_expense.commune_id, v_member.user_id, 'expense_corrected',
        p_expense_id, v_actor, v_member.amount_minor, v_reason);
    END LOOP;
  END IF;
  RETURN jsonb_build_object('version', v_expense.version + 1, 'duplicate', false);
END;
$$;


--
-- Name: create_commune(text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_commune(p_name text, p_kind text, p_currency text DEFAULT 'GBP'::text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_user text := commune_private.data_api_user_id();
  v_id uuid;
BEGIN
  IF v_user IS NULL OR v_user = '' THEN
    RAISE EXCEPTION 'Sign in to create a commune' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(coalesce(p_name, ''))) NOT BETWEEN 1 AND 80
     OR p_kind NOT IN ('household', 'workspace', 'trip')
     OR p_currency NOT IN ('GBP', 'USD', 'EUR') THEN
    RAISE EXCEPTION 'Invalid commune details' USING ERRCODE = '22023';
  END IF;
  IF commune_private.looks_like_contact(p_name) THEN
    RAISE EXCEPTION 'Commune names can''t include links, email addresses or phone numbers.'
      USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('commune-create:' || v_user, 0));
  IF (SELECT count(*) FROM public.communes WHERE created_by = v_user AND created_at > now() - interval '1 hour') >= 10 THEN
    RAISE EXCEPTION 'You have created 10 communes in the last hour. Try again later.' USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT count(*) FROM public.communes WHERE created_by = v_user AND created_at > now() - interval '1 day') >= 30 THEN
    RAISE EXCEPTION 'You have created 30 communes in the last day. Try again tomorrow.' USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT count(*) FROM public.communes WHERE created_by = v_user) >= 100 THEN
    RAISE EXCEPTION 'You have created 100 communes, which is the most one account can create.' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.communes (name, kind, currency, created_by)
    VALUES (btrim(p_name), p_kind, p_currency, v_user)
    RETURNING id INTO v_id;
  INSERT INTO public.commune_members (commune_id, user_id, role)
    VALUES (v_id, v_user, 'admin');
  RETURN v_id;
END;
$$;


--
-- Name: create_commune_invite(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_commune_invite(p_commune_id uuid, p_email text, p_role text DEFAULT 'member'::text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE v_email text:=lower(btrim(coalesce(p_email,'')));v_token text;
BEGIN
  PERFORM 1 FROM public.communes WHERE id=p_commune_id FOR UPDATE;
  IF NOT public.is_commune_admin(p_commune_id) THEN RAISE EXCEPTION 'Only an admin can invite members' USING ERRCODE='42501'; END IF;
  IF length(v_email)>254 OR v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' OR p_role IS NULL OR p_role NOT IN ('admin','member') THEN
    RAISE EXCEPTION 'Invalid invite details' USING ERRCODE='22023'; END IF;
  IF EXISTS(SELECT 1 FROM public.commune_members m JOIN commune_private.accounts(ARRAY(SELECT x.user_id FROM public.commune_members x WHERE x.commune_id=p_commune_id AND x.active)) u ON u.id=m.user_id WHERE m.commune_id=p_commune_id AND m.active AND lower(u.email)=v_email) THEN
    RAISE EXCEPTION 'This person is already a member' USING ERRCODE='P0001'; END IF;
  UPDATE public.commune_invites SET revoked_at=now() WHERE commune_id=p_commune_id AND email=v_email AND accepted_at IS NULL AND revoked_at IS NULL;
  v_token:=encode(gen_random_bytes(32),'hex');
  INSERT INTO public.commune_invites(commune_id,email,role,token_hash,invited_by) VALUES(p_commune_id,v_email,p_role,digest(v_token,'sha256'),commune_private.data_api_user_id());
  RETURN v_token;
END;
$_$;


--
-- Name: create_commune_with_location(text, text, text, text, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_commune_with_location(p_name text, p_kind text, p_currency text, p_address text, p_destination text, p_stay_name text, p_stay_address text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_commune_id uuid;
BEGIN
  v_commune_id := public.create_commune(p_name, p_kind, p_currency);
  PERFORM public.update_commune_location(
    v_commune_id, p_address, p_destination, p_stay_name, p_stay_address
  );
  RETURN v_commune_id;
END;
$$;


--
-- Name: create_expense(uuid, text, bigint, jsonb, date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_expense(p_commune_id uuid, p_title text, p_amount_minor bigint, p_shares jsonb, p_due_on date DEFAULT NULL::date) RETURNS uuid
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT public.create_expense_for(p_commune_id, p_title, p_amount_minor, p_shares, p_due_on);
$$;


--
-- Name: create_expense_command(uuid, text, bigint, jsonb, date, text, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_expense_command(p_commune_id uuid, p_title text, p_amount_minor bigint, p_shares jsonb, p_due_on date, p_paid_by text, p_category text, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_existing public.expenses%ROWTYPE;
  v_request jsonb;
  v_id uuid;
BEGIN
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'A request id is required to record an expense' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'commune-expense-request:' || v_actor || ':' || p_request_id::text, 0));
  IF NOT public.is_commune_member(p_commune_id) THEN
    RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_existing FROM public.expenses WHERE recorded_by = v_actor AND request_id = p_request_id;
  IF FOUND THEN
    IF v_existing.commune_id <> p_commune_id OR v_existing.voided_at IS NOT NULL
       OR jsonb_typeof(p_shares) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'This request was already used for a different change' USING ERRCODE = '22023';
    END IF;
    v_request := jsonb_build_object('title', btrim(coalesce(p_title, '')), 'amountMinor', p_amount_minor,
      'paidByUserId', coalesce(p_paid_by, v_actor), 'category', btrim(coalesce(p_category, 'Other')), 'dueOn', p_due_on,
      'shares', (SELECT coalesce(jsonb_agg(jsonb_build_object('userId', s.user_id, 'amountMinor', s.amount_minor) ORDER BY s.user_id), '[]'::jsonb)
        FROM jsonb_to_recordset(p_shares) AS s(user_id text, amount_minor bigint)));
    IF commune_private.expense_state(v_existing.id) IS DISTINCT FROM v_request THEN
      RAISE EXCEPTION 'This request was already used for a different change' USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object('id', v_existing.id, 'duplicate', true);
  END IF;
  v_id := public.create_expense_for(p_commune_id, p_title, p_amount_minor, p_shares, p_due_on,
    p_paid_by, coalesce(p_category, 'Other'));
  UPDATE public.expenses SET request_id = p_request_id WHERE id = v_id;
  RETURN jsonb_build_object('id', v_id, 'duplicate', false);
END;
$$;


--
-- Name: create_expense_for(uuid, text, bigint, jsonb, date, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_expense_for(p_commune_id uuid, p_title text, p_amount_minor bigint, p_shares jsonb, p_due_on date DEFAULT NULL::date, p_paid_by text DEFAULT NULL::text, p_category text DEFAULT 'Other'::text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.data_api_user_id(); v_payer text := coalesce(p_paid_by, v_actor); v_id uuid;
BEGIN
  -- The commune lock serializes membership changes and split validation.
  PERFORM 1 FROM public.communes WHERE id = p_commune_id FOR UPDATE;
  IF NOT public.is_commune_member(p_commune_id) OR
    (v_payer <> v_actor AND NOT public.is_commune_admin(p_commune_id)) THEN
    RAISE EXCEPTION 'Only an admin can record an expense paid by another member' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.commune_members WHERE commune_id = p_commune_id AND user_id = v_payer AND active)
    OR length(btrim(coalesce(p_title, ''))) NOT BETWEEN 1 AND 80
    OR length(btrim(coalesce(p_category, ''))) NOT BETWEEN 1 AND 40 THEN
    RAISE EXCEPTION 'Invalid payer or expense details' USING ERRCODE = '22023';
  END IF;
  PERFORM commune_private.validate_expense_split(p_commune_id, p_amount_minor, p_shares);
  INSERT INTO public.expenses (commune_id, title, amount_minor, paid_by_user_id, recorded_by, category, due_on)
    VALUES (p_commune_id, btrim(p_title), p_amount_minor, v_payer, v_actor, btrim(p_category), p_due_on) RETURNING id INTO v_id;
  INSERT INTO public.expense_shares (expense_id, user_id, amount_minor, settled_minor, settled_at)
    SELECT v_id, s.user_id, s.amount_minor, CASE WHEN s.user_id = v_payer THEN s.amount_minor ELSE 0 END,
      CASE WHEN s.user_id = v_payer THEN now() ELSE NULL END
    FROM jsonb_to_recordset(p_shares) AS s(user_id text, amount_minor bigint);
  RETURN v_id;
END;
$$;


--
-- Name: create_fund(uuid, text, bigint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_fund(p_commune_id uuid, p_name text, p_target_minor bigint DEFAULT NULL::bigint) RETURNS uuid
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT (public.create_fund_command(p_commune_id, p_name, p_target_minor, gen_random_uuid()) ->> 'id')::uuid;
$$;


--
-- Name: create_fund_command(uuid, text, bigint, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_fund_command(p_commune_id uuid, p_name text, p_target_minor bigint, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_existing public.funds%ROWTYPE;
  v_id uuid;
BEGIN
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'A request id is required to create a fund' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'commune-fund-request:' || v_actor || ':' || p_request_id::text, 0));
  IF NOT public.is_commune_admin(p_commune_id) THEN
    RAISE EXCEPTION 'Only a commune admin can create a fund' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_existing FROM public.funds WHERE created_by = v_actor AND request_id = p_request_id;
  IF FOUND THEN
    IF v_existing.commune_id <> p_commune_id OR v_existing.archived_at IS NOT NULL
       OR v_existing.name IS DISTINCT FROM btrim(coalesce(p_name, ''))
       OR v_existing.target_minor IS DISTINCT FROM p_target_minor THEN
      RAISE EXCEPTION 'This request was already used for a different change' USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object('id', v_existing.id, 'duplicate', true);
  END IF;
  IF length(btrim(coalesce(p_name, ''))) NOT BETWEEN 1 AND 120
     OR (p_target_minor IS NOT NULL AND p_target_minor <= 0) THEN
    RAISE EXCEPTION 'Invalid fund details' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.funds (commune_id, name, target_minor, created_by, request_id)
    VALUES (p_commune_id, btrim(p_name), p_target_minor, v_actor, p_request_id)
    RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'duplicate', false);
END;
$$;


--
-- Name: create_join_code(uuid, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_join_code(p_commune_id uuid, p_kind text, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_kind text := lower(btrim(coalesce(p_kind, '')));
  v_code public.commune_join_codes%ROWTYPE;
  v_mode text;
  v_name text;
BEGIN
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'A request id is required' USING ERRCODE = '22023';
  END IF;
  IF v_kind NOT IN ('sticker', 'now') THEN
    RAISE EXCEPTION 'Choose a sticker or a code to show now' USING ERRCODE = '22023';
  END IF;
  SELECT join_mode, name INTO v_mode, v_name FROM public.communes WHERE id = p_commune_id FOR UPDATE;
  IF NOT public.is_commune_admin(p_commune_id) THEN
    RAISE EXCEPTION 'Only an admin can make a join code' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_code FROM public.commune_join_codes WHERE created_by = v_actor AND request_id = p_request_id;
  IF FOUND THEN
    IF v_code.commune_id <> p_commune_id OR v_code.kind <> v_kind THEN
      RAISE EXCEPTION 'This request was already used for a different code' USING ERRCODE = '22023';
    END IF;
  ELSE
    IF v_mode = 'off' THEN
      RAISE EXCEPTION 'Joining by code is turned off for this commune' USING ERRCODE = 'P0001';
    END IF;
    IF (SELECT count(*) FROM public.commune_join_codes WHERE commune_id = p_commune_id
        AND created_at > now() - interval '1 hour') >= 30 THEN
      RAISE EXCEPTION 'Too many codes made in the last hour. Try again later.' USING ERRCODE = 'P0001';
    END IF;
    IF v_kind = 'sticker' THEN
      UPDATE public.commune_join_codes SET revoked_at = now(), revoked_by = v_actor
        WHERE commune_id = p_commune_id AND kind = 'sticker' AND revoked_at IS NULL;
    END IF;
    INSERT INTO public.commune_join_codes (commune_id, kind, token, short_code, created_by, expires_at, request_id)
      VALUES (p_commune_id, v_kind, encode(gen_random_bytes(16), 'hex'), commune_private.new_join_short_code(v_name), v_actor,
        CASE WHEN v_kind = 'now' THEN now() + interval '1 hour' END, p_request_id)
      RETURNING * INTO v_code;
  END IF;
  RETURN jsonb_build_object('id', v_code.id, 'kind', v_code.kind, 'token', v_code.token,
    'code', left(v_code.short_code, -5) || '-' || right(v_code.short_code, 5),
    'createdAt', v_code.created_at, 'expiresAt', v_code.expires_at, 'revokedAt', v_code.revoked_at);
END;
$$;


--
-- Name: create_note(uuid, text, text, text, text, text, jsonb, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_note(p_commune_id uuid, p_title text, p_pill text, p_kicker text, p_lede text, p_body text, p_facts jsonb, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_card jsonb;
  v_new public.commune_notes%ROWTYPE;
  v_existing public.commune_notes%ROWTYPE;
  v_id uuid;
BEGIN
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'A request id is required to add a note' USING ERRCODE = '22023';
  END IF;
  IF NOT public.is_commune_member(p_commune_id) THEN
    RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501';
  END IF;
  v_card := commune_private.note_content(p_title, p_pill, p_kicker, p_lede, p_body, p_facts);
  -- Serialise adds in one commune so the limit holds and a retry finds its note.
  PERFORM 1 FROM public.communes WHERE id = p_commune_id FOR UPDATE;
  SELECT * INTO v_existing FROM public.commune_notes WHERE created_by = v_actor AND request_id = p_request_id;
  IF FOUND THEN
    IF v_existing.commune_id <> p_commune_id OR v_existing.request_digest IS DISTINCT FROM md5(v_card::text) THEN
      RAISE EXCEPTION 'This request was already used for a different change' USING ERRCODE = '22023';
    END IF;
    -- A late retry must not hand back a note that has since been removed.
    IF v_existing.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'This note has been removed' USING ERRCODE = 'P0001';
    END IF;
    RETURN jsonb_build_object('id', v_existing.id, 'version', v_existing.version, 'duplicate', true);
  END IF;
  IF (SELECT count(*) FROM public.commune_notes WHERE commune_id = p_commune_id AND deleted_at IS NULL) >= 500 THEN
    RAISE EXCEPTION 'This commune already has 500 notes. Remove one you no longer need first.' USING ERRCODE = 'P0001';
  END IF;
  v_new := jsonb_populate_record(NULL::public.commune_notes, v_card);
  INSERT INTO public.commune_notes (commune_id, title, pill, kicker, lede, body, facts, created_by, request_id, request_digest)
    VALUES (p_commune_id, v_new.title, v_new.pill, v_new.kicker, v_new.lede, v_new.body, v_new.facts, v_actor,
      p_request_id, md5(v_card::text))
    RETURNING id INTO v_id;
  INSERT INTO public.commune_events (commune_id, actor_id, kind, entity_id, title, description)
    VALUES (p_commune_id, v_actor, 'notes', v_id, v_new.title, 'Created');
  RETURN jsonb_build_object('id', v_id, 'version', 1, 'duplicate', false);
END;
$$;


--
-- Name: create_operation(uuid, text, text, text, date, time without time zone, boolean, text, jsonb, text, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_operation(p_commune_id uuid, p_kind text, p_category text, p_title text, p_date date, p_time time without time zone, p_all_day boolean, p_assignee_id text, p_rotation_ids jsonb, p_repeat text, p_notes text, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_item jsonb;
  v_new public.commune_operations%ROWTYPE;
  v_existing public.commune_operations%ROWTYPE;
  v_id uuid;
BEGIN
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'A request id is required to add a task or event' USING ERRCODE = '22023';
  END IF;
  IF NOT public.is_commune_member(p_commune_id) THEN
    RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501';
  END IF;
  v_item := commune_private.operation_content(p_kind, p_category, p_title, p_date, p_time, p_all_day,
    p_assignee_id, p_rotation_ids, p_repeat, p_notes);
  PERFORM 1 FROM public.communes WHERE id = p_commune_id FOR UPDATE;
  SELECT * INTO v_existing FROM public.commune_operations WHERE created_by = v_actor AND request_id = p_request_id;
  IF FOUND THEN
    IF v_existing.commune_id <> p_commune_id OR v_existing.request_digest IS DISTINCT FROM md5(v_item::text) THEN
      RAISE EXCEPTION 'This request was already used for a different change' USING ERRCODE = '22023';
    END IF;
    -- A late retry must not hand back a task or event that has since been removed.
    IF v_existing.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'This % has been removed', v_existing.kind USING ERRCODE = 'P0001';
    END IF;
    RETURN jsonb_build_object('id', v_existing.id, 'version', v_existing.version, 'duplicate', true);
  END IF;
  IF (SELECT count(*) FROM public.commune_operations WHERE commune_id = p_commune_id AND deleted_at IS NULL) >= 1000 THEN
    RAISE EXCEPTION 'This commune already has 1,000 tasks and events. Remove some you no longer need first.'
      USING ERRCODE = 'P0001';
  END IF;
  v_new := jsonb_populate_record(NULL::public.commune_operations, v_item);
  INSERT INTO public.commune_operations (commune_id, kind, category, title, date, time, all_day,
      assignee_id, rotation_ids, repeat, notes, created_by, request_id, request_digest)
    VALUES (p_commune_id, v_new.kind, v_new.category, v_new.title, v_new.date, v_new.time, v_new.all_day,
      v_new.assignee_id, v_new.rotation_ids, v_new.repeat, v_new.notes, v_actor, p_request_id, md5(v_item::text))
    RETURNING id INTO v_id;
  INSERT INTO public.commune_events (commune_id, actor_id, kind, entity_id, title, description)
    VALUES (p_commune_id, v_actor, 'operations', v_id, v_new.title, 'Created');
  RETURN jsonb_build_object('id', v_id, 'version', 1, 'duplicate', false);
END;
$$;


--
-- Name: create_personal_invite(uuid, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_personal_invite(p_commune_id uuid, p_name text, p_sent_via text DEFAULT 'link'::text, p_phone text DEFAULT NULL::text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_token text;
  v_invite uuid;
  v_for text;
BEGIN
  -- The same commune -> invitation lock order as email invitations.
  PERFORM 1 FROM public.communes WHERE id = p_commune_id FOR UPDATE;
  IF NOT public.is_commune_admin(p_commune_id) THEN
    RAISE EXCEPTION 'Only an admin can invite members' USING ERRCODE = '42501';
  END IF;
  IF length(v_name) NOT BETWEEN 1 AND 80 OR v_name ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'Give their name, up to 80 characters' USING ERRCODE = '22023';
  END IF;
  IF p_sent_via IS NULL OR p_sent_via NOT IN ('whatsapp', 'text', 'link') THEN
    RAISE EXCEPTION 'Invalid invite details' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) FROM public.commune_invites i
      WHERE i.commune_id = p_commune_id AND i.invited_by = v_actor AND i.email IS NULL
        AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()) >= 20 THEN
    RAISE EXCEPTION 'You have 20 invitations waiting. Withdraw some before sending more.' USING ERRCODE = 'P0001';
  END IF;
  v_token := encode(gen_random_bytes(32), 'hex');
  INSERT INTO public.commune_invites (commune_id, email, invitee_name, sent_via, role, token_hash, invited_by)
    VALUES (p_commune_id, NULL, v_name, p_sent_via, 'member', digest(v_token, 'sha256'), v_actor)
    RETURNING id INTO v_invite;
  -- The number is looked up and thrown away. Nothing about a match goes back
  -- to the sender.
  v_for := commune_private.account_for_phone(p_phone);
  IF v_for IS NOT NULL THEN
    INSERT INTO commune_private.invite_addressees (invite_id, user_id) VALUES (v_invite, v_for);
  END IF;
  RETURN v_token;
END;
$$;


--
-- Name: decide_join_request(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.decide_join_request(p_join_request_id uuid, p_decision text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_decision text := lower(btrim(coalesce(p_decision, '')));
  v_request public.commune_join_requests%ROWTYPE;
  v_commune uuid;
  v_status text;
BEGIN
  IF v_decision NOT IN ('approve', 'decline') THEN
    RAISE EXCEPTION 'Choose approve or decline' USING ERRCODE = '22023';
  END IF;
  SELECT commune_id INTO v_commune FROM public.commune_join_requests WHERE id = p_join_request_id;
  PERFORM 1 FROM public.communes WHERE id = v_commune FOR UPDATE;
  IF v_commune IS NULL OR NOT public.is_commune_admin(v_commune) THEN
    RAISE EXCEPTION 'Only an admin can answer a request to join' USING ERRCODE = '42501';
  END IF;
  v_status := CASE v_decision WHEN 'approve' THEN 'approved' ELSE 'declined' END;
  SELECT * INTO v_request FROM public.commune_join_requests WHERE id = p_join_request_id FOR UPDATE;
  IF v_request.status = 'pending' THEN
    IF v_decision = 'approve' THEN
      PERFORM commune_private.add_member_by_code(v_request.commune_id, v_request.user_id);
    END IF;
    UPDATE public.commune_join_requests
      SET status = v_status, decided_at = now(), decided_by = v_actor
      WHERE id = p_join_request_id;
  ELSIF v_request.status <> v_status THEN
    RAISE EXCEPTION 'This request was already answered' USING ERRCODE = 'P0001';
  END IF;
  RETURN public.commune_join_state(v_request.commune_id);
END;
$$;


--
-- Name: decide_operator(uuid, text, text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.decide_operator(p_operator_id uuid, p_decision text, p_note text, p_expected_version integer) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.data_api_user_id(); v_operator commune_private.operators; v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_row record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM commune_private.approvers WHERE user_id = v_actor) THEN
    RAISE EXCEPTION 'This page isn''t for your account' USING ERRCODE = '42501';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('approve', 'refuse', 'close') OR length(v_note) > 300 THEN
    RAISE EXCEPTION 'Invalid decision' USING ERRCODE = '22023';
  END IF;
  -- Homes before the operator, as every command about a home does.
  PERFORM 1 FROM commune_private.operator_homes h WHERE h.operator_id = p_operator_id ORDER BY h.id FOR UPDATE;
  SELECT * INTO v_operator FROM commune_private.operators WHERE id = p_operator_id FOR UPDATE;
  IF v_operator.id IS NULL OR v_operator.version IS DISTINCT FROM p_expected_version
    OR v_operator.status <> (CASE WHEN p_decision = 'close' THEN 'approved' ELSE 'checking' END) THEN
    RAISE EXCEPTION 'This changed while you were looking at it. Reload the page.' USING ERRCODE = 'P0001';
  END IF;
  -- Nobody checks a business they work for.
  IF EXISTS (SELECT 1 FROM commune_private.operator_staff s WHERE s.operator_id = p_operator_id AND s.user_id = v_actor AND s.active) THEN
    RAISE EXCEPTION 'You work for this one, so somebody else has to check it' USING ERRCODE = '42501';
  END IF;
  IF p_decision <> 'approve' AND v_note IS NULL THEN
    RAISE EXCEPTION 'Say why, so they know what to do' USING ERRCODE = '22023';
  END IF;
  UPDATE commune_private.operators SET status = CASE p_decision WHEN 'approve' THEN 'approved' WHEN 'refuse' THEN 'refused' ELSE 'closed' END,
    decided_by = v_actor, decided_at = now(), decision_note = v_note, version = version + 1 WHERE id = p_operator_id;
  IF p_decision = 'close' THEN
    UPDATE commune_private.home_tenancies t SET status = 'withdrawn' FROM commune_private.operator_homes h
      WHERE h.id = t.home_id AND h.operator_id = p_operator_id AND t.status = 'invited';
    FOR v_row IN UPDATE commune_private.home_tenancies t SET ends_on = commune_private.month_end(commune_private.uk_today()) FROM commune_private.operator_homes h
      WHERE h.id = t.home_id AND h.operator_id = p_operator_id AND t.status = 'yes' AND t.ends_on IS NULL RETURNING t.commune_id, t.ends_on LOOP
      PERFORM commune_private.notify_home(v_row.commune_id, 'home_ending', format('%s pays until %s.', v_operator.name, to_char(v_row.ends_on, 'FMDD FMMonth')));
    END LOOP;
  END IF;
  PERFORM commune_private.operator_note(p_operator_id, NULL, CASE p_decision WHEN 'approve' THEN 'approved' WHEN 'refuse' THEN 'refused' ELSE 'closed' END);
  PERFORM commune_private.admin_note(v_actor, CASE p_decision WHEN 'approve' THEN 'approved' WHEN 'refuse' THEN 'refused' ELSE 'closed' END, 'landlord:' || p_operator_id, v_note);
  INSERT INTO commune_private.operator_emails (kind, operator_id, user_id, queued_by)
    SELECT 'decided', p_operator_id, s.user_id, v_actor FROM commune_private.operator_staff s WHERE s.operator_id = p_operator_id AND s.active AND s.role = 'owner';
END;
$$;


--
-- Name: decline_my_invite(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.decline_my_invite(p_invite_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  UPDATE commune_private.invite_addressees SET declined_at = now()
    WHERE invite_id = p_invite_id AND user_id = commune_private.data_api_user_id() AND declined_at IS NULL;
END;
$$;


--
-- Name: delete_my_account(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.delete_my_account() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_email text; v_known boolean; v_commune uuid; v_home record;
  v_erased integer := 0; v_left integer := 0;
BEGIN
  -- The same lock as creating a commune, so neither runs in the middle of the other.
  PERFORM pg_advisory_xact_lock(hashtextextended('commune-create:' || v_actor, 0));
  SELECT lower(a.email) INTO v_email FROM commune_private.accounts(ARRAY[v_actor]) a;
  v_known := FOUND;

  -- Homes before communes, as every command about a home locks them.
  PERFORM commune_private.erase_from_operators(v_actor, v_email);
  PERFORM commune_private.erase_from_admin(v_actor, v_email);

  -- Communes first, in id order, as every other command locks them.
  FOR v_commune IN SELECT co.id FROM public.communes co
      WHERE EXISTS (SELECT 1 FROM public.commune_members m WHERE m.commune_id = co.id AND m.user_id = v_actor)
      ORDER BY co.id FOR UPDATE LOOP
    IF EXISTS (SELECT 1 FROM public.commune_members WHERE commune_id = v_commune AND user_id = v_actor AND active) THEN
      IF NOT EXISTS (SELECT 1 FROM public.commune_members WHERE commune_id = v_commune AND user_id <> v_actor AND active) THEN
        FOR v_home IN UPDATE commune_private.home_tenancies t SET status = 'ended', ended_at = now(), ends_on = coalesce(t.ends_on, commune_private.uk_today())
          FROM commune_private.operator_homes h WHERE h.id = t.home_id AND t.commune_id = v_commune AND commune_private.tenancy_live(t.status, t.ends_on, t.commune_id)
          RETURNING h.id, h.operator_id LOOP
          PERFORM commune_private.operator_note(v_home.operator_id, NULL, 'home_left', v_home.id);
        END LOOP;
        PERFORM commune_private.erase_commune(v_commune);
        v_erased := v_erased + 1;
        CONTINUE;
      END IF;
      PERFORM commune_private.withdraw_member(v_commune, v_actor);
      v_left := v_left + 1;
    END IF;
    PERFORM commune_private.erase_member_name(v_commune, v_actor);
  END LOOP;

  -- Emails that carry their name and are not sent yet do not go out.
  UPDATE public.reminder_email_outbox q SET payload = NULL,
      status = CASE WHEN q.status IN ('pending', 'sending') THEN 'suppressed' ELSE q.status END, updated_at = now()
    FROM public.reminders r WHERE r.id = q.reminder_id AND r.sender_user_id = v_actor;
  DELETE FROM public.invitation_email_deliveries WHERE sender_id = v_actor;

  -- Invitations with their address on, and what others sent only to them.
  DELETE FROM public.commune_invites WHERE accepted_by = v_actor OR lower(email) = v_email;
  DELETE FROM commune_private.invite_addressees WHERE user_id = v_actor;
  DELETE FROM public.reminders WHERE recipient_user_id = v_actor;
  DELETE FROM public.notifications WHERE recipient_user_id = v_actor;

  DELETE FROM public.commune_join_requests WHERE user_id = v_actor;
  DELETE FROM public.commune_join_code_tries WHERE user_id = v_actor;
  DELETE FROM public.announcement_acknowledgements WHERE user_id = v_actor;
  DELETE FROM public.fund_pledge_requests WHERE user_id = v_actor;
  DELETE FROM public.member_pay_links WHERE user_id = v_actor;
  DELETE FROM public.notification_preferences WHERE user_id = v_actor;
  DELETE FROM commune_private.confirmed_phones WHERE user_id = v_actor;
  DELETE FROM commune_private.client_reports WHERE user_id = v_actor;
  DELETE FROM commune_private.host_plans WHERE user_id = v_actor;
  DELETE FROM commune_private.plan_notices WHERE user_id = v_actor;
  DELETE FROM commune_private.store_events WHERE app_user_id = v_actor;

  IF v_known THEN
    PERFORM commune_private.erase_sign_in(v_actor, v_email);
  END IF;
  RETURN jsonb_build_object('alreadyDeleted', NOT v_known, 'communesDeleted', v_erased, 'communesLeft', v_left);
END;
$$;


--
-- Name: end_repair_job(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.end_repair_job(p_job_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_operator commune_private.operators := commune_private.operator_for(ARRAY['repairs']); v_row record;
BEGIN
  UPDATE commune_private.repair_jobs j SET ended_at = now() FROM commune_private.home_repairs r JOIN commune_private.operator_homes h ON h.id = r.home_id
    WHERE j.id = p_job_id AND r.id = j.repair_id AND h.operator_id = v_operator.id AND j.ended_at IS NULL RETURNING r.home_id, r.title, j.passed_to INTO v_row;
  IF v_row.home_id IS NULL THEN RAISE EXCEPTION 'That link has already ended' USING ERRCODE = 'P0001'; END IF;
  PERFORM commune_private.operator_note(v_operator.id, commune_private.data_api_user_id(), 'job_ended', v_row.home_id, v_row.passed_to || ': ' || v_row.title);
END;
$$;


--
-- Name: find_join_code(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.find_join_code(p_code text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_typed text := commune_private.typed_join_code(p_code);
  v_token text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Sign in required' USING ERRCODE = '28000';
  END IF;
  IF (SELECT count(*) FROM public.commune_join_code_tries WHERE user_id = v_actor
      AND tried_at > now() - interval '1 hour') >= 10 THEN
    RAISE EXCEPTION 'Too many codes tried. Wait an hour, or ask for the link or QR code instead.' USING ERRCODE = 'P0001';
  END IF;
  IF v_typed ~ '^[A-Z]{3,4}[A-HJKMNP-Z2-9]{5}$' THEN
    SELECT j.token INTO v_token FROM public.commune_join_codes j
      WHERE j.short_code = v_typed AND (commune_private.live_join_code(j.token)).id IS NOT NULL;
  END IF;
  IF v_token IS NULL THEN
    DELETE FROM public.commune_join_code_tries WHERE user_id = v_actor AND tried_at < now() - interval '1 day';
    INSERT INTO public.commune_join_code_tries (user_id) VALUES (v_actor);
  END IF;
  RETURN v_token;
END;
$_$;


--
-- Name: forget_phone(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.forget_phone(p_token text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  DELETE FROM commune_private.phones WHERE token = p_token AND user_id = commune_private.data_api_user_id() $$;


--
-- Name: hand_over_operation(uuid, text, date, text, date, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.hand_over_operation(p_operation_id uuid, p_to_member_id text, p_expected_date date, p_expected_assignee_id text, p_today date, p_reason text, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_commune_id uuid;
  v_op public.commune_operations%ROWTYPE;
  v_replay public.operation_occurrences%ROWTYPE;
  v_turn_owner_id text; v_to_name text; v_id uuid; v_description text;
  v_reason text := commune_private.occurrence_reason(p_reason);
BEGIN
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'A request id is required to hand over a task' USING ERRCODE = '22023';
  END IF;
  -- The commune first, then the task, as in update_operation.
  SELECT commune_id INTO v_commune_id FROM public.commune_operations WHERE id = p_operation_id;
  PERFORM 1 FROM public.communes WHERE id = v_commune_id FOR UPDATE;
  SELECT * INTO v_op FROM public.commune_operations WHERE id = p_operation_id FOR UPDATE;
  IF v_op.id IS NULL OR NOT public.is_commune_member(v_op.commune_id) THEN
    RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_replay FROM public.operation_occurrences WHERE actor_id = v_actor AND request_id = p_request_id;
  IF FOUND THEN
    IF v_replay.operation_id <> p_operation_id OR v_replay.action <> 'handed_over'
       OR v_replay.next_assignee_id IS DISTINCT FROM p_to_member_id THEN
      RAISE EXCEPTION 'This request was already used for a different change' USING ERRCODE = '22023';
    END IF;
    RETURN commune_private.occurrence_result(v_replay.id, true, p_operation_id);
  END IF;
  IF v_op.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'This task has been removed' USING ERRCODE = 'P0001';
  END IF;
  IF p_today IS NULL OR p_today NOT BETWEEN current_date - 1 AND current_date + 1 THEN
    RAISE EXCEPTION 'Check the date on this device and try again' USING ERRCODE = '22023';
  END IF;
  IF v_op.kind <> 'task' THEN
    RAISE EXCEPTION 'Only tasks can be handed over' USING ERRCODE = '22023';
  END IF;
  IF p_to_member_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.commune_members m
      WHERE m.commune_id = v_op.commune_id AND m.user_id = p_to_member_id AND m.active) THEN
    RAISE EXCEPTION 'Choose a current member of this commune' USING ERRCODE = '22023';
  END IF;
  IF p_expected_date IS DISTINCT FROM v_op.date OR p_expected_assignee_id IS DISTINCT FROM v_op.assignee_id THEN
    RAISE EXCEPTION 'This task has already moved on. Refresh to see who has it now.' USING ERRCODE = 'P0001';
  END IF;
  IF v_op.status <> 'open' THEN
    RAISE EXCEPTION 'This task is already done' USING ERRCODE = 'P0001';
  END IF;
  IF p_to_member_id = v_op.assignee_id THEN
    RAISE EXCEPTION 'They already have this task' USING ERRCODE = '22023';
  END IF;

  -- On a task that takes turns, remember whose turn it is. Handing it back
  -- to that person ends the cover.
  IF v_op.rotation_ids IS NOT NULL AND v_op.repeat <> 'none' THEN
    v_turn_owner_id := coalesce(v_op.turn_owner_id, v_op.assignee_id);
    IF v_turn_owner_id = p_to_member_id THEN v_turn_owner_id := NULL; END IF;
  END IF;
  v_to_name := commune_private.member_name(p_to_member_id);
  v_description := CASE
    WHEN v_op.turn_owner_id = p_to_member_id THEN 'Handed back to ' || v_to_name
    WHEN v_turn_owner_id IS NOT NULL THEN 'Handed to ' || v_to_name || ', covering for ' || commune_private.member_name(v_turn_owner_id)
    ELSE 'Handed to ' || v_to_name END || coalesce(': ' || v_reason, '');

  PERFORM set_config('commune.occurrence_event', 'on', true);
  UPDATE public.commune_operations SET assignee_id = p_to_member_id, assignee = v_to_name,
    turn_owner_id = v_turn_owner_id, updated_at = now() WHERE id = p_operation_id;
  PERFORM set_config('commune.occurrence_event', 'off', true);
  INSERT INTO public.operation_occurrences (operation_id, commune_id, action, due_on, assignee, actor_id, acted_on, acted_at, request_id,
      prev_date, prev_assignee, prev_status, prev_last_done, next_date, next_assignee, next_status, next_last_done,
      assignee_id, prev_assignee_id, next_assignee_id, reason, prev_turn_owner_id, next_turn_owner_id)
    VALUES (p_operation_id, v_op.commune_id, 'handed_over', v_op.date, v_op.assignee, v_actor, p_today, clock_timestamp(), p_request_id,
      v_op.date, v_op.assignee, v_op.status, v_op.last_done, v_op.date, v_to_name, v_op.status, v_op.last_done,
      v_op.assignee_id, v_op.assignee_id, p_to_member_id, v_reason, v_op.turn_owner_id, v_turn_owner_id)
    RETURNING id INTO v_id;
  INSERT INTO public.commune_events (commune_id, actor_id, kind, entity_id, title, description)
    VALUES (v_op.commune_id, v_actor, 'operations', p_operation_id, v_op.title, left(v_description, 240));
  RETURN commune_private.occurrence_result(v_id, false, p_operation_id);
END;
$$;


--
-- Name: invite_address_hint(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.invite_address_hint(p_token text) RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE v_account text; v_invited text;
BEGIN
  SELECT lower(u.email) INTO v_account
  FROM commune_private.accounts(ARRAY[commune_private.data_api_user_id()]) u;
  IF v_account IS NULL OR p_token IS NULL OR p_token !~ '^[0-9a-f]{64}$' THEN
    RETURN NULL;
  END IF;
  SELECT lower(i.email) INTO v_invited
  FROM public.commune_invites i
  WHERE i.token_hash = digest(p_token, 'sha256')
    AND i.expires_at > now() AND i.accepted_at IS NULL AND i.revoked_at IS NULL
    AND EXISTS (SELECT 1 FROM public.commune_members m WHERE m.commune_id = i.commune_id
      AND m.user_id = i.invited_by AND m.active AND m.role = 'admin');
  IF v_invited IS NULL OR v_invited = v_account THEN
    RETURN NULL;
  END IF;
  RETURN commune_private.masked_address(v_invited);
END;
$_$;


--
-- Name: invite_admin(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.invite_admin(p_email text, p_role text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.admin_actor(ARRAY[]::text[]); v_id uuid; v_email text := lower(btrim(coalesce(p_email, '')));
BEGIN
  IF NOT commune_private.is_email(v_email) OR p_role IS NULL OR p_role NOT IN ('owner', 'support', 'checks', 'money', 'viewer') THEN
    RAISE EXCEPTION 'Enter an email address and a role' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM commune_private.admin_team t WHERE t.active AND commune_private.verified_email(t.user_id) = v_email) THEN
    RAISE EXCEPTION 'They''re already on the team' USING ERRCODE = 'P0001';
  END IF;
  UPDATE commune_private.admin_invites SET status = 'withdrawn' WHERE email = v_email AND status = 'open';
  INSERT INTO commune_private.admin_invites (email, role, invited_by) VALUES (v_email, p_role, v_actor) RETURNING id INTO v_id;
  PERFORM commune_private.admin_note(v_actor, 'invited', 'invite:' || v_id, p_role);
END;
$$;


--
-- Name: invite_operator_staff(text, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.invite_operator_staff(p_email text, p_role text, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_operator commune_private.operators := commune_private.operator_for(ARRAY['owner']); v_email text := lower(btrim(coalesce(p_email, ''))); v_id uuid;
  v_result jsonb := commune_private.operator_command(p_request_id, 'staff'); v_actor text := commune_private.data_api_user_id();
BEGIN
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF NOT commune_private.is_email(v_email) OR p_role IS NULL OR p_role NOT IN ('owner', 'billing', 'homes', 'repairs') THEN
    RAISE EXCEPTION 'Enter an email address and a role' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM commune_private.operators WHERE id = v_operator.id FOR UPDATE;
  IF (SELECT count(*) FROM commune_private.operator_staff_invites i WHERE i.operator_id = v_operator.id AND i.created_at > now() - interval '1 day') >= 20 THEN
    RAISE EXCEPTION 'You''ve invited 20 people today. Try again tomorrow.' USING ERRCODE = 'P0001';
  END IF;
  UPDATE commune_private.operator_staff_invites SET status = 'withdrawn' WHERE operator_id = v_operator.id AND email = v_email AND status = 'open';
  INSERT INTO commune_private.operator_staff_invites (operator_id, email, role, invited_by) VALUES (v_operator.id, v_email, p_role, v_actor) RETURNING id INTO v_id;
  INSERT INTO commune_private.operator_emails (kind, operator_id, subject_id, email, queued_by) VALUES ('staff_invite', v_operator.id, v_id, v_email, v_actor);
  PERFORM commune_private.operator_note(v_operator.id, v_actor, 'staff_invited', NULL, v_email);
  RETURN commune_private.operator_answer(p_request_id, 'staff', jsonb_build_object('id', v_id));
END;
$$;


--
-- Name: invite_people(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.invite_people(p_token text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE
  v_email text;
  v_commune uuid;
  v_inviter text;
BEGIN
  SELECT lower(u.email) INTO v_email
  FROM commune_private.accounts(ARRAY[commune_private.data_api_user_id()]) u
  WHERE u."emailVerified" IS TRUE;
  IF v_email IS NULL OR p_token IS NULL OR p_token !~ '^[0-9a-f]{64}$' THEN
    RETURN NULL;
  END IF;
  SELECT i.commune_id, i.invited_by INTO v_commune, v_inviter
  FROM public.commune_invites i
  WHERE i.token_hash = digest(p_token, 'sha256')
    AND i.email = v_email AND i.expires_at > now()
    AND i.accepted_at IS NULL AND i.revoked_at IS NULL
    AND EXISTS (SELECT 1 FROM public.commune_members m WHERE m.commune_id = i.commune_id
      AND m.user_id = i.invited_by AND m.active AND m.role = 'admin');
  IF v_commune IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object(
    'inviter', (SELECT nullif(split_part(btrim(u.name), ' ', 1), '')
      FROM commune_private.accounts(ARRAY[v_inviter]) u),
    'members', coalesce((
      SELECT jsonb_agg(p.first_name ORDER BY p.is_inviter DESC, p.joined_at, p.user_id)
      FROM (
        SELECT m.user_id, m.joined_at, m.user_id = v_inviter AS is_inviter,
          coalesce(nullif(split_part(btrim(u.name), ' ', 1), ''), 'Member') AS first_name
        FROM public.commune_members m
        LEFT JOIN commune_private.accounts(ARRAY(SELECT x.user_id FROM public.commune_members x
          WHERE x.commune_id = v_commune AND x.active)) u ON u.id = m.user_id
        WHERE m.commune_id = v_commune AND m.active
        ORDER BY m.user_id = v_inviter DESC, m.joined_at, m.user_id
        LIMIT 12
      ) p), '[]'::jsonb));
END;
$_$;


--
-- Name: invite_to_homes(jsonb, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.invite_to_homes(p_invites jsonb, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_operator commune_private.operators := commune_private.operator_for(ARRAY['homes'], true); v_result jsonb := commune_private.operator_command(p_request_id, 'invite'); v_item jsonb;
BEGIN
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF jsonb_typeof(p_invites) IS DISTINCT FROM 'array' OR jsonb_array_length(p_invites) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Enter at least one email address' USING ERRCODE = '22023';
  END IF;
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_invites) ORDER BY value ->> 'homeId' LOOP
    PERFORM commune_private.send_home_invite(v_operator.id, commune_private.operator_home(v_operator.id, (v_item ->> 'homeId')::uuid), v_item ->> 'email');
  END LOOP;
  RETURN commune_private.operator_answer(p_request_id, 'invite', jsonb_build_object('sent', jsonb_array_length(p_invites)));
END;
$$;


--
-- Name: is_commune_admin(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_commune_admin(p_commune_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (SELECT 1 FROM public.commune_members m WHERE m.commune_id = p_commune_id
    AND m.user_id = commune_private.data_api_user_id() AND m.active AND m.role = 'admin');
$$;


--
-- Name: is_commune_member(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_commune_member(p_commune_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (SELECT 1 FROM public.commune_members m WHERE m.commune_id = p_commune_id
    AND m.user_id = commune_private.data_api_user_id() AND m.active);
$$;


--
-- Name: join_admin_team(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.join_admin_team() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.data_api_user_id(); v_invite commune_private.admin_invites;
BEGIN
  UPDATE commune_private.admin_invites SET status = 'accepted'
    WHERE email = commune_private.verified_email(v_actor) AND status = 'open' AND expires_at > now() RETURNING * INTO v_invite;
  IF v_invite.id IS NULL THEN RAISE EXCEPTION 'That invitation is no longer open' USING ERRCODE = 'P0001'; END IF;
  INSERT INTO commune_private.admin_team (user_id, role, added_by) VALUES (v_actor, v_invite.role, v_invite.invited_by)
    ON CONFLICT (user_id) DO UPDATE SET role = excluded.role, active = true, added_by = excluded.added_by, added_at = now();
  PERFORM commune_private.admin_note(v_actor, 'joined', v_invite.role, NULL);
END;
$$;


--
-- Name: keep_phone(text, text, text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.keep_phone(p_token text, p_platform text, p_kinds text[]) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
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
$_$;


--
-- Name: landlord_of_link(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.landlord_of_link(p_token text) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
  SELECT (commune_private.commune_operator(coalesce(
    (SELECT i.commune_id FROM public.commune_invites i WHERE p_token ~ '^[0-9a-f]{64}$' AND i.token_hash = digest(p_token, 'sha256')
      AND i.expires_at > now() AND i.accepted_at IS NULL AND i.revoked_at IS NULL),
    (SELECT (commune_private.live_join_code(p_token)).commune_id)))).name $_$;


--
-- Name: leave_landlord(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.leave_landlord(p_commune_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_id uuid := commune_private.commune_tenancy(p_commune_id); v_home commune_private.operator_homes; v_name text;
BEGIN
  IF NOT public.is_commune_admin(p_commune_id) THEN RAISE EXCEPTION 'Only an admin can do this' USING ERRCODE = '42501'; END IF;
  SELECT h.* INTO v_home FROM commune_private.operator_homes h JOIN commune_private.home_tenancies t ON t.home_id = h.id WHERE t.id = v_id FOR UPDATE OF h;
  UPDATE commune_private.home_tenancies SET status = 'ended', ended_at = now(), ends_on = coalesce(ends_on, commune_private.uk_today()) WHERE id = v_id AND status = 'yes';
  IF v_id IS NULL OR NOT FOUND THEN RAISE EXCEPTION 'No landlord pays for this commune' USING ERRCODE = 'P0001'; END IF;
  SELECT name INTO v_name FROM commune_private.operators WHERE id = v_home.operator_id;
  PERFORM commune_private.notify_home(p_commune_id, 'home_ending', format('%s no longer pays for this commune or sees who lives here.', v_name));
  PERFORM commune_private.operator_note(v_home.operator_id, NULL, 'home_left', v_home.id);
END;
$$;


--
-- Name: list_commune_invites(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.list_commune_invites(p_commune_id uuid) RETURNS TABLE(id uuid, email text, role text, created_at timestamp with time zone, expires_at timestamp with time zone, accepted_at timestamp with time zone, revoked_at timestamp with time zone, invited_by text, invited_by_name text, accepted_by text, invitee_name text, sent_via text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF NOT public.is_commune_admin(p_commune_id) THEN
    RAISE EXCEPTION 'Only a commune admin can view invites'
      USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT i.id, CASE WHEN i.accepted_by IS NULL OR EXISTS (SELECT 1 FROM public.commune_members m
      WHERE m.commune_id = i.commune_id AND m.user_id = i.accepted_by AND m.active) THEN i.email END, i.role, i.created_at, i.expires_at,
    i.accepted_at, i.revoked_at, i.invited_by, u.name, i.accepted_by,
    CASE WHEN i.accepted_by IS NULL OR EXISTS (SELECT 1 FROM public.commune_members m
      WHERE m.commune_id = i.commune_id AND m.user_id = i.accepted_by AND m.active) THEN i.invitee_name END,
    i.sent_via
  FROM public.commune_invites i
  LEFT JOIN commune_private.accounts(ARRAY(SELECT DISTINCT x.invited_by FROM public.commune_invites x WHERE x.commune_id = p_commune_id)) u ON u.id = i.invited_by
  WHERE i.commune_id = p_commune_id
  ORDER BY i.created_at DESC;
END;
$$;


--
-- Name: list_reminder_targets(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.list_reminder_targets(p_commune_id uuid) RETURNS TABLE(kind text, source_id uuid, recipient_user_id text, amount_minor bigint, currency text, label text, due_on date, last_sent_at timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF NOT public.is_commune_member(p_commune_id) THEN
    RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT 'nudge'::text, s.id, s.user_id,
    (s.amount_minor - s.settled_minor)::bigint,
    co.currency, e.title, e.due_on,
    (SELECT max(r.created_at) FROM public.reminders r
      WHERE r.kind = 'nudge' AND r.source_id = s.id
        AND r.recipient_user_id = s.user_id)
  FROM public.expense_shares s
  JOIN public.expenses e ON e.id = s.expense_id
  JOIN public.communes co ON co.id = e.commune_id
  JOIN public.commune_members m
    ON m.commune_id = co.id AND m.user_id = s.user_id
  WHERE e.commune_id = p_commune_id
    AND e.paid_by_user_id = commune_private.data_api_user_id()
    AND s.user_id <> commune_private.data_api_user_id()
    AND e.voided_at IS NULL AND m.active AND s.settled_minor < s.amount_minor
    AND e.due_on <= current_date
  UNION ALL
  SELECT 'chase'::text, c.id, c.user_id,
    (c.amount_minor - coalesce(paid.total, 0))::bigint,
    co.currency, f.name, c.due_on,
    (SELECT max(r.created_at) FROM public.reminders r
      WHERE r.kind = 'chase' AND r.source_id = c.id
        AND r.recipient_user_id = c.user_id)
  FROM public.fund_commitments c
  JOIN public.funds f ON f.id = c.fund_id
  JOIN public.communes co ON co.id = f.commune_id
  JOIN public.commune_members m
    ON m.commune_id = co.id AND m.user_id = c.user_id
  LEFT JOIN LATERAL (
    SELECT sum(fc.amount_minor) AS total
    FROM public.fund_contributions fc WHERE fc.commitment_id = c.id AND fc.voided_at IS NULL
  ) paid ON true
  WHERE f.commune_id = p_commune_id
    AND public.is_commune_admin(f.commune_id)
    AND c.user_id <> commune_private.data_api_user_id()
    AND m.active AND f.archived_at IS NULL AND c.cancelled_at IS NULL AND c.due_on <= current_date
    AND c.amount_minor > coalesce(paid.total, 0);
END;
$$;


--
-- Name: manage_commune_member(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.manage_commune_member(p_commune_id uuid, p_user_id text, p_action text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text:=commune_private.data_api_user_id(); v_member public.commune_members%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.communes WHERE id=p_commune_id FOR UPDATE;
  SELECT * INTO v_member FROM public.commune_members WHERE commune_id=p_commune_id AND user_id=p_user_id FOR UPDATE;
  IF NOT FOUND OR NOT v_member.active OR NOT public.is_commune_member(p_commune_id) OR
    (NOT public.is_commune_admin(p_commune_id) AND NOT (p_user_id=v_actor AND p_action='leave')) THEN
    RAISE EXCEPTION 'Only an admin can change other members' USING ERRCODE='42501'; END IF;
  IF p_action IS NULL OR p_action NOT IN ('admin','member','leave','remove') OR (p_action='leave' AND p_user_id<>v_actor) THEN
    RAISE EXCEPTION 'Invalid membership action' USING ERRCODE='22023'; END IF;
  IF v_member.role='admin' AND p_action<>'admin' AND NOT EXISTS(SELECT 1 FROM public.commune_members WHERE commune_id=p_commune_id AND active AND role='admin' AND user_id<>p_user_id) THEN
    RAISE EXCEPTION 'Keep at least one admin. Promote another member first.' USING ERRCODE='P0001'; END IF;
  IF p_action IN ('leave','remove') THEN
    IF EXISTS(SELECT 1 FROM public.expense_shares s JOIN public.expenses e ON e.id=s.expense_id WHERE e.commune_id=p_commune_id AND e.voided_at IS NULL AND s.settled_minor<s.amount_minor AND (s.user_id=p_user_id OR e.paid_by_user_id=p_user_id)) OR
      EXISTS(SELECT 1 FROM public.fund_commitments c JOIN public.funds f ON f.id=c.fund_id WHERE f.commune_id=p_commune_id AND c.user_id=p_user_id AND c.cancelled_at IS NULL AND c.amount_minor>(SELECT coalesce(sum(fc.amount_minor),0) FROM public.fund_contributions fc WHERE fc.commitment_id=c.id AND fc.voided_at IS NULL)) THEN
      RAISE EXCEPTION 'Resolve outstanding shares and pledges before this member leaves' USING ERRCODE='P0001'; END IF;
    IF EXISTS(SELECT 1 FROM public.recurring_bills b WHERE b.commune_id=p_commune_id AND NOT b.paused AND (b.paid_by_user_id=p_user_id OR EXISTS(SELECT 1 FROM jsonb_array_elements(b.shares) s WHERE s->>'user_id'=p_user_id))) THEN
      RAISE EXCEPTION 'Pause or update recurring bills that include this member first' USING ERRCODE='P0001'; END IF;
    UPDATE public.commune_members SET active=false,left_at=now() WHERE commune_id=p_commune_id AND user_id=p_user_id;
    PERFORM commune_private.revoke_orphaned_invites(p_commune_id);
  ELSE
    UPDATE public.commune_members SET role=p_action WHERE commune_id=p_commune_id AND user_id=p_user_id;
    IF v_member.role='admin' AND p_action='member' THEN PERFORM commune_private.revoke_orphaned_invites(p_commune_id); END IF;
  END IF;
END;
$$;


--
-- Name: mark_notification_read(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_notification_read(p_notification_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  UPDATE public.notifications SET read_at = coalesce(read_at, now())
    WHERE id = p_notification_id
      AND recipient_user_id = commune_private.data_api_user_id();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Notification not found' USING ERRCODE = '42501';
  END IF;
END;
$$;


--
-- Name: mark_operator_seen(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_operator_seen() RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  UPDATE commune_private.operator_staff SET seen_at = now() WHERE user_id = commune_private.data_api_user_id() AND active $$;


--
-- Name: member_profiles(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.member_profiles(p_commune_id uuid) RETURNS TABLE(id text, name text, email text, role text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF NOT public.is_commune_member(p_commune_id) THEN
    RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT u.id::text, u.name, CASE WHEN m.active THEN u.email END, m.role
  FROM public.commune_members m
  JOIN commune_private.accounts(ARRAY(SELECT x.user_id FROM public.commune_members x WHERE x.commune_id = p_commune_id)) u ON u.id = m.user_id
  WHERE m.commune_id = p_commune_id
  ORDER BY m.joined_at;
END;
$$;


--
-- Name: member_profiles_with_status(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.member_profiles_with_status(p_commune_id uuid) RETURNS TABLE(id text, name text, email text, role text, active boolean)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF NOT public.is_commune_member(p_commune_id) THEN
    RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT m.user_id, coalesce(u.name, 'Former member'), CASE WHEN m.active THEN u.email END, m.role, m.active
    FROM public.commune_members m LEFT JOIN commune_private.accounts(ARRAY(SELECT x.user_id FROM public.commune_members x WHERE x.commune_id = p_commune_id)) u ON u.id = m.user_id
    WHERE m.commune_id = p_commune_id ORDER BY m.joined_at;
END;
$$;


--
-- Name: move_admin_work(uuid, text, text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.move_admin_work(p_work_id uuid, p_state text, p_holder text, p_expected_version integer) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.admin_actor(ARRAY['support', 'checks', 'money']); v_work commune_private.admin_work; v_role text;
BEGIN
  SELECT role INTO v_role FROM commune_private.admin_team WHERE user_id = v_actor;
  SELECT * INTO v_work FROM commune_private.admin_work WHERE id = p_work_id FOR UPDATE;
  IF v_work.id IS NULL OR NOT (v_work.holder IS NOT DISTINCT FROM v_actor OR commune_private.admin_sees_work(v_role, v_work.kind)) THEN
    RAISE EXCEPTION 'That isn''t yours to change' USING ERRCODE = '42501';
  END IF;
  IF v_work.version <> p_expected_version THEN RAISE EXCEPTION 'This changed while you were looking at it. Reload the page.' USING ERRCODE = 'P0001'; END IF;
  IF p_state IS NULL OR p_state NOT IN ('new', 'doing', 'waiting', 'done') THEN RAISE EXCEPTION 'Invalid state' USING ERRCODE = '22023'; END IF;
  IF p_state = 'done' AND v_work.kind IN ('landlord', 'payment') AND v_work.subject IS NOT NULL THEN
    RAISE EXCEPTION '%', CASE v_work.kind WHEN 'landlord' THEN 'Approve or refuse them and this finishes itself' ELSE 'This finishes itself when they pay' END USING ERRCODE = 'P0001';
  END IF;
  IF p_holder IS NOT NULL AND NOT EXISTS (SELECT 1 FROM commune_private.admin_team t WHERE t.user_id = p_holder AND t.active AND (t.role = 'owner' OR commune_private.admin_sees_work(t.role, v_work.kind))) THEN
    RAISE EXCEPTION 'Their role can''t take this' USING ERRCODE = '22023';
  END IF;
  UPDATE commune_private.admin_work SET state = p_state, holder = CASE WHEN p_state = 'new' THEN NULL ELSE coalesce(p_holder, v_actor) END,
    done_at = CASE WHEN p_state = 'done' THEN now() END, version = version + 1 WHERE id = p_work_id;
END;
$$;


--
-- Name: move_operator_home(uuid, date, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.move_operator_home(p_home_id uuid, p_moving_on date, p_email text, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_operator commune_private.operators := commune_private.operator_for(ARRAY['homes'], true); v_result jsonb := commune_private.operator_command(p_request_id, 'move');
  v_home commune_private.operator_homes; v_today date := commune_private.uk_today(); v_now commune_private.home_tenancies;
BEGIN
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  v_home := commune_private.operator_home(v_operator.id, p_home_id);
  IF p_moving_on IS NULL OR p_moving_on <= v_today OR p_moving_on > v_today + 366 THEN
    RAISE EXCEPTION 'Choose a day from tomorrow' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_now FROM commune_private.home_tenancies t WHERE t.home_id = p_home_id AND commune_private.tenancy_live(t.status, t.ends_on, t.commune_id) FOR UPDATE;
  IF v_now.id IS NULL OR v_home.moving_on >= v_today THEN
    RAISE EXCEPTION 'That home has changed. Reload the page.' USING ERRCODE = 'P0001';
  END IF;
  UPDATE commune_private.operator_homes SET moving_on = p_moving_on WHERE id = p_home_id RETURNING * INTO v_home;
  UPDATE commune_private.home_tenancies SET ends_on = p_moving_on WHERE id = v_now.id;
  PERFORM commune_private.notify_home(v_now.commune_id, 'home_ending', format('%s pays until %s. Your commune, bills and notes stay yours.', v_operator.name, to_char(p_moving_on, 'FMDD FMMonth')));
  IF nullif(btrim(coalesce(p_email, '')), '') IS NOT NULL THEN PERFORM commune_private.send_home_invite(v_operator.id, v_home, p_email); END IF;
  PERFORM commune_private.operator_note(v_operator.id, commune_private.data_api_user_id(), 'home_move', p_home_id, to_char(p_moving_on, 'YYYY-MM-DD'));
  RETURN commune_private.operator_answer(p_request_id, 'move', jsonb_build_object('movingOn', p_moving_on));
END;
$$;


--
-- Name: my_communes(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_communes() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'kind', c.kind, 'currency', c.currency,
      'address', c.address, 'destination', c.destination, 'stayName', c.stay_name, 'stayAddress', c.stay_address,
      'chatLink', c.chat_link,
      'role', m.role, 'memberCount', (SELECT count(*) FROM public.commune_members cm WHERE cm.commune_id = c.id AND cm.active),
      'changeMark', commune_private.change_mark(c.id),
      'unreadNotices', commune_private.unread_notice_count(c.id, m.user_id),
      'landlord', (commune_private.commune_operator(c.id)).name) ORDER BY c.created_at DESC, c.id), '[]'::jsonb)
    FROM public.commune_members m JOIN public.communes c ON c.id = m.commune_id
    WHERE m.user_id = commune_private.data_api_user_id() AND m.active;
$$;


--
-- Name: my_declined_invites(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_declined_invites() RETURNS TABLE(id uuid, commune_id uuid, commune_name text, invited_by_name text, declined_at timestamp with time zone, keep_until timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.data_api_user_id();
BEGIN
  IF v_actor IS NULL THEN RETURN; END IF;
  RETURN QUERY
  SELECT DISTINCT ON (i.commune_id) i.id, i.commune_id, c.name, u.name, d.last_no, d.last_no + interval '30 days'
  FROM commune_private.invite_addressees a
  JOIN public.commune_invites i ON i.id = a.invite_id
  JOIN public.communes c ON c.id = i.commune_id
  JOIN LATERAL (SELECT max(n.declined_at) AS last_no FROM commune_private.invite_addressees n
    JOIN public.commune_invites x ON x.id = n.invite_id
    WHERE n.user_id = v_actor AND x.commune_id = i.commune_id AND x.invited_by = i.invited_by) d ON d.last_no > now() - interval '30 days'
  LEFT JOIN LATERAL commune_private.accounts(ARRAY[i.invited_by]) u ON true
  WHERE a.user_id = v_actor AND i.accepted_at IS NULL AND i.revoked_at IS NULL
    AND (a.declined_at > now() - interval '30 days' OR (a.declined_at IS NULL AND i.expires_at > now()))
    AND EXISTS (SELECT 1 FROM public.commune_members m WHERE m.commune_id = i.commune_id AND m.user_id = i.invited_by AND m.active AND m.role = 'admin')
    AND NOT EXISTS (SELECT 1 FROM public.commune_members m WHERE m.commune_id = i.commune_id AND m.user_id = v_actor AND m.active)
  ORDER BY i.commune_id, i.created_at DESC;
END;
$$;


--
-- Name: my_home(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_home(p_commune_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_id uuid; v_result jsonb;
BEGIN
  IF NOT public.is_commune_member(p_commune_id) THEN RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501'; END IF;
  v_id := commune_private.commune_tenancy(p_commune_id);
  SELECT jsonb_build_object('operator', o.name, 'kind', o.kind, 'reference', h.reference, 'building', h.building,
      'since', (t.answered_at AT TIME ZONE 'Europe/London')::date, 'endsOn', t.ends_on, 'canChange', public.is_commune_admin(p_commune_id),
      'elsewhere', (SELECT coalesce(jsonb_agg(n.user_id ORDER BY n.user_id), '[]'::jsonb) FROM commune_private.home_not_residents n
        JOIN public.commune_members m ON m.commune_id = t.commune_id AND m.user_id = n.user_id AND m.active WHERE n.tenancy_id = t.id))
    INTO v_result
    FROM commune_private.home_tenancies t JOIN commune_private.operator_homes h ON h.id = t.home_id JOIN commune_private.operators o ON o.id = h.operator_id
    WHERE t.id = v_id;
  RETURN v_result;
END;
$$;


--
-- Name: my_home_invites(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_home_invites() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.data_api_user_id(); v_email text := commune_private.verified_email(v_actor);
BEGIN
  RETURN jsonb_build_object(
    'homes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'operator', o.name, 'kind', o.kind, 'reference', h.reference, 'building', h.building,
        'startsOn', t.starts_on, 'expiresAt', t.expires_at) ORDER BY t.invited_at), '[]'::jsonb)
      FROM commune_private.home_tenancies t JOIN commune_private.operator_homes h ON h.id = t.home_id JOIN commune_private.operators o ON o.id = h.operator_id
      WHERE t.email = v_email AND t.status = 'invited' AND t.expires_at > now() AND o.status = 'approved' AND h.removed_at IS NULL),
    'teams', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'operator', o.name, 'role', i.role, 'expiresAt', i.expires_at) ORDER BY i.created_at), '[]'::jsonb)
      FROM commune_private.operator_staff_invites i JOIN commune_private.operators o ON o.id = i.operator_id
      WHERE i.email = v_email AND i.status = 'open' AND i.expires_at > now() AND o.status <> 'closed'),
    'operator', EXISTS (SELECT 1 FROM commune_private.operator_staff s WHERE s.user_id = v_actor AND s.active),
    'approver', EXISTS (SELECT 1 FROM commune_private.approvers a WHERE a.user_id = v_actor));
END;
$$;


--
-- Name: my_home_work(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_home_work(p_commune_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_tenancy commune_private.home_tenancies; v_home commune_private.operator_homes;
BEGIN
  IF NOT public.is_commune_member(p_commune_id) THEN RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_tenancy FROM commune_private.home_tenancies WHERE id = commune_private.commune_tenancy(p_commune_id);
  IF v_tenancy.id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO v_home FROM commune_private.operator_homes WHERE id = v_tenancy.home_id;
  RETURN jsonb_build_object(
    'today', commune_private.uk_today(),
    'repairs', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'detail', r.detail, 'urgent', r.urgent, 'fileId', r.file_id, 'sentAt', r.sent_at, 'sentBy', r.sent_by,
        'status', r.status, 'bookedOn', r.booked_on, 'bookedFrom', r.booked_from, 'reply', r.reply, 'fixedOn', r.fixed_on, 'version', r.version,
        'passedTo', (SELECT j.passed_to FROM commune_private.repair_jobs j WHERE j.repair_id = r.id AND j.ended_at IS NULL AND commune_private.repair_job_ends(j, r) > now())) ORDER BY r.sent_at DESC), '[]'::jsonb)
      FROM commune_private.home_repairs r WHERE r.tenancy_id = v_tenancy.id AND r.status <> 'withdrawn'),
    'visits', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'why', v.why, 'on', v.visit_on, 'from', v.visit_from, 'status', v.status, 'otherOn', v.other_on, 'otherFrom', v.other_from,
        'version', v.version) ORDER BY v.visit_on, v.visit_from), '[]'::jsonb)
      FROM commune_private.home_visits v WHERE v.tenancy_id = v_tenancy.id AND v.status <> 'cancelled' AND v.visit_on >= commune_private.uk_today()),
    'notices', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'title', n.title, 'body', n.body, 'sentAt', n.sent_at) ORDER BY n.sent_at DESC), '[]'::jsonb)
      FROM commune_private.home_notice_copies c JOIN commune_private.home_notices n ON n.id = c.notice_id WHERE c.tenancy_id = v_tenancy.id),
    'certificates', (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', c.kind, 'checkedOn', c.checked_on, 'dueOn', c.due_on, 'fileId', c.file_id) ORDER BY c.kind DESC), '[]'::jsonb)
      FROM commune_private.home_certificates c WHERE c.home_id = v_home.id AND c.replaced_at IS NULL),
    'pack', (SELECT p.sections FROM commune_private.home_packs p WHERE p.operator_id = v_home.operator_id AND p.building = v_home.building));
END;
$$;


--
-- Name: my_invites(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_invites() RETURNS TABLE(id uuid, commune_id uuid, commune_name text, invited_by_name text, created_at timestamp with time zone, expires_at timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.data_api_user_id();
BEGIN
  IF v_actor IS NULL THEN RETURN; END IF;
  RETURN QUERY
  SELECT DISTINCT ON (i.commune_id) i.id, i.commune_id, c.name, u.name, i.created_at, i.expires_at
  FROM commune_private.invite_addressees a
  JOIN public.commune_invites i ON i.id = a.invite_id
  JOIN public.communes c ON c.id = i.commune_id
  LEFT JOIN LATERAL commune_private.accounts(ARRAY[i.invited_by]) u ON true
  WHERE a.user_id = v_actor AND a.declined_at IS NULL
    AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
    AND EXISTS (SELECT 1 FROM public.commune_members m WHERE m.commune_id = i.commune_id AND m.user_id = i.invited_by AND m.active AND m.role = 'admin')
    AND NOT EXISTS (SELECT 1 FROM public.commune_members m WHERE m.commune_id = i.commune_id AND m.user_id = v_actor AND m.active)
    AND NOT EXISTS (SELECT 1 FROM commune_private.invite_addressees d
      JOIN public.commune_invites x ON x.id = d.invite_id
      WHERE d.user_id = v_actor AND d.declined_at > now() - interval '30 days'
        AND x.commune_id = i.commune_id AND x.invited_by = i.invited_by)
  ORDER BY i.commune_id, i.created_at DESC;
END;
$$;


--
-- Name: my_join_requests(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_join_requests() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'communeName', c.name, 'communeKind', c.kind,
      'createdAt', r.created_at) ORDER BY r.created_at DESC), '[]'::jsonb)
  FROM public.commune_join_requests r JOIN public.communes c ON c.id = r.commune_id
  WHERE r.user_id = commune_private.data_api_user_id() AND r.status = 'pending';
$$;


--
-- Name: my_pay_links(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_pay_links() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Sign in to see how people pay you' USING ERRCODE = '42501';
  END IF;
  RETURN commune_private.pay_links_for(v_actor);
END;
$$;


--
-- Name: my_plan(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_plan() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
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


--
-- Name: my_unread_notices(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_unread_notices() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT coalesce(jsonb_agg(n.notice || jsonb_build_object(
      'senderName', names.value ->> (n.notice ->> 'senderUserId'),
      'fundId', (SELECT f.id FROM public.fund_commitments c JOIN public.funds f ON f.id = c.fund_id
        WHERE n.notice ->> 'kind' IN ('pledge-changed', 'pledge-cancelled') AND c.id = (n.notice ->> 'sourceId')::uuid
          AND f.archived_at IS NULL))
    ORDER BY (n.notice ->> 'createdAt')::timestamptz DESC, n.notice ->> 'id'), '[]'::jsonb)
  FROM public.commune_members m
  CROSS JOIN LATERAL (SELECT commune_private.member_names(m.commune_id) AS value) names
  CROSS JOIN LATERAL jsonb_array_elements(commune_private.snapshot_notifications(m.commune_id, m.user_id)) n(notice)
  WHERE m.user_id = commune_private.data_api_user_id() AND m.active
    AND commune_private.unread_notice_count(m.commune_id, m.user_id) > 0
    AND n.notice ->> 'readAt' IS NULL;
$$;


--
-- Name: new_home_file(text, text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.new_home_file(p_kind text, p_content_type text, p_size_bytes integer) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.data_api_user_id(); v_id uuid;
BEGIN
  IF NOT coalesce(p_kind IN ('document', 'repair', 'certificate') AND p_size_bytes BETWEEN 1 AND 8388608
    AND (p_content_type IN ('image/jpeg', 'image/png', 'image/webp') OR (p_content_type = 'application/pdf' AND p_kind <> 'repair')), false) THEN
    RAISE EXCEPTION 'Choose a picture%, up to 8 MB', CASE WHEN p_kind IS DISTINCT FROM 'repair' THEN ' or a PDF' ELSE '' END USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('home-files:' || v_actor, 0));
  -- An access token outlives a deleted account by some minutes.
  IF NOT EXISTS (SELECT 1 FROM commune_private.accounts(ARRAY[v_actor])) THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  IF (SELECT count(*) FROM commune_private.home_files WHERE uploaded_by = v_actor AND created_at > now() - interval '1 day') >= 60 THEN
    RAISE EXCEPTION 'You''ve added 60 files today. Try again tomorrow.' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO commune_private.home_files (kind, content_type, size_bytes, uploaded_by) VALUES (p_kind, p_content_type, p_size_bytes, v_actor) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;


--
-- Name: note_admin_work(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.note_admin_work(p_work_id uuid, p_body text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.admin_actor(ARRAY['support', 'checks', 'money']); v_role text;
BEGIN
  SELECT role INTO v_role FROM commune_private.admin_team WHERE user_id = v_actor;
  IF NOT EXISTS (SELECT 1 FROM commune_private.admin_work w WHERE w.id = p_work_id AND (w.holder = v_actor OR commune_private.admin_sees_work(v_role, w.kind))) THEN
    RAISE EXCEPTION 'That isn''t yours to change' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(coalesce(p_body, ''))) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Write something first' USING ERRCODE = '22023'; END IF;
  INSERT INTO commune_private.admin_work_notes (work_id, user_id, body) VALUES (p_work_id, v_actor, btrim(p_body));
END;
$$;


--
-- Name: operator_account(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.operator_account() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.data_api_user_id(); v_staff commune_private.operator_staff; v_operator commune_private.operators; v_today date := commune_private.uk_today();
BEGIN
  SELECT * INTO v_staff FROM commune_private.operator_staff WHERE user_id = v_actor AND active;
  IF v_staff.user_id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO v_operator FROM commune_private.operators WHERE id = v_staff.operator_id;
  RETURN jsonb_build_object(
    'today', v_today,
    'operator', jsonb_build_object('id', v_operator.id, 'name', v_operator.name, 'kind', v_operator.kind, 'status', v_operator.status, 'note', v_operator.decision_note),
    'me', jsonb_build_object('id', v_actor, 'name', commune_private.member_name(v_actor), 'role', v_staff.role),
    'team', (SELECT jsonb_agg(jsonb_build_object('id', s.user_id, 'name', commune_private.member_name(s.user_id), 'role', s.role) ORDER BY s.joined_at, s.user_id)
      FROM commune_private.operator_staff s WHERE s.operator_id = v_operator.id AND s.active),
    'teamInvites', CASE WHEN v_staff.role = 'owner' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'email', i.email, 'role', i.role) ORDER BY i.created_at), '[]'::jsonb)
      FROM commune_private.operator_staff_invites i WHERE i.operator_id = v_operator.id AND i.status = 'open' AND i.expires_at > now()) ELSE '[]'::jsonb END,
    'homes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'reference', h.reference, 'building', h.building,
        'state', CASE
          WHEN h.moving_on >= v_today THEN 'moving'
          WHEN cur.id IS NOT NULL THEN CASE WHEN cur.ends_on IS NULL THEN 'on' ELSE 'ending' END
          WHEN nxt.id IS NOT NULL THEN 'invited'
          WHEN last.status IN ('no', 'expired', 'invited') THEN 'back' ELSE 'new' END,
        'since', CASE WHEN cur.id IS NOT NULL THEN (cur.answered_at AT TIME ZONE 'Europe/London')::date END,
        'endsOn', cur.ends_on,
        'movingOn', CASE WHEN h.moving_on >= v_today THEN h.moving_on END,
        'invite', CASE WHEN nxt.status = 'invited' THEN jsonb_build_object('email', CASE WHEN v_staff.role IN ('owner', 'homes') THEN nxt.email END, 'expiresAt', nxt.expires_at)
          END,
        'nextSaidYes', coalesce(h.moving_on >= v_today, false) AND nxt.status IS NOT DISTINCT FROM 'yes',
        'people', CASE WHEN cur.id IS NOT NULL AND v_staff.role <> 'billing' THEN commune_private.home_people(cur.id) END)
        ORDER BY h.building, length(h.reference), h.reference), '[]'::jsonb)
      FROM commune_private.operator_homes h
      -- Who is there now: until moving day, the people leaving.
      LEFT JOIN LATERAL (SELECT t.* FROM commune_private.home_tenancies t WHERE t.home_id = h.id AND commune_private.tenancy_live(t.status, t.ends_on, t.commune_id)
        AND (t.starts_on IS NULL OR t.starts_on <= v_today OR h.moving_on IS NULL) AND NOT (coalesce(h.moving_on >= v_today, false) AND t.ends_on IS NULL)
        ORDER BY t.ends_on DESC NULLS FIRST LIMIT 1) cur ON true
      LEFT JOIN LATERAL (SELECT t.* FROM commune_private.home_tenancies t WHERE t.home_id = h.id AND t.ends_on IS NULL AND t.id IS DISTINCT FROM cur.id
        AND (t.status = 'yes' OR (t.status = 'invited' AND t.expires_at > now())) LIMIT 1) nxt ON true
      LEFT JOIN LATERAL (SELECT t.status FROM commune_private.home_tenancies t WHERE t.home_id = h.id ORDER BY t.invited_at DESC, t.status = 'withdrawn' LIMIT 1) last ON true
      WHERE h.operator_id = v_operator.id AND h.removed_at IS NULL),
    'log', (SELECT coalesce(jsonb_agg(jsonb_build_object('at', l.at, 'kind', l.kind, 'home', h.reference, 'detail', l.detail,
        'by', CASE WHEN l.actor IS NOT NULL THEN coalesce((SELECT left(a.name, 80) FROM commune_private.accounts(ARRAY[l.actor]) a), 'Former member') END, 'new', l.at > v_staff.seen_at AND l.actor IS DISTINCT FROM v_actor) ORDER BY l.id DESC), '[]'::jsonb)
      FROM (SELECT * FROM commune_private.operator_log x WHERE x.operator_id = v_operator.id
        AND (v_staff.role IN ('owner', 'billing') OR x.kind NOT LIKE 'payment%') AND (v_staff.role = 'owner' OR x.kind NOT LIKE 'staff%')
        ORDER BY x.id DESC LIMIT 30) l LEFT JOIN commune_private.operator_homes h ON h.id = l.home_id));
END;
$$;


--
-- Name: operator_billing(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.operator_billing() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id(); v_operator commune_private.operators; v_today date := commune_private.uk_today(); v_next date; v_homes integer;
BEGIN
  SELECT o.* INTO v_operator FROM commune_private.operator_staff s JOIN commune_private.operators o ON o.id = s.operator_id WHERE s.user_id = v_actor AND s.active AND s.role IN ('owner', 'billing');
  IF v_operator.id IS NULL THEN RETURN NULL; END IF;
  -- The next 1st that has a price.
  SELECT greatest((date_trunc('month', v_today::timestamp) + interval '1 month')::date, min(from_on)) INTO v_next FROM commune_private.operator_prices;
  SELECT count(*) INTO v_homes FROM commune_private.operator_billable_homes(v_operator.id, v_next);
  RETURN jsonb_build_object(
    'next', CASE WHEN v_next IS NOT NULL AND v_operator.status = 'approved' THEN commune_private.operator_quote(v_homes, v_next) || jsonb_build_object('on', v_next) END,
    -- Bills have started, rather than only been announced.
    'started', EXISTS (SELECT 1 FROM commune_private.operator_prices WHERE from_on < v_next),
    'card', (SELECT jsonb_build_object('brand', card_brand, 'last4', card_last4) FROM commune_private.operator_payers WHERE operator_id = v_operator.id AND card_last4 IS NOT NULL),
    'failed', CASE WHEN v_operator.payment_failed_at IS NOT NULL THEN jsonb_build_object('until', ((v_operator.payment_failed_at + interval '14 days') AT TIME ZONE 'Europe/London')::date,
      'paused', NOT commune_private.operator_in_grace(v_operator.payment_failed_at),
      'owedMinor', (SELECT coalesce(sum(b.total_minor), 0) FROM commune_private.operator_bills b WHERE b.operator_id = v_operator.id AND b.status = 'open')) END,
    'bills', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'month', b.month, 'homes', b.homes, 'totalMinor', b.total_minor,
        'state', CASE WHEN b.status = 'paid' THEN 'paid' WHEN b.failed_at IS NOT NULL THEN 'failed' ELSE 'taking' END, 'url', b.invoice_url) ORDER BY b.month DESC), '[]'::jsonb)
      FROM (SELECT * FROM commune_private.operator_bills x WHERE x.operator_id = v_operator.id ORDER BY x.month DESC LIMIT 24) b));
END;
$$;


--
-- Name: operator_checks(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.operator_checks() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM commune_private.approvers WHERE user_id = commune_private.data_api_user_id()) THEN
    RAISE EXCEPTION 'This page isn''t for your account' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'kind', o.kind, 'status', o.status, 'version', o.version,
      'companyNumber', o.company_number, 'redressScheme', o.redress_scheme, 'redressNumber', o.redress_number, 'documentId', o.document_id,
      'person', a.name, 'email', a.email, 'sentAt', o.created_at, 'decidedAt', o.decided_at, 'note', o.decision_note,
      'homes', (SELECT count(*) FROM commune_private.operator_homes h WHERE h.operator_id = o.id AND h.removed_at IS NULL),
      'homesOn', (SELECT count(DISTINCT t.home_id) FROM commune_private.operator_homes h JOIN commune_private.home_tenancies t ON t.home_id = h.id
        WHERE h.operator_id = o.id AND commune_private.tenancy_live(t.status, t.ends_on, t.commune_id)))
      ORDER BY o.status = 'checking' DESC, coalesce(o.decided_at, o.created_at) DESC), '[]'::jsonb)
    FROM commune_private.operators o LEFT JOIN LATERAL commune_private.accounts(ARRAY[o.created_by]) a ON true);
END;
$$;


--
-- Name: operator_work(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.operator_work() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_operator commune_private.operators := commune_private.operator_for(ARRAY['homes', 'repairs']); v_today date := commune_private.uk_today();
BEGIN
  RETURN jsonb_build_object(
    'repairs', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'homeId', r.home_id, 'title', r.title, 'detail', r.detail, 'urgent', r.urgent, 'fileId', r.file_id, 'sentAt', r.sent_at,
        'status', r.status, 'bookedOn', r.booked_on, 'bookedFrom', r.booked_from, 'reply', r.reply, 'fixedOn', r.fixed_on, 'version', r.version,
        'job', (SELECT jsonb_build_object('id', j.id, 'to', j.passed_to, 'note', j.note, 'token', j.token, 'endsOn', (commune_private.repair_job_ends(j, r) AT TIME ZONE 'Europe/London')::date)
          FROM commune_private.repair_jobs j WHERE j.repair_id = r.id AND j.ended_at IS NULL AND commune_private.repair_job_ends(j, r) > now())) ORDER BY r.sent_at DESC), '[]'::jsonb)
      FROM commune_private.home_repairs r JOIN commune_private.operator_homes h ON h.id = r.home_id
      WHERE h.operator_id = v_operator.id AND h.removed_at IS NULL AND r.status <> 'withdrawn' AND (r.status <> 'fixed' OR r.fixed_on > v_today - 90)),
    'visits', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'homeId', v.home_id, 'why', v.why, 'on', v.visit_on, 'from', v.visit_from, 'status', v.status,
        'otherOn', v.other_on, 'otherFrom', v.other_from, 'version', v.version) ORDER BY v.visit_on, v.visit_from), '[]'::jsonb)
      FROM commune_private.home_visits v JOIN commune_private.operator_homes h ON h.id = v.home_id JOIN commune_private.home_tenancies t ON t.id = v.tenancy_id
      WHERE h.operator_id = v_operator.id AND h.removed_at IS NULL AND v.status <> 'cancelled' AND v.visit_on >= v_today AND commune_private.tenancy_live(t.status, t.ends_on, t.commune_id)),
    'notices', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'building', n.building, 'title', n.title, 'body', n.body, 'sentAt', n.sent_at,
        'homes', (SELECT count(*) FROM commune_private.home_notice_copies c WHERE c.notice_id = n.id)) ORDER BY n.sent_at DESC), '[]'::jsonb)
      FROM (SELECT * FROM commune_private.home_notices x WHERE x.operator_id = v_operator.id ORDER BY x.sent_at DESC LIMIT 60) n),
    'certificates', (SELECT coalesce(jsonb_agg(jsonb_build_object('homeId', c.home_id, 'kind', c.kind, 'checkedOn', c.checked_on, 'dueOn', c.due_on, 'fileId', c.file_id) ORDER BY c.due_on), '[]'::jsonb)
      FROM commune_private.home_certificates c JOIN commune_private.operator_homes h ON h.id = c.home_id WHERE h.operator_id = v_operator.id AND h.removed_at IS NULL AND c.replaced_at IS NULL),
    'packs', (SELECT coalesce(jsonb_object_agg(p.building, jsonb_build_object('sections', p.sections, 'version', p.version)), '{}'::jsonb) FROM commune_private.home_packs p WHERE p.operator_id = v_operator.id));
END;
$$;


--
-- Name: pass_home_repair(uuid, text, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.pass_home_repair(p_repair_id uuid, p_to text, p_note text, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_operator commune_private.operators := commune_private.operator_for(ARRAY['repairs'], true); v_result jsonb := commune_private.operator_command(p_request_id, 'pass'); v_repair commune_private.home_repairs;
  v_to text := regexp_replace(btrim(coalesce(p_to, '')), '\s+', ' ', 'g'); v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_job commune_private.repair_jobs;
BEGIN
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  SELECT r.* INTO v_repair FROM commune_private.home_repairs r JOIN commune_private.operator_homes h ON h.id = r.home_id
    WHERE r.id = p_repair_id AND h.operator_id = v_operator.id AND h.removed_at IS NULL FOR UPDATE OF r;
  IF v_repair.id IS NULL THEN RAISE EXCEPTION 'That repair isn''t in your list' USING ERRCODE = '42501'; END IF;
  IF v_repair.status NOT IN ('new', 'booked') THEN RAISE EXCEPTION 'That repair has changed. Look again.' USING ERRCODE = 'P0001'; END IF;
  IF length(v_to) NOT BETWEEN 2 AND 60 THEN RAISE EXCEPTION 'Say who it''s for, in up to 60 characters' USING ERRCODE = '22023'; END IF;
  IF length(v_note) > 300 THEN RAISE EXCEPTION 'Keep the note to 300 characters' USING ERRCODE = '22023'; END IF;
  UPDATE commune_private.repair_jobs SET ended_at = now() WHERE repair_id = v_repair.id AND ended_at IS NULL;
  INSERT INTO commune_private.repair_jobs (repair_id, token, passed_to, note)
    VALUES (v_repair.id, encode(sha256(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid())), 'hex'), v_to, v_note) RETURNING * INTO v_job;
  PERFORM commune_private.operator_note(v_operator.id, commune_private.data_api_user_id(), 'job_passed', v_repair.home_id, v_job.passed_to || ': ' || v_repair.title);
  RETURN commune_private.operator_answer(p_request_id, 'pass', jsonb_build_object('id', v_job.id, 'token', v_job.token));
END;
$$;


--
-- Name: pledge_fund(uuid, bigint, date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.pledge_fund(p_fund_id uuid, p_amount_minor bigint, p_due_on date) RETURNS uuid
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT (public.pledge_fund_command(p_fund_id, p_amount_minor, p_due_on, gen_random_uuid()) ->> 'id')::uuid;
$$;


--
-- Name: pledge_fund_command(uuid, bigint, date, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.pledge_fund_command(p_fund_id uuid, p_amount_minor bigint, p_due_on date, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_request public.fund_pledge_requests%ROWTYPE;
  v_existing public.fund_commitments%ROWTYPE;
  v_commune uuid; v_archived timestamptz; v_id uuid; v_cancelled timestamptz;
BEGIN
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'A request id is required to make a pledge' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'commune-pledge-request:' || v_actor || ':' || p_request_id::text, 0));
  PERFORM commune_private.lock_fund_membership(p_fund_id);
  SELECT commune_id, archived_at INTO v_commune, v_archived FROM public.funds WHERE id = p_fund_id FOR UPDATE;
  IF NOT public.is_commune_member(v_commune) THEN RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501'; END IF;
  -- A repeat returns the pledge only while it stands as this request left it:
  -- same fund and figures, not cancelled, unchanged, and not made again since
  -- by a later request.
  SELECT * INTO v_request FROM public.fund_pledge_requests WHERE user_id = v_actor AND request_id = p_request_id;
  IF FOUND THEN
    SELECT * INTO v_existing FROM public.fund_commitments WHERE id = v_request.commitment_id;
    IF v_existing.fund_id IS DISTINCT FROM p_fund_id OR v_archived IS NOT NULL OR v_existing.cancelled_at IS NOT NULL
       OR v_request.amount_minor IS DISTINCT FROM p_amount_minor OR v_request.due_on IS DISTINCT FROM p_due_on
       OR v_existing.amount_minor IS DISTINCT FROM v_request.amount_minor OR v_existing.due_on IS DISTINCT FROM v_request.due_on
       OR EXISTS (SELECT 1 FROM public.fund_pledge_requests r
         WHERE r.commitment_id = v_request.commitment_id AND r.seq > v_request.seq) THEN
      RAISE EXCEPTION 'This request was already used for a different change' USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object('id', v_existing.id, 'duplicate', true);
  END IF;
  IF v_archived IS NOT NULL OR p_amount_minor IS NULL OR p_amount_minor NOT BETWEEN 1 AND 1000000000000 OR p_due_on IS NULL THEN
    RAISE EXCEPTION 'Invalid pledge or archived fund' USING ERRCODE = '22023'; END IF;
  SELECT id, cancelled_at INTO v_id, v_cancelled FROM public.fund_commitments WHERE fund_id = p_fund_id AND user_id = v_actor FOR UPDATE;
  IF FOUND THEN
    IF v_cancelled IS NULL THEN RAISE EXCEPTION 'You already have a pledge; edit it instead' USING ERRCODE = 'P0001'; END IF;
    UPDATE public.fund_commitments SET amount_minor = p_amount_minor, due_on = p_due_on, cancelled_at = NULL WHERE id = v_id;
  ELSE
    INSERT INTO public.fund_commitments (fund_id, user_id, amount_minor, due_on)
      VALUES (p_fund_id, v_actor, p_amount_minor, p_due_on) RETURNING id INTO v_id;
  END IF;
  INSERT INTO public.fund_pledge_requests (user_id, request_id, commitment_id, amount_minor, due_on)
    VALUES (v_actor, p_request_id, v_id, p_amount_minor, p_due_on);
  RETURN jsonb_build_object('id', v_id, 'duplicate', false);
END;
$$;


--
-- Name: post_announcement(uuid, text, text, boolean, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.post_announcement(p_commune_id uuid, p_title text, p_body text, p_needs_acknowledgement boolean, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_title text := btrim(coalesce(p_title, ''));
  v_body text := btrim(coalesce(p_body, ''));
  v_existing public.commune_announcements%ROWTYPE;
  v_id uuid;
BEGIN
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'A request id is required to post an announcement' USING ERRCODE = '22023';
  END IF;
  IF NOT public.is_commune_admin(p_commune_id) THEN
    RAISE EXCEPTION 'Only an admin can post an announcement' USING ERRCODE = '42501';
  END IF;
  -- Serialise posts in one commune so the active limit holds.
  PERFORM 1 FROM public.communes WHERE id = p_commune_id FOR UPDATE;
  SELECT * INTO v_existing FROM public.commune_announcements WHERE author_id = v_actor AND request_id = p_request_id;
  IF FOUND THEN
    IF v_existing.commune_id <> p_commune_id OR v_existing.title <> v_title THEN
      RAISE EXCEPTION 'This request was already used for a different announcement' USING ERRCODE = '22023';
    END IF;
    RETURN commune_private.announcement_result(v_existing.id, true);
  END IF;
  IF length(v_title) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'Give the announcement a title of up to 80 characters' USING ERRCODE = '22023';
  END IF;
  IF length(v_body) > 1000 THEN
    RAISE EXCEPTION 'Keep the announcement to 1000 characters' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) FROM public.commune_announcements
      WHERE commune_id = p_commune_id AND archived_at IS NULL) >= 20 THEN
    RAISE EXCEPTION 'There are already 20 announcements up. Take one down first.' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.commune_announcements (commune_id, author_id, title, body, needs_acknowledgement, request_id)
    VALUES (p_commune_id, v_actor, v_title, v_body, coalesce(p_needs_acknowledgement, false), p_request_id)
    RETURNING id INTO v_id;
  INSERT INTO public.commune_events (commune_id, actor_id, kind, entity_id, title, description)
    VALUES (p_commune_id, v_actor, 'announcements', v_id, v_title,
      CASE WHEN coalesce(p_needs_acknowledgement, false) THEN 'Posted. Please confirm you have seen it' ELSE 'Posted' END);
  RETURN commune_private.announcement_result(v_id, false);
END;
$$;


--
-- Name: preview_commune_invite(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.preview_commune_invite(p_token text) RETURNS TABLE(commune_name text, role text, expires_at timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_email text;
BEGIN
  IF v_actor IS NULL OR p_token IS NULL OR p_token !~ '^[0-9a-f]{64}$' THEN
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM commune_private.accounts(ARRAY[v_actor])) THEN
    RETURN;
  END IF;
  SELECT lower(u.email) INTO v_email
  FROM commune_private.accounts(ARRAY[v_actor]) u
  WHERE u."emailVerified" IS TRUE;
  RETURN QUERY
  SELECT c.name, i.role, i.expires_at
  FROM public.commune_invites i
  JOIN public.communes c ON c.id = i.commune_id
  WHERE i.token_hash = digest(p_token, 'sha256')
    AND (i.email IS NULL OR i.email = v_email) AND i.expires_at > now()
    AND i.accepted_at IS NULL AND i.revoked_at IS NULL
    AND EXISTS (SELECT 1 FROM public.commune_members m WHERE m.commune_id = i.commune_id
      AND m.user_id = i.invited_by AND m.active AND m.role = 'admin');
END;
$_$;


--
-- Name: preview_join_code(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.preview_join_code(p_token text) RETURNS TABLE(commune_name text, commune_kind text, member_count integer, join_mode text, already_member boolean, waiting boolean)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_code public.commune_join_codes%ROWTYPE;
BEGIN
  IF v_actor IS NULL THEN RETURN; END IF;
  v_code := commune_private.live_join_code(p_token);
  IF v_code.id IS NULL THEN RETURN; END IF;
  RETURN QUERY
  SELECT c.name, c.kind,
    (SELECT count(*)::integer FROM public.commune_members m WHERE m.commune_id = c.id AND m.active),
    c.join_mode,
    EXISTS (SELECT 1 FROM public.commune_members m WHERE m.commune_id = c.id AND m.user_id = v_actor AND m.active),
    EXISTS (SELECT 1 FROM public.commune_join_requests r WHERE r.commune_id = c.id AND r.user_id = v_actor AND r.status = 'pending')
  FROM public.communes c WHERE c.id = v_code.commune_id;
END;
$$;


--
-- Name: record_fund_contribution(uuid, bigint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_fund_contribution(p_commitment_id uuid, p_amount_minor bigint) RETURNS uuid
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT (public.record_fund_contribution_command(p_commitment_id, p_amount_minor, gen_random_uuid()) ->> 'id')::uuid;
$$;


--
-- Name: record_fund_contribution_command(uuid, bigint, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_fund_contribution_command(p_commitment_id uuid, p_amount_minor bigint, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_existing public.fund_contributions%ROWTYPE;
  v_row public.fund_commitments%ROWTYPE; v_commune uuid; v_archived timestamptz; v_paid bigint; v_id uuid;
BEGIN
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'A request id is required to record a contribution' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'commune-contribution-request:' || v_actor || ':' || p_request_id::text, 0));
  PERFORM commune_private.lock_fund_membership((SELECT fund_id FROM public.fund_commitments WHERE id=p_commitment_id));
  SELECT f.commune_id,f.archived_at INTO v_commune,v_archived FROM public.funds f JOIN public.fund_commitments c ON c.fund_id=f.id WHERE c.id=p_commitment_id FOR UPDATE OF f;
  SELECT * INTO v_row FROM public.fund_commitments WHERE id=p_commitment_id FOR UPDATE;
  IF NOT public.is_commune_admin(v_commune) THEN RAISE EXCEPTION 'Only an admin can confirm a contribution' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_existing FROM public.fund_contributions WHERE recorded_by = v_actor AND request_id = p_request_id;
  IF FOUND THEN
    IF v_existing.commitment_id <> p_commitment_id OR v_existing.voided_at IS NOT NULL
       OR v_existing.amount_minor IS DISTINCT FROM p_amount_minor THEN
      RAISE EXCEPTION 'This request was already used for a different change' USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object('id', v_existing.id, 'duplicate', true);
  END IF;
  -- Someone else confirms money towards an admin's own pledge whenever the
  -- commune has another admin. A commune with one admin still works.
  IF v_row.user_id = v_actor AND EXISTS (SELECT 1 FROM public.commune_members m
      WHERE m.commune_id = v_commune AND m.active AND m.role = 'admin' AND m.user_id <> v_actor) THEN
    RAISE EXCEPTION 'Ask another admin to confirm contributions to your own pledge' USING ERRCODE = '42501';
  END IF;
  SELECT coalesce(sum(amount_minor),0) INTO v_paid FROM public.fund_contributions WHERE commitment_id=p_commitment_id AND voided_at IS NULL;
  IF v_row.id IS NULL OR v_row.cancelled_at IS NOT NULL OR v_archived IS NOT NULL OR p_amount_minor IS NULL OR p_amount_minor <= 0 OR v_paid+p_amount_minor > v_row.amount_minor THEN
    RAISE EXCEPTION 'Contribution exceeds the active outstanding pledge' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.fund_contributions (commitment_id, amount_minor, recorded_by, request_id)
    VALUES (p_commitment_id, p_amount_minor, v_actor, p_request_id) RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'duplicate', false);
END;
$$;


--
-- Name: record_operation_occurrence(uuid, text, date, date, uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_operation_occurrence(p_operation_id uuid, p_action text, p_expected_date date, p_today date, p_request_id uuid, p_reason text DEFAULT NULL::text, p_done_by text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_commune_id uuid;
  v_op public.commune_operations%ROWTYPE;
  v_replay public.operation_occurrences%ROWTYPE;
  v_actor_name text;
  v_date date; v_assignee text; v_assignee_id text; v_turn_owner_id text; v_status text; v_last_done jsonb;
  v_id uuid; v_description text; v_reason text;
  v_holder_name text; v_held_by_name text; v_done_by_id text;
BEGIN
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'A request id is required to update a task' USING ERRCODE = '22023';
  END IF;
  -- The commune first, then the task, as in update_operation: the order a
  -- member leaving takes them in. The other order lets the two wait on each
  -- other until one fails as a deadlock.
  SELECT commune_id INTO v_commune_id FROM public.commune_operations WHERE id = p_operation_id;
  PERFORM 1 FROM public.communes WHERE id = v_commune_id FOR UPDATE;
  -- The row lock serialises two people acting on the same task.
  SELECT * INTO v_op FROM public.commune_operations WHERE id = p_operation_id FOR UPDATE;
  IF v_op.id IS NULL OR NOT public.is_commune_member(v_op.commune_id) THEN
    RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_replay FROM public.operation_occurrences WHERE actor_id = v_actor AND request_id = p_request_id;
  IF FOUND THEN
    IF v_replay.operation_id <> p_operation_id OR v_replay.action IS DISTINCT FROM p_action THEN
      RAISE EXCEPTION 'This request was already used for a different change' USING ERRCODE = '22023';
    END IF;
    RETURN commune_private.occurrence_result(v_replay.id, true, p_operation_id);
  END IF;
  IF v_op.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'This task has been removed' USING ERRCODE = 'P0001';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('completed', 'skipped', 'reopened') THEN
    RAISE EXCEPTION 'Unknown task action' USING ERRCODE = '22023';
  END IF;
  v_reason := commune_private.occurrence_reason(p_reason);
  IF v_reason IS NOT NULL AND p_action <> 'skipped' THEN
    RAISE EXCEPTION 'Only a skip or a handover takes a reason' USING ERRCODE = '22023';
  END IF;
  IF p_done_by IS NOT NULL AND (p_done_by NOT IN ('me', 'assignee') OR p_action <> 'completed') THEN
    RAISE EXCEPTION 'Only marking a task done says who did it: you, or the person who has it' USING ERRCODE = '22023';
  END IF;
  -- A commune has no time zone, so the member's own date decides "today".
  -- It may differ from the server's UTC date by at most one day.
  IF p_today IS NULL OR p_today NOT BETWEEN current_date - 1 AND current_date + 1 THEN
    RAISE EXCEPTION 'Check the date on this device and try again' USING ERRCODE = '22023';
  END IF;
  IF v_op.kind <> 'task' THEN
    RAISE EXCEPTION 'Only tasks can be completed, skipped or reopened' USING ERRCODE = '22023';
  END IF;
  IF p_expected_date IS DISTINCT FROM v_op.date THEN
    RAISE EXCEPTION 'This task has already moved on. Refresh to see who has it now.' USING ERRCODE = 'P0001';
  END IF;
  SELECT coalesce(u.name, 'Member') INTO v_actor_name FROM commune_private.accounts(ARRAY[v_actor]) u;
  v_actor_name := left(coalesce(v_actor_name, 'Member'), 80);
  v_date := v_op.date; v_assignee := v_op.assignee; v_assignee_id := v_op.assignee_id;
  v_turn_owner_id := v_op.turn_owner_id; v_status := v_op.status; v_last_done := v_op.last_done;

  IF p_action = 'completed' THEN
    IF v_op.status <> 'open' THEN
      RAISE EXCEPTION 'This task is already done' USING ERRCODE = 'P0001';
    END IF;
    -- Who did it. Someone else's task needs an answer, so nothing is marked
    -- done for a person without both names on it.
    IF v_op.assignee_id IS NOT NULL THEN
      v_holder_name := commune_private.member_name(v_op.assignee_id);
    END IF;
    IF v_op.assignee_id IS NOT NULL AND v_op.assignee_id <> v_actor THEN
      IF p_done_by IS NULL THEN
        RAISE EXCEPTION 'This is %''s turn. Say whether you did it or they did.', split_part(v_holder_name, ' ', 1) USING ERRCODE = '22023';
      END IF;
      v_done_by_id := CASE p_done_by WHEN 'me' THEN v_actor ELSE v_op.assignee_id END;
    ELSIF p_done_by = 'assignee' AND v_op.assignee_id IS NULL THEN
      RAISE EXCEPTION 'Nobody has this task. Mark it done as yourself.' USING ERRCODE = '22023';
    ELSE
      v_held_by_name := left(nullif(btrim(coalesce(v_op.assignee, '')), ''), 80);
      -- A task held by a name with no account cannot say who that was.
      v_done_by_id := CASE WHEN v_op.assignee_id IS NULL AND v_held_by_name IS NOT NULL THEN NULL ELSE v_actor END;
    END IF;
    v_last_done := CASE
      WHEN v_done_by_id IS NULL THEN jsonb_strip_nulls(jsonb_build_object('by', v_held_by_name, 'date', p_today,
        'markedBy', CASE WHEN v_held_by_name <> v_actor_name THEN v_actor_name END))
      WHEN v_done_by_id <> v_actor THEN jsonb_build_object('by', v_holder_name, 'date', p_today, 'markedBy', v_actor_name)
      WHEN v_op.assignee_id IS NOT NULL AND v_op.assignee_id <> v_actor THEN
        jsonb_build_object('by', v_actor_name, 'date', p_today, 'covering', v_holder_name)
      ELSE jsonb_build_object('by', v_actor_name, 'date', p_today) END;
    IF v_op.repeat = 'none' THEN
      v_status := 'done';
    ELSE
      -- Next occurrence strictly after today.
      LOOP
        IF v_op.repeat = 'weekly' THEN
          v_date := v_date + 7;
        ELSE
          -- Step month by month from the anchor day, clamped to each month's
          -- length, so 31 January goes to 28 February and back to 31 March.
          v_date := (date_trunc('month', v_date) + interval '1 month')::date
            + (least(coalesce(v_op.anchor_day, extract(day FROM v_op.date)::int),
                extract(day FROM (date_trunc('month', v_date) + interval '2 month - 1 day'))::int) - 1);
        END IF;
        EXIT WHEN v_date > p_today;
      END LOOP;
      IF v_op.rotation_ids IS NOT NULL THEN
        -- The turn moves on from whoever's turn it was, not from the person
        -- covering it. Members who have left are passed over.
        v_assignee_id := coalesce(
          commune_private.next_in_rotation(v_op.commune_id, v_op.rotation_ids, coalesce(v_op.turn_owner_id, v_op.assignee_id)),
          v_op.turn_owner_id, v_op.assignee_id);
        v_assignee := CASE WHEN v_assignee_id IS NULL THEN v_op.assignee ELSE commune_private.member_name(v_assignee_id) END;
      ELSIF v_op.turn_owner_id IS NOT NULL THEN
        v_assignee_id := v_op.turn_owner_id;
        v_assignee := commune_private.member_name(v_assignee_id);
      END IF;
    END IF;
    -- A cover lasts for one occurrence.
    v_turn_owner_id := NULL;
    v_description := CASE WHEN v_last_done ? 'markedBy' THEN 'Marked done for ' || (v_last_done->>'by')
        WHEN v_last_done ? 'covering' THEN 'Completed, covering ' || (v_last_done->>'covering')
        ELSE 'Completed' END
      || CASE WHEN v_op.repeat = 'none' THEN ''
        WHEN v_assignee_id IS DISTINCT FROM v_op.assignee_id AND v_assignee IS NOT NULL THEN '. Next: ' || v_assignee
        ELSE '. Next due ' || to_char(v_date, 'FMDD Mon') END;
  ELSIF p_action = 'skipped' THEN
    IF v_op.status <> 'open' OR v_op.repeat = 'none' THEN
      RAISE EXCEPTION 'Only an open repeating task can be skipped' USING ERRCODE = 'P0001';
    END IF;
    v_date := greatest(v_op.date, p_today) + 7;
    v_description := 'Skipped to ' || to_char(v_date, 'FMDD Mon') || coalesce(': ' || v_reason, '');
  ELSE
    IF v_op.status <> 'done' THEN
      RAISE EXCEPTION 'This task is already open' USING ERRCODE = 'P0001';
    END IF;
    v_status := 'open';
    v_description := 'Reopened';
  END IF;

  PERFORM set_config('commune.occurrence_event', 'on', true);
  UPDATE public.commune_operations SET date = v_date, assignee = v_assignee, assignee_id = v_assignee_id,
    turn_owner_id = v_turn_owner_id, status = v_status, last_done = v_last_done, updated_at = now()
    WHERE id = p_operation_id;
  PERFORM set_config('commune.occurrence_event', 'off', true);
  -- clock_timestamp(), taken while the row lock is held, orders occurrences
  -- by when they were recorded rather than when their transaction began.
  INSERT INTO public.operation_occurrences (operation_id, commune_id, action, due_on, assignee, actor_id, acted_on, acted_at, request_id,
      prev_date, prev_assignee, prev_status, prev_last_done, next_date, next_assignee, next_status, next_last_done,
      assignee_id, prev_assignee_id, next_assignee_id, reason, prev_turn_owner_id, next_turn_owner_id, done_by_id)
    VALUES (p_operation_id, v_op.commune_id, p_action, v_op.date, v_op.assignee, v_actor, p_today, clock_timestamp(), p_request_id,
      v_op.date, v_op.assignee, v_op.status, v_op.last_done, v_date, v_assignee, v_status, v_last_done,
      v_op.assignee_id, v_op.assignee_id, v_assignee_id, v_reason, v_op.turn_owner_id, v_turn_owner_id, v_done_by_id)
    RETURNING id INTO v_id;
  INSERT INTO public.commune_events (commune_id, actor_id, kind, entity_id, title, description)
    VALUES (v_op.commune_id, v_actor, 'operations', p_operation_id, v_op.title, left(v_description, 240));
  RETURN commune_private.occurrence_result(v_id, false, p_operation_id);
END;
$$;


--
-- Name: record_recurring_bill(uuid, date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_recurring_bill(p_id uuid, p_expected_due_on date) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_result jsonb;
BEGIN
  -- This command never had a retry contract: a second call for the same
  -- period (even one that waited on the lock) is refused, as before.
  v_result := public.record_recurring_period(p_id, p_expected_due_on, NULL);
  IF (v_result->>'duplicate')::boolean THEN
    RAISE EXCEPTION 'This bill is not due, is paused, or has already been recorded. Refresh the schedule.' USING ERRCODE = 'P0001';
  END IF;
  RETURN (v_result->>'expenseId')::uuid;
END;
$$;


--
-- Name: record_recurring_period(uuid, date, bigint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_recurring_period(p_id uuid, p_expected_due_on date, p_amount_minor bigint DEFAULT NULL::bigint) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_bill public.recurring_bills%ROWTYPE;
  v_done public.recurring_bill_occurrences%ROWTYPE;
  v_amount bigint; v_shares jsonb; v_id uuid; v_currency text;
BEGIN
  PERFORM 1 FROM public.communes co JOIN public.recurring_bills b ON b.commune_id = co.id WHERE b.id = p_id FOR UPDATE OF co;
  SELECT * INTO v_bill FROM public.recurring_bills WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR NOT public.is_commune_member(v_bill.commune_id) OR
     (v_bill.paid_by_user_id <> v_actor AND NOT public.is_commune_admin(v_bill.commune_id)) THEN
    RAISE EXCEPTION 'Only the payer or an admin can record this bill' USING ERRCODE = '42501';
  END IF;
  v_amount := coalesce(p_amount_minor, v_bill.amount_minor);
  -- The same period sent again: report what was recorded, never twice.
  SELECT * INTO v_done FROM public.recurring_bill_occurrences WHERE bill_id = p_id AND due_on = p_expected_due_on;
  IF FOUND THEN
    IF v_done.status = 'recorded' AND v_done.amount_minor IS NOT DISTINCT FROM v_amount THEN
      RETURN commune_private.recurring_period_result(p_id, p_expected_due_on, true);
    END IF;
    RAISE EXCEPTION 'This period was already %. Refresh the schedule.',
      CASE v_done.status WHEN 'skipped' THEN 'skipped' ELSE 'recorded with a different amount' END USING ERRCODE = 'P0001';
  END IF;
  IF v_bill.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'This bill is archived. Restore and resume it before recording a period.' USING ERRCODE = 'P0001';
  END IF;
  IF v_bill.next_due_on IS DISTINCT FROM p_expected_due_on OR v_bill.paused OR v_bill.next_due_on > current_date + 1 THEN
    RAISE EXCEPTION 'This bill is not due, is paused, or has already been recorded. Refresh the schedule.' USING ERRCODE = 'P0001';
  END IF;
  IF v_amount NOT BETWEEN 1 AND 1000000000000 THEN
    RAISE EXCEPTION 'Enter the amount paid, greater than zero' USING ERRCODE = '22023';
  END IF;
  v_shares := CASE WHEN v_amount = v_bill.amount_minor THEN v_bill.shares
    ELSE commune_private.scale_recurring_shares(v_bill.shares, v_amount) END;
  v_id := public.create_expense_for(v_bill.commune_id, v_bill.title, v_amount, v_shares, v_bill.next_due_on, v_bill.paid_by_user_id, 'Bills');
  INSERT INTO public.recurring_bill_occurrences (bill_id, due_on, expense_id, status, amount_minor, actor_id, acted_at)
    VALUES (p_id, v_bill.next_due_on, v_id, 'recorded', v_amount, v_actor, clock_timestamp());
  PERFORM set_config('commune.occurrence_event', 'on', true);
  UPDATE public.recurring_bills SET next_due_on = commune_private.recurring_next_due(frequency, next_due_on, anchor_day), updated_at = now()
    WHERE id = p_id;
  PERFORM set_config('commune.occurrence_event', 'off', true);
  SELECT currency INTO v_currency FROM public.communes WHERE id = v_bill.commune_id;
  INSERT INTO public.commune_events (commune_id, actor_id, kind, entity_id, title, description)
    VALUES (v_bill.commune_id, v_actor, 'recurring', p_id, v_bill.title,
      'Recorded for ' || to_char(v_bill.next_due_on, 'FMDD Mon') || ' · ' || commune_private.format_money(v_amount, v_currency)
      || CASE WHEN v_amount <> v_bill.amount_minor THEN ' (usually ' || commune_private.format_money(v_bill.amount_minor, v_currency) || ')' ELSE '' END);
  RETURN commune_private.recurring_period_result(p_id, p_expected_due_on, false);
END;
$$;


--
-- Name: record_share_receipt(uuid, bigint, date, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_share_receipt(p_share_id uuid, p_amount_minor bigint, p_received_on date, p_reference text, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_share public.expense_shares%ROWTYPE;
  v_expense public.expenses%ROWTYPE;
  v_existing public.expense_share_receipts%ROWTYPE;
  v_reference text := nullif(btrim(coalesce(p_reference, '')), '');
  v_currency text; v_id uuid; v_settled bigint;
BEGIN
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'A request id is required to record a repayment' USING ERRCODE = '22023';
  END IF;
  -- Commune, then share: the order every money write uses. Membership
  -- changes take the same commune lock, so a leaving member cannot race this.
  PERFORM 1 FROM public.communes co JOIN public.expenses e ON e.commune_id = co.id
    JOIN public.expense_shares s ON s.expense_id = e.id WHERE s.id = p_share_id FOR UPDATE OF co;
  SELECT * INTO v_share FROM public.expense_shares WHERE id = p_share_id FOR UPDATE;
  IF FOUND THEN SELECT * INTO v_expense FROM public.expenses WHERE id = v_share.expense_id; END IF;
  IF v_expense.id IS NULL OR NOT public.is_commune_member(v_expense.commune_id)
     OR v_actor IS DISTINCT FROM v_expense.paid_by_user_id THEN
    RAISE EXCEPTION 'Only the bill payer can record a repayment for this share' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_existing FROM public.expense_share_receipts
    WHERE recorded_by = v_actor AND request_id = p_request_id;
  IF FOUND THEN
    IF v_existing.share_id <> p_share_id OR v_existing.amount_minor IS DISTINCT FROM p_amount_minor
       OR v_existing.received_on IS DISTINCT FROM p_received_on OR v_existing.reference IS DISTINCT FROM v_reference THEN
      RAISE EXCEPTION 'This request was already used for a different repayment' USING ERRCODE = '22023';
    END IF;
    IF v_existing.reversed_at IS NOT NULL THEN
      RAISE EXCEPTION 'That repayment was recorded and later reversed. Record it again as a new entry.' USING ERRCODE = 'P0001';
    END IF;
    RETURN jsonb_build_object('id', v_existing.id, 'duplicate', true,
      'settledMinor', v_share.settled_minor, 'outstandingMinor', v_share.amount_minor - v_share.settled_minor);
  END IF;
  SELECT currency INTO v_currency FROM public.communes WHERE id = v_expense.commune_id;
  IF v_share.user_id = v_expense.paid_by_user_id THEN
    RAISE EXCEPTION 'The payer''s own share is not a repayment' USING ERRCODE = '22023';
  END IF;
  IF commune_private.expense_is_voided(v_expense.id) THEN
    RAISE EXCEPTION 'This expense was voided. Repayments cannot be recorded against it.' USING ERRCODE = 'P0001';
  END IF;
  IF p_amount_minor IS NULL OR p_amount_minor <= 0 THEN
    RAISE EXCEPTION 'Enter the amount received, greater than zero' USING ERRCODE = '22023';
  END IF;
  IF p_amount_minor > v_share.amount_minor - v_share.settled_minor THEN
    RAISE EXCEPTION 'Only % is still outstanding on this share',
      commune_private.format_money(v_share.amount_minor - v_share.settled_minor, v_currency) USING ERRCODE = 'P0001';
  END IF;
  -- One day of tolerance covers a member whose local date is ahead of UTC.
  IF p_received_on IS NULL OR p_received_on > current_date + 1 OR p_received_on < DATE '2000-01-01' THEN
    RAISE EXCEPTION 'Enter the date the money was received, not a future date' USING ERRCODE = '22023';
  END IF;
  IF length(coalesce(v_reference, '')) > 80 THEN
    RAISE EXCEPTION 'Keep the reference to 80 characters' USING ERRCODE = '22023';
  END IF;
  -- Everyone in the commune can read a reference. Refuse what looks like a
  -- card or account number rather than storing it.
  IF regexp_replace(coalesce(v_reference, ''), '\s', '', 'g') ~ '[0-9]{8,}' THEN
    RAISE EXCEPTION 'Leave out card or account numbers. A short note such as "bank transfer" is enough.' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.expense_share_receipts (share_id, amount_minor, received_on, reference, recorded_by, request_id)
    VALUES (p_share_id, p_amount_minor, p_received_on, v_reference, v_actor, p_request_id) RETURNING id INTO v_id;
  v_settled := commune_private.project_share_settlement(p_share_id);
  RETURN jsonb_build_object('id', v_id, 'duplicate', false,
    'settledMinor', v_settled, 'outstandingMinor', v_share.amount_minor - v_settled);
END;
$$;


--
-- Name: reminder_usage(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reminder_usage() RETURNS TABLE(total_used integer, total_limit integer, recipient_limit integer, recipient_usage jsonb, next_slot_at timestamp with time zone, recipient_last_sent jsonb)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_sender text := commune_private.data_api_user_id();
BEGIN
  IF v_sender IS NULL OR v_sender = '' THEN
    RAISE EXCEPTION 'Sign in to see reminder usage' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH recent AS (
    SELECT r.recipient_user_id, r.created_at
    FROM public.reminders r
    WHERE r.sender_user_id = v_sender
      AND r.created_at > now() - interval '30 days'
  ), by_recipient AS (
    SELECT recent.recipient_user_id, count(*)::integer AS used, max(recent.created_at) AS last_sent
    FROM recent GROUP BY recent.recipient_user_id
  ), ranked AS (
    SELECT recent.created_at,
      row_number() OVER (ORDER BY recent.created_at) AS position,
      count(*) OVER () AS total
    FROM recent
  )
  SELECT
    (SELECT count(*)::integer FROM recent),
    60,
    8,
    (SELECT coalesce(jsonb_object_agg(recipient_user_id, used), '{}'::jsonb)
       FROM by_recipient),
    (SELECT created_at + interval '30 days'
       FROM ranked WHERE position = total - 59),
    (SELECT coalesce(jsonb_object_agg(recipient_user_id, last_sent), '{}'::jsonb)
       FROM by_recipient WHERE last_sent > now() - interval '1 day');
END;
$$;


--
-- Name: remove_note(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.remove_note(p_note_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_note public.commune_notes%ROWTYPE;
BEGIN
  SELECT * INTO v_note FROM public.commune_notes WHERE id = p_note_id FOR UPDATE;
  IF v_note.id IS NULL OR NOT public.is_commune_member(v_note.commune_id) THEN
    RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501';
  END IF;
  IF v_note.created_by <> v_actor AND NOT public.is_commune_admin(v_note.commune_id) THEN
    RAISE EXCEPTION 'Only the person who added this note or an admin can remove it' USING ERRCODE = '42501';
  END IF;
  IF v_note.deleted_at IS NOT NULL THEN
    RETURN jsonb_build_object('id', v_note.id, 'version', v_note.version, 'duplicate', true);
  END IF;
  UPDATE public.commune_notes SET deleted_at = now(), deleted_by = v_actor WHERE id = p_note_id;
  INSERT INTO public.commune_events (commune_id, actor_id, kind, entity_id, title, description)
    VALUES (v_note.commune_id, v_actor, 'notes', v_note.id, v_note.title, 'Removed');
  RETURN jsonb_build_object('id', v_note.id, 'version', v_note.version, 'duplicate', false);
END;
$$;


--
-- Name: remove_operation(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.remove_operation(p_operation_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_commune_id uuid;
  v_op public.commune_operations%ROWTYPE;
  v_version integer;
BEGIN
  -- The commune first, then the task, as in update_operation.
  SELECT commune_id INTO v_commune_id FROM public.commune_operations WHERE id = p_operation_id;
  PERFORM 1 FROM public.communes WHERE id = v_commune_id FOR UPDATE;
  SELECT * INTO v_op FROM public.commune_operations WHERE id = p_operation_id FOR UPDATE;
  IF v_op.id IS NULL OR NOT public.is_commune_member(v_op.commune_id) THEN
    RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501';
  END IF;
  IF v_op.created_by <> v_actor AND NOT public.is_commune_admin(v_op.commune_id) THEN
    RAISE EXCEPTION 'Only the person who added this or an admin can remove it' USING ERRCODE = '42501';
  END IF;
  IF v_op.deleted_at IS NOT NULL THEN
    RETURN jsonb_build_object('id', v_op.id, 'version', v_op.version, 'duplicate', true);
  END IF;
  -- A command write, as completion is: the people and date stay as they are.
  PERFORM set_config('commune.occurrence_event', 'on', true);
  UPDATE public.commune_operations SET deleted_at = now(), deleted_by = v_actor WHERE id = p_operation_id
    RETURNING version INTO v_version;
  PERFORM set_config('commune.occurrence_event', 'off', true);
  INSERT INTO public.commune_events (commune_id, actor_id, kind, entity_id, title, description)
    VALUES (v_op.commune_id, v_actor, 'operations', v_op.id, v_op.title, 'Removed');
  RETURN jsonb_build_object('id', v_op.id, 'version', v_version, 'duplicate', false);
END;
$$;


--
-- Name: remove_operator_home(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.remove_operator_home(p_home_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_operator commune_private.operators := commune_private.operator_for(ARRAY['homes']); v_home commune_private.operator_homes := commune_private.operator_home(v_operator.id, p_home_id);
BEGIN
  IF EXISTS (SELECT 1 FROM commune_private.home_tenancies t WHERE t.home_id = p_home_id
      AND ((t.status = 'invited' AND t.expires_at > now()) OR commune_private.tenancy_live(t.status, t.ends_on, t.commune_id))) THEN
    RAISE EXCEPTION 'Stop paying for % or cancel its invitation first', v_home.reference USING ERRCODE = 'P0001';
  END IF;
  UPDATE commune_private.home_tenancies SET status = 'expired' WHERE home_id = p_home_id AND status = 'invited';
  UPDATE commune_private.operator_homes SET removed_at = now(), moving_on = NULL WHERE id = p_home_id;
  PERFORM commune_private.operator_note(v_operator.id, commune_private.data_api_user_id(), 'home_removed', p_home_id);
END;
$$;


--
-- Name: remove_pay_link(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.remove_pay_link(p_provider text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Sign in to change how people pay you' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.member_pay_links WHERE user_id = v_actor AND provider = lower(btrim(coalesce(p_provider, '')));
  RETURN commune_private.pay_links_for(v_actor);
END;
$$;


--
-- Name: report_client_event(text, text, text, text, text, text, integer, integer, numeric); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.report_client_event(p_kind text, p_release text, p_route text, p_browser text, p_message text DEFAULT NULL::text, p_stack text DEFAULT NULL::text, p_lcp_ms integer DEFAULT NULL::integer, p_inp_ms integer DEFAULT NULL::integer, p_cls numeric DEFAULT NULL::numeric) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE v_user text := commune_private.data_api_user_id(); v_message text; v_stack text;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('error', 'speed') THEN
    RAISE EXCEPTION 'Report kind must be error or speed' USING ERRCODE = '22023';
  END IF;
  IF p_release IS NULL OR p_release !~ '^[A-Za-z0-9._-]{1,40}$' THEN
    RAISE EXCEPTION 'Invalid release' USING ERRCODE = '22023';
  END IF;
  IF p_route IS NULL OR length(p_route) > 80 OR p_route !~ '^/(([a-z-]+|:[a-z]+)(/([a-z-]+|:[a-z]+))*)?$' THEN
    RAISE EXCEPTION 'A route is a page pattern such as /expenses/:id' USING ERRCODE = '22023';
  END IF;
  IF p_browser IS NULL OR p_browser NOT IN ('chrome', 'edge', 'firefox', 'safari', 'samsung', 'other') THEN
    RAISE EXCEPTION 'Invalid browser' USING ERRCODE = '22023';
  END IF;
  v_message := commune_private.report_text(p_message, 300);
  v_stack := commune_private.report_text(p_stack, 2000);
  IF p_kind = 'error' AND (v_message IS NULL OR num_nonnulls(p_lcp_ms, p_inp_ms, p_cls) > 0) THEN
    RAISE EXCEPTION 'An error report has a message and no speed figures' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'speed' AND (num_nonnulls(p_message, p_stack) > 0 OR num_nonnulls(p_lcp_ms, p_inp_ms, p_cls) = 0) THEN
    RAISE EXCEPTION 'A speed report has speed figures and no message' USING ERRCODE = '22023';
  END IF;
  IF p_lcp_ms NOT BETWEEN 0 AND 600000 OR p_inp_ms NOT BETWEEN 0 AND 600000 OR p_cls NOT BETWEEN 0 AND 1000 THEN
    RAISE EXCEPTION 'Speed figures out of range' USING ERRCODE = '22023';
  END IF;
  -- One account's reports are counted one at a time, so reports sent at
  -- once cannot all slip under the limit.
  PERFORM pg_advisory_xact_lock(hashtextextended('client-report:' || v_user, 0));
  IF (SELECT count(*) FROM commune_private.client_reports WHERE user_id = v_user AND created_at > now() - interval '1 hour') >= 20
    OR (SELECT count(*) FROM commune_private.client_reports WHERE user_id = v_user AND created_at > now() - interval '1 day') >= 100 THEN
    RETURN false;
  END IF;
  INSERT INTO commune_private.client_reports (user_id, kind, release, route, browser, message, stack, lcp_ms, inp_ms, cls)
    VALUES (v_user, p_kind, p_release, p_route, p_browser, v_message, v_stack, p_lcp_ms, p_inp_ms, round(p_cls, 4));
  RETURN true;
END;
$_$;


--
-- Name: report_share_payment(uuid, bigint, date, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.report_share_payment(p_share_id uuid, p_amount_minor bigint, p_sent_on date, p_reference text, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_share public.expense_shares%ROWTYPE;
  v_expense public.expenses%ROWTYPE;
  v_existing public.expense_share_payment_reports%ROWTYPE;
  v_reference text := nullif(btrim(coalesce(p_reference, '')), '');
  v_currency text; v_id uuid; v_receipt uuid; v_pending public.expense_share_payment_reports%ROWTYPE;
BEGIN
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'A request id is required to report a payment' USING ERRCODE = '22023';
  END IF;
  -- Commune, then share: the order every money write uses.
  PERFORM 1 FROM public.communes co JOIN public.expenses e ON e.commune_id = co.id
    JOIN public.expense_shares s ON s.expense_id = e.id WHERE s.id = p_share_id FOR UPDATE OF co;
  SELECT * INTO v_share FROM public.expense_shares WHERE id = p_share_id FOR UPDATE;
  IF FOUND THEN SELECT * INTO v_expense FROM public.expenses WHERE id = v_share.expense_id; END IF;
  IF v_expense.id IS NULL OR NOT public.is_commune_member(v_expense.commune_id)
     OR v_actor IS DISTINCT FROM v_share.user_id THEN
    RAISE EXCEPTION 'Only the member who owes this share can report paying it' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_existing FROM public.expense_share_payment_reports
    WHERE reported_by = v_actor AND request_id = p_request_id;
  IF FOUND THEN
    IF v_existing.share_id <> p_share_id OR v_existing.amount_minor IS DISTINCT FROM p_amount_minor
       OR v_existing.sent_on IS DISTINCT FROM p_sent_on OR v_existing.reference IS DISTINCT FROM v_reference THEN
      RAISE EXCEPTION 'This request was already used for a different report' USING ERRCODE = '22023';
    END IF;
    RETURN commune_private.payment_report_result(v_existing.id, true);
  END IF;
  IF v_share.user_id = v_expense.paid_by_user_id THEN
    RAISE EXCEPTION 'The payer''s own share is not a repayment' USING ERRCODE = '22023';
  END IF;
  IF commune_private.expense_is_voided(v_expense.id) THEN
    RAISE EXCEPTION 'This expense was voided. There is nothing to pay.' USING ERRCODE = 'P0001';
  END IF;
  SELECT currency INTO v_currency FROM public.communes WHERE id = v_expense.commune_id;
  IF v_share.amount_minor - v_share.settled_minor <= 0 THEN
    RAISE EXCEPTION 'This share is already settled' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO v_pending FROM public.expense_share_payment_reports WHERE share_id = p_share_id AND status = 'pending';
  IF FOUND THEN
    RAISE EXCEPTION 'You already reported % for this share. Withdraw it first to report a different payment.',
      commune_private.format_money(v_pending.amount_minor, v_currency) USING ERRCODE = 'P0001';
  END IF;
  IF p_amount_minor IS NULL OR p_amount_minor <= 0 THEN
    RAISE EXCEPTION 'Enter the amount you sent, greater than zero' USING ERRCODE = '22023';
  END IF;
  IF p_amount_minor > v_share.amount_minor - v_share.settled_minor THEN
    RAISE EXCEPTION 'Only % is still outstanding on this share',
      commune_private.format_money(v_share.amount_minor - v_share.settled_minor, v_currency) USING ERRCODE = 'P0001';
  END IF;
  IF p_sent_on IS NULL OR p_sent_on > current_date + 1 OR p_sent_on < DATE '2000-01-01' THEN
    RAISE EXCEPTION 'Enter the date you sent the money, not a future date' USING ERRCODE = '22023';
  END IF;
  IF length(coalesce(v_reference, '')) > 80 THEN
    RAISE EXCEPTION 'Keep the reference to 80 characters' USING ERRCODE = '22023';
  END IF;
  IF regexp_replace(coalesce(v_reference, ''), '\s', '', 'g') ~ '[0-9]{8,}' THEN
    RAISE EXCEPTION 'Leave out card or account numbers. A short note such as "bank transfer" is enough.' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) FROM public.expense_share_payment_reports WHERE share_id = p_share_id
      AND reported_by = v_actor AND reported_at > now() - interval '1 day') >= 10 THEN
    RAISE EXCEPTION 'You have reported this share 10 times today. Try again tomorrow, or ask the bill payer to record it.'
      USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.expense_share_payment_reports (share_id, reported_by, amount_minor, sent_on, reference, request_id)
    VALUES (p_share_id, v_actor, p_amount_minor, p_sent_on, v_reference, p_request_id) RETURNING id INTO v_id;
  IF EXISTS (SELECT 1 FROM public.commune_members WHERE commune_id = v_expense.commune_id
      AND user_id = v_expense.paid_by_user_id AND active) THEN
    PERFORM commune_private.notify_ledger(v_expense.commune_id, v_expense.paid_by_user_id, 'payment_reported',
      v_expense.id, v_actor, p_amount_minor, v_reference);
  ELSE
    -- The payer has left, so there is no one to ask. It is recorded on the
    -- word of whoever sent it, under their own name, and never waits forever.
    INSERT INTO public.expense_share_receipts (share_id, amount_minor, received_on, reference, recorded_by, request_id)
      VALUES (p_share_id, p_amount_minor, p_sent_on, v_reference, v_actor, p_request_id) RETURNING id INTO v_receipt;
    PERFORM commune_private.project_share_settlement(p_share_id);
    UPDATE public.expense_share_payment_reports SET status = 'confirmed', resolved_at = now(), resolved_by = v_actor,
        receipt_id = v_receipt, resolution_note = NULL
      WHERE id = v_id;
  END IF;
  RETURN commune_private.payment_report_result(v_id, false);
END;
$$;


--
-- Name: request_to_join(text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.request_to_join(p_token text, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_code public.commune_join_codes%ROWTYPE;
  v_mode text;
  v_existing public.commune_join_requests%ROWTYPE;
  v_id uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Sign in to ask to join' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'A request id is required' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_existing FROM public.commune_join_requests WHERE user_id = v_actor AND request_id = p_request_id;
  IF FOUND THEN
    RETURN jsonb_build_object('status', CASE v_existing.status WHEN 'approved' THEN 'joined' ELSE v_existing.status END,
      'requestId', v_existing.id,
      'communeId', CASE WHEN v_existing.status = 'approved' THEN v_existing.commune_id END);
  END IF;
  -- Lock the commune before reading the code, as invitations do.
  PERFORM 1 FROM public.communes c JOIN public.commune_join_codes j ON j.commune_id = c.id
    WHERE p_token ~ '^[0-9a-f]{32}$' AND j.token = p_token FOR UPDATE OF c;
  v_code := commune_private.live_join_code(p_token);
  IF v_code.id IS NULL THEN
    RAISE EXCEPTION 'This code no longer works. Ask for a new one.' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.commune_members WHERE commune_id = v_code.commune_id AND user_id = v_actor AND active) THEN
    RETURN jsonb_build_object('status', 'already_member', 'communeId', v_code.commune_id);
  END IF;
  SELECT * INTO v_existing FROM public.commune_join_requests
    WHERE commune_id = v_code.commune_id AND user_id = v_actor AND status = 'pending';
  IF FOUND THEN
    RETURN jsonb_build_object('status', 'pending', 'requestId', v_existing.id);
  END IF;
  IF (SELECT count(*) FROM public.commune_join_requests WHERE user_id = v_actor AND status = 'pending') >= 10 THEN
    RAISE EXCEPTION 'You are already waiting on 10 communes. Wait for an answer first.' USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT count(*) FROM public.commune_join_requests WHERE commune_id = v_code.commune_id AND status = 'pending') >= 50 THEN
    RAISE EXCEPTION 'This commune has too many people waiting. Ask an admin.' USING ERRCODE = 'P0001';
  END IF;
  SELECT join_mode INTO v_mode FROM public.communes WHERE id = v_code.commune_id;
  IF v_mode = 'instant' THEN
    PERFORM commune_private.add_member_by_code(v_code.commune_id, v_actor);
    INSERT INTO public.commune_join_requests (commune_id, code_id, user_id, status, decided_at, decided_by, request_id)
      VALUES (v_code.commune_id, v_code.id, v_actor, 'approved', now(), v_code.created_by, p_request_id)
      RETURNING id INTO v_id;
    RETURN jsonb_build_object('status', 'joined', 'requestId', v_id, 'communeId', v_code.commune_id);
  END IF;
  INSERT INTO public.commune_join_requests (commune_id, code_id, user_id, request_id)
    VALUES (v_code.commune_id, v_code.id, v_actor, p_request_id) RETURNING id INTO v_id;
  RETURN jsonb_build_object('status', 'pending', 'requestId', v_id);
END;
$_$;


--
-- Name: resolve_share_payment_report(uuid, text, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.resolve_share_payment_report(p_report_id uuid, p_decision text, p_note text, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_report public.expense_share_payment_reports%ROWTYPE;
  v_share public.expense_shares%ROWTYPE;
  v_expense public.expenses%ROWTYPE;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_receipt jsonb;
BEGIN
  IF p_decision IS NULL OR p_decision NOT IN ('confirm', 'decline') THEN
    RAISE EXCEPTION 'Choose to confirm or decline the report' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.communes co JOIN public.expenses e ON e.commune_id = co.id
    JOIN public.expense_shares s ON s.expense_id = e.id
    JOIN public.expense_share_payment_reports r ON r.share_id = s.id WHERE r.id = p_report_id FOR UPDATE OF co;
  SELECT s.* INTO v_share FROM public.expense_shares s
    JOIN public.expense_share_payment_reports r ON r.share_id = s.id WHERE r.id = p_report_id FOR UPDATE OF s;
  SELECT * INTO v_report FROM public.expense_share_payment_reports WHERE id = p_report_id FOR UPDATE;
  IF v_share.id IS NOT NULL THEN SELECT * INTO v_expense FROM public.expenses WHERE id = v_share.expense_id; END IF;
  IF v_report.id IS NULL OR v_expense.id IS NULL OR NOT public.is_commune_member(v_expense.commune_id)
     OR v_actor IS DISTINCT FROM v_expense.paid_by_user_id THEN
    RAISE EXCEPTION 'Only the bill payer can answer a payment report' USING ERRCODE = '42501';
  END IF;
  -- The same answer sent again reports the standing result.
  IF (p_decision = 'confirm' AND v_report.status = 'confirmed') OR (p_decision = 'decline' AND v_report.status = 'declined') THEN
    RETURN commune_private.payment_report_result(v_report.id, true);
  END IF;
  IF v_report.status = 'withdrawn' THEN
    RAISE EXCEPTION 'This report was withdrawn by the member who made it' USING ERRCODE = 'P0001';
  END IF;
  IF v_report.status <> 'pending' THEN
    RAISE EXCEPTION 'This report has already been answered' USING ERRCODE = 'P0001';
  END IF;
  IF p_decision = 'confirm' THEN
    IF p_request_id IS NULL THEN
      RAISE EXCEPTION 'A request id is required to record a repayment' USING ERRCODE = '22023';
    END IF;
    -- The receipt is checked like any other: not voided, within what is
    -- outstanding, and so on. Its errors explain themselves.
    v_receipt := public.record_share_receipt(v_share.id, v_report.amount_minor, v_report.sent_on, v_report.reference, p_request_id);
    -- A receipt that settles the share closes pending reports; this one is
    -- the confirmation itself, so it is marked confirmed, not closed.
    UPDATE public.expense_share_payment_reports SET status = 'confirmed', resolved_at = now(), resolved_by = v_actor,
        receipt_id = (v_receipt->>'id')::uuid, resolution_note = NULL
      WHERE id = p_report_id;
    PERFORM commune_private.notify_ledger(v_expense.commune_id, v_report.reported_by, 'payment_confirmed',
      v_expense.id, v_actor, v_report.amount_minor, NULL);
  ELSE
    IF v_note IS NULL OR length(v_note) NOT BETWEEN 3 AND 240 THEN
      RAISE EXCEPTION 'Say why it has not been received (3 to 240 characters)' USING ERRCODE = '22023';
    END IF;
    UPDATE public.expense_share_payment_reports SET status = 'declined', resolved_at = now(), resolved_by = v_actor,
        resolution_note = v_note
      WHERE id = p_report_id;
    PERFORM commune_private.notify_ledger(v_expense.commune_id, v_report.reported_by, 'payment_declined',
      v_expense.id, v_actor, v_report.amount_minor, v_note);
  END IF;
  RETURN commune_private.payment_report_result(v_report.id, false);
END;
$$;


--
-- Name: restore_my_invite(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.restore_my_invite(p_invite_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.data_api_user_id();
BEGIN
  UPDATE commune_private.invite_addressees a SET declined_at = NULL
    FROM public.commune_invites x, public.commune_invites mine
    WHERE mine.id = p_invite_id AND x.id = a.invite_id AND a.user_id = v_actor
      AND x.commune_id = mine.commune_id AND x.invited_by = mine.invited_by
      AND EXISTS (SELECT 1 FROM commune_private.invite_addressees o WHERE o.invite_id = p_invite_id AND o.user_id = v_actor);
END;
$$;


--
-- Name: reverse_share_receipt(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reverse_share_receipt(p_receipt_id uuid, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_receipt public.expense_share_receipts%ROWTYPE;
  v_share public.expense_shares%ROWTYPE;
  v_expense public.expenses%ROWTYPE;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_currency text; v_settled bigint;
BEGIN
  PERFORM 1 FROM public.communes co JOIN public.expenses e ON e.commune_id = co.id
    JOIN public.expense_shares s ON s.expense_id = e.id
    JOIN public.expense_share_receipts r ON r.share_id = s.id WHERE r.id = p_receipt_id FOR UPDATE OF co;
  SELECT s.* INTO v_share FROM public.expense_shares s
    JOIN public.expense_share_receipts r ON r.share_id = s.id WHERE r.id = p_receipt_id FOR UPDATE OF s;
  SELECT * INTO v_receipt FROM public.expense_share_receipts WHERE id = p_receipt_id FOR UPDATE;
  IF v_share.id IS NOT NULL THEN SELECT * INTO v_expense FROM public.expenses WHERE id = v_share.expense_id; END IF;
  IF v_receipt.id IS NULL OR v_expense.id IS NULL OR NOT public.is_commune_member(v_expense.commune_id)
     OR v_actor IS DISTINCT FROM v_expense.paid_by_user_id THEN
    RAISE EXCEPTION 'Only the bill payer can reverse a repayment' USING ERRCODE = '42501';
  END IF;
  -- A repeated reversal is a no-op that reports the standing result.
  IF v_receipt.reversed_at IS NOT NULL THEN
    RETURN jsonb_build_object('id', v_receipt.id, 'duplicate', true,
      'settledMinor', v_share.settled_minor, 'outstandingMinor', v_share.amount_minor - v_share.settled_minor);
  END IF;
  IF length(v_reason) NOT BETWEEN 3 AND 240 THEN
    RAISE EXCEPTION 'Give a reason for the reversal (3 to 240 characters)' USING ERRCODE = '22023';
  END IF;
  IF commune_private.expense_is_voided(v_expense.id) THEN
    RAISE EXCEPTION 'This expense was voided. Its repayments can no longer change.' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.commune_members m
    WHERE m.commune_id = v_expense.commune_id AND m.user_id = v_share.user_id AND m.active) THEN
    RAISE EXCEPTION 'Cannot reopen an obligation for a former member' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.expense_share_receipts SET reversed_at = now(), reversed_by = v_actor, reversal_reason = v_reason
    WHERE id = p_receipt_id;
  v_settled := commune_private.project_share_settlement(v_share.id);
  SELECT currency INTO v_currency FROM public.communes WHERE id = v_expense.commune_id;
  PERFORM commune_private.notify_ledger(v_expense.commune_id, v_share.user_id, 'receipt_reversed',
    v_expense.id, v_actor, v_receipt.amount_minor, v_reason);
  RETURN jsonb_build_object('id', v_receipt.id, 'duplicate', false,
    'settledMinor', v_settled, 'outstandingMinor', v_share.amount_minor - v_settled);
END;
$$;


--
-- Name: revoke_commune_invite(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.revoke_commune_invite(p_invite_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_invite public.commune_invites%ROWTYPE;
BEGIN
  SELECT * INTO v_invite FROM public.commune_invites
    WHERE id = p_invite_id FOR UPDATE;
  IF NOT FOUND OR NOT public.is_commune_admin(v_invite.commune_id) THEN
    RAISE EXCEPTION 'Only a commune admin can revoke this invite'
      USING ERRCODE = '42501';
  END IF;
  IF v_invite.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Accepted invites cannot be revoked'
      USING ERRCODE = '22023';
  END IF;
  UPDATE public.commune_invites SET revoked_at = coalesce(revoked_at, now())
    WHERE id = p_invite_id;
END;
$$;


--
-- Name: revoke_join_code(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.revoke_join_code(p_code_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_commune uuid;
BEGIN
  SELECT commune_id INTO v_commune FROM public.commune_join_codes WHERE id = p_code_id;
  PERFORM 1 FROM public.communes WHERE id = v_commune FOR UPDATE;
  IF v_commune IS NULL OR NOT public.is_commune_admin(v_commune) THEN
    RAISE EXCEPTION 'Only an admin can turn off a join code' USING ERRCODE = '42501';
  END IF;
  UPDATE public.commune_join_codes SET revoked_at = now(), revoked_by = commune_private.data_api_user_id()
    WHERE id = p_code_id AND revoked_at IS NULL;
END;
$$;


--
-- Name: save_home_pack(text, jsonb, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_home_pack(p_building text, p_sections jsonb, p_expected_version integer) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_operator commune_private.operators := commune_private.operator_for(ARRAY['homes']); v_item jsonb; v_clean jsonb := '[]'::jsonb; v_version integer; v_title text; v_body text; v_commune uuid; v_first boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM commune_private.operator_homes WHERE operator_id = v_operator.id AND building = p_building AND removed_at IS NULL) THEN
    RAISE EXCEPTION 'You have no homes there' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_sections) IS DISTINCT FROM 'array' OR jsonb_array_length(p_sections) NOT BETWEEN 1 AND 12 THEN RAISE EXCEPTION 'Write between 1 and 12 parts' USING ERRCODE = '22023'; END IF;
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_sections) LOOP
    v_title := btrim(coalesce(v_item ->> 'title', '')); v_body := btrim(coalesce(v_item ->> 'body', ''));
    IF length(v_title) NOT BETWEEN 1 AND 40 OR length(v_body) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Each part needs a title and something under it' USING ERRCODE = '22023'; END IF;
    v_clean := v_clean || jsonb_build_object('title', v_title, 'body', v_body);
  END LOOP;
  PERFORM pg_advisory_xact_lock(hashtextextended('home-pack:' || v_operator.id || ':' || p_building, 0));
  SELECT version INTO v_version FROM commune_private.home_packs WHERE operator_id = v_operator.id AND building = p_building;
  IF v_version IS DISTINCT FROM nullif(p_expected_version, 0) THEN RAISE EXCEPTION 'Somebody else changed this one. Reload the page.' USING ERRCODE = 'P0001'; END IF;
  v_first := v_version IS NULL;
  INSERT INTO commune_private.home_packs (operator_id, building, sections, changed_by) VALUES (v_operator.id, p_building, v_clean, commune_private.data_api_user_id())
    ON CONFLICT (operator_id, building) DO UPDATE SET sections = excluded.sections, version = home_packs.version + 1, changed_by = excluded.changed_by, changed_at = now() RETURNING version INTO v_version;
  -- Said once, when there is something to read; later changes are just there.
  IF v_first THEN
    FOR v_commune IN SELECT t.commune_id FROM commune_private.operator_homes h CROSS JOIN LATERAL commune_private.home_tenancy_now(h.id) t
      WHERE h.operator_id = v_operator.id AND h.removed_at IS NULL AND h.building = p_building AND t.id IS NOT NULL LOOP
      PERFORM commune_private.notify_home(v_commune, 'home_pack', format('%s added a home pack: Wi-Fi, bins and what to do if something goes wrong.', v_operator.name));
    END LOOP;
  END IF;
  RETURN v_version;
END;
$$;


--
-- Name: save_recurring_bill(uuid, text, bigint, text, jsonb, text, date, uuid, integer, uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_recurring_bill(p_commune_id uuid, p_title text, p_amount_minor bigint, p_paid_by text, p_shares jsonb, p_frequency text, p_next_due_on date, p_id uuid DEFAULT NULL::uuid, p_expected_version integer DEFAULT NULL::integer, p_request_id uuid DEFAULT NULL::uuid, p_paused boolean DEFAULT NULL::boolean) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_admin boolean;
  v_existing public.recurring_bills%ROWTYPE;
  v_last public.recurring_bill_occurrences%ROWTYPE;
  v_earliest date := (current_date - interval '1 year')::date;
  v_latest date := (current_date + interval '2 years')::date;
  v_id uuid;
BEGIN
  PERFORM 1 FROM public.communes WHERE id = p_commune_id FOR UPDATE;
  v_admin := public.is_commune_admin(p_commune_id);
  IF NOT public.is_commune_member(p_commune_id) OR (p_paid_by IS DISTINCT FROM v_actor AND NOT v_admin) THEN
    RAISE EXCEPTION 'Only an admin can schedule another member as payer' USING ERRCODE = '42501';
  END IF;
  IF p_id IS NULL THEN
    IF p_request_id IS NULL THEN
      RAISE EXCEPTION 'A request id is required to add a recurring bill' USING ERRCODE = '22023';
    END IF;
    -- The same request sent at once (even to another commune) waits here for
    -- the first attempt, then finds its bill.
    PERFORM pg_advisory_xact_lock(hashtextextended(
      'commune-recurring-request:' || v_actor || ':' || p_request_id::text, 0));
    SELECT * INTO v_existing FROM public.recurring_bills WHERE created_by = v_actor AND request_id = p_request_id;
    IF FOUND THEN
      -- A retry gets the bill back only while it still stands exactly as this
      -- request made it. A changed request, or a bill changed since, is refused.
      IF v_existing.commune_id <> p_commune_id OR v_existing.version <> 1
         OR v_existing.title IS DISTINCT FROM btrim(p_title) OR v_existing.amount_minor IS DISTINCT FROM p_amount_minor
         OR v_existing.paid_by_user_id IS DISTINCT FROM p_paid_by OR v_existing.shares IS DISTINCT FROM p_shares
         OR v_existing.frequency IS DISTINCT FROM p_frequency OR v_existing.next_due_on IS DISTINCT FROM p_next_due_on
         OR v_existing.paused IS DISTINCT FROM coalesce(p_paused, false) THEN
        RAISE EXCEPTION 'This request was already used for a different bill' USING ERRCODE = '22023';
      END IF;
      RETURN v_existing.id;
    END IF;
  ELSE
    SELECT * INTO v_existing FROM public.recurring_bills WHERE id = p_id FOR UPDATE;
    -- Members edit only a bill they added and pay themselves.
    IF NOT FOUND OR v_existing.commune_id <> p_commune_id
       OR (NOT v_admin AND (v_existing.created_by <> v_actor OR v_existing.paid_by_user_id <> v_actor)) THEN
      RAISE EXCEPTION 'Only an admin, or the member who added this bill and pays it, can edit it' USING ERRCODE = '42501';
    END IF;
    IF p_paused IS NOT NULL THEN
      RAISE EXCEPTION 'An edit cannot pause or resume a bill. Use Pause or Resume.' USING ERRCODE = '22023';
    END IF;
    IF p_expected_version IS NULL THEN
      RAISE EXCEPTION 'Say which version of this bill the change is based on' USING ERRCODE = '22023';
    END IF;
    IF v_existing.archived_at IS NOT NULL THEN
      RAISE EXCEPTION 'This bill is archived. Restore it before editing it.' USING ERRCODE = 'P0001';
    END IF;
    IF p_expected_version IS DISTINCT FROM v_existing.version THEN
      RAISE EXCEPTION 'This recurring bill was changed by someone else. Review the latest version before saving your changes.' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF length(btrim(coalesce(p_title, ''))) NOT BETWEEN 1 AND 80 OR p_frequency IS NULL OR p_frequency NOT IN ('weekly', 'monthly')
     OR p_next_due_on IS NULL THEN
    RAISE EXCEPTION 'Invalid recurring bill' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.commune_members WHERE commune_id = p_commune_id AND user_id = p_paid_by AND active) THEN
    RAISE EXCEPTION 'Choose a payer who is a member of this commune' USING ERRCODE = '22023';
  END IF;
  -- Far enough back to record the last few periods, not years of history,
  -- and not so far ahead that a typo hides the bill. An unchanged date is
  -- not checked again, so an old paused bill can still be edited.
  IF (p_id IS NULL OR p_next_due_on <> v_existing.next_due_on) AND p_next_due_on NOT BETWEEN v_earliest AND v_latest THEN
    RAISE EXCEPTION 'Choose a next due date between % and %', to_char(v_earliest, 'FMDD Mon YYYY'), to_char(v_latest, 'FMDD Mon YYYY')
      USING ERRCODE = '22023';
  END IF;
  PERFORM commune_private.validate_expense_split(p_commune_id, p_amount_minor, p_shares);
  IF p_id IS NULL THEN
    INSERT INTO public.recurring_bills (commune_id, title, amount_minor, paid_by_user_id, shares, frequency, next_due_on, anchor_day,
        paused, created_by, request_id)
      VALUES (p_commune_id, btrim(p_title), p_amount_minor, p_paid_by, p_shares, p_frequency, p_next_due_on, extract(day FROM p_next_due_on),
        coalesce(p_paused, false), v_actor, p_request_id) RETURNING id INTO v_id;
  ELSE
    -- A recorded or skipped period never becomes due again, and nothing
    -- before the latest one can be reopened.
    SELECT * INTO v_last FROM public.recurring_bill_occurrences WHERE bill_id = p_id ORDER BY due_on DESC LIMIT 1;
    IF FOUND AND p_next_due_on <= v_last.due_on THEN
      RAISE EXCEPTION 'The % period was already %. Choose a next due date after it.', to_char(v_last.due_on, 'FMDD Mon YYYY'), v_last.status
        USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.recurring_bills SET title = btrim(p_title), amount_minor = p_amount_minor, paid_by_user_id = p_paid_by, shares = p_shares,
        frequency = p_frequency, next_due_on = p_next_due_on,
        anchor_day = CASE WHEN next_due_on = p_next_due_on AND frequency = p_frequency THEN anchor_day ELSE extract(day FROM p_next_due_on) END,
        updated_at = now()
      WHERE id = p_id RETURNING id INTO v_id;
  END IF;
  RETURN v_id;
END;
$$;


--
-- Name: save_split_template(uuid, text, text, jsonb, uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_split_template(p_commune_id uuid, p_name text, p_method text, p_participants jsonb, p_id uuid DEFAULT NULL::uuid, p_archived boolean DEFAULT false) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE v_id uuid; v_actor text:=commune_private.data_api_user_id(); v_existing public.split_templates%ROWTYPE; v_count integer; v_distinct integer;
BEGIN
  PERFORM 1 FROM public.communes WHERE id=p_commune_id FOR UPDATE;
  IF NOT public.is_commune_member(p_commune_id) THEN RAISE EXCEPTION 'Not a commune member' USING ERRCODE='42501'; END IF;
  IF p_id IS NOT NULL THEN
    SELECT * INTO v_existing FROM public.split_templates WHERE id=p_id FOR UPDATE;
    IF NOT FOUND OR v_existing.commune_id<>p_commune_id OR (v_existing.created_by<>v_actor AND NOT public.is_commune_admin(p_commune_id)) THEN
      RAISE EXCEPTION 'Only the creator or an admin can edit this template' USING ERRCODE='42501'; END IF;
    IF p_archived IS TRUE THEN
      UPDATE public.split_templates SET archived_at=now() WHERE id=p_id;
      RETURN p_id;
    END IF;
  END IF;
  IF length(btrim(coalesce(p_name,''))) NOT BETWEEN 1 AND 60 OR p_method IS NULL OR p_method NOT IN ('Equal','Exact','Percentage','Shares') OR p_archived IS NULL OR jsonb_typeof(p_participants) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid split template' USING ERRCODE='22023'; END IF;
  SELECT count(*),count(DISTINCT s.user_id) INTO v_count,v_distinct FROM jsonb_to_recordset(p_participants) AS s(user_id text,value text);
  IF v_count NOT BETWEEN 1 AND 100 OR v_count<>v_distinct OR EXISTS(SELECT 1 FROM jsonb_to_recordset(p_participants) AS s(user_id text,value text)
    WHERE length(coalesce(s.value,''))>20 OR NOT EXISTS(SELECT 1 FROM public.commune_members m WHERE m.commune_id=p_commune_id AND m.user_id=s.user_id AND m.active)) THEN
    RAISE EXCEPTION 'Choose unique active members for this template' USING ERRCODE='22023'; END IF;
  IF p_method<>'Equal' THEN
    IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_participants) AS s(user_id text,value text)
      WHERE coalesce(s.value,'') !~ CASE WHEN p_method='Shares' THEN '^[0-9]+$' ELSE '^[0-9]+(\.[0-9]{1,2})?$' END) THEN
      RAISE EXCEPTION 'Enter valid split values for every participant' USING ERRCODE='22023'; END IF;
    IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_participants) AS s(user_id text,value text) WHERE s.value::numeric<=0) OR
      (p_method='Percentage' AND (SELECT sum(s.value::numeric) FROM jsonb_to_recordset(p_participants) AS s(user_id text,value text))<>100) THEN
      RAISE EXCEPTION 'Split values must be positive and percentages total 100' USING ERRCODE='22023'; END IF;
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.split_templates(commune_id,name,method,participants,created_by) VALUES(p_commune_id,btrim(p_name),p_method,p_participants,v_actor) RETURNING id INTO v_id;
  ELSE
    UPDATE public.split_templates SET name=btrim(p_name),method=p_method,participants=p_participants,archived_at=CASE WHEN p_archived THEN now() ELSE NULL END WHERE id=p_id RETURNING id INTO v_id;
  END IF;
  RETURN v_id;
END;
$_$;


--
-- Name: search_commune_records(text, uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.search_commune_records(p_query text, p_commune_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 8) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_query text := btrim(coalesce(p_query, ''));
  v_pattern text;
  v_result jsonb;
BEGIN
  IF v_actor IS NULL OR v_actor = '' THEN
    RAISE EXCEPTION 'Sign in to search' USING ERRCODE = '42501';
  END IF;
  IF p_commune_id IS NOT NULL AND NOT public.is_commune_member(p_commune_id) THEN
    RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501';
  END IF;
  IF length(v_query) > 80 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 25 THEN
    RAISE EXCEPTION 'Invalid search query or result limit' USING ERRCODE = '22023';
  END IF;
  IF length(v_query) < 2 THEN
    RETURN jsonb_build_object('query',v_query,'items','[]'::jsonb,'total',0,'hasMore',false);
  END IF;
  -- Treat %, _ and backslash as literal user text, never SQL wildcards.
  v_pattern := '%' || replace(replace(replace(v_query, E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') || '%';
  WITH allowed AS MATERIALIZED (
    SELECT co.id, co.name, co.kind, co.currency FROM public.communes co
    JOIN public.commune_members m ON m.commune_id = co.id
    WHERE m.user_id = v_actor AND m.active
      AND (p_commune_id IS NULL OR co.id = p_commune_id)
  ), records AS NOT MATERIALIZED (
    SELECT 'commune'::text AS kind, co.id::text AS id, co.id AS commune_id, co.name AS commune_name,
      co.name AS title, initcap(co.kind) AS subtitle, 'Commune'::text AS meta,
      'Commune'::text AS label, NULL::date AS on_date,
      NULL::bigint AS amount_minor, co.currency, co.name || ' ' || co.kind AS searchable
      FROM allowed co
    UNION ALL
    SELECT 'expense', e.id::text, co.id, co.name, e.title, e.category,
      CASE WHEN e.voided_at IS NOT NULL THEN 'Voided' WHEN EXISTS(SELECT 1 FROM public.expense_shares s WHERE s.expense_id=e.id AND s.settled_minor<s.amount_minor)
        THEN 'Open' ELSE 'Settled' END,
      CASE WHEN e.voided_at IS NOT NULL THEN 'Voided' WHEN EXISTS(SELECT 1 FROM public.expense_shares s WHERE s.expense_id=e.id AND s.settled_minor<s.amount_minor)
        THEN 'Open' ELSE 'Settled' END, NULL::date,
      e.amount_minor, co.currency, e.title || ' ' || e.category
      FROM public.expenses e JOIN allowed co ON co.id=e.commune_id
    UNION ALL
    SELECT 'note', n.id::text, co.id, co.name, n.title,
      commune_private.note_search_excerpt(n.pill,n.body,n.lede,n.facts),
      CASE WHEN n.pill='Landlord' THEN 'Contacts' ELSE n.pill END,
      CASE WHEN n.pill='Landlord' THEN 'Contacts' ELSE n.pill END, NULL::date,
      NULL::bigint, co.currency, n.title || ' ' || CASE WHEN n.pill='Landlord' THEN 'Contacts' ELSE n.pill END || ' ' ||
        commune_private.note_search_excerpt(n.pill,n.body,n.lede,n.facts)
      FROM public.commune_notes n JOIN allowed co ON co.id=n.commune_id WHERE n.deleted_at IS NULL
    UNION ALL
    SELECT 'operation', o.id::text, co.id, co.name, o.title, o.category,
      initcap(o.kind) || ' · ' || o.date::text, initcap(o.kind), o.date,
      NULL::bigint, co.currency, o.title || ' ' || o.category
      FROM public.commune_operations o JOIN allowed co ON co.id=o.commune_id WHERE o.deleted_at IS NULL
    UNION ALL
    SELECT 'fund', f.id::text, co.id, co.name, f.name, 'Shared fund',
      CASE WHEN f.target_minor IS NULL THEN 'No target' ELSE 'Target' END,
      CASE WHEN f.target_minor IS NULL THEN 'No target' ELSE 'Target' END, NULL::date,
      f.target_minor, co.currency, f.name
      FROM public.funds f JOIN allowed co ON co.id=f.commune_id WHERE f.archived_at IS NULL
    UNION ALL
    SELECT 'recurring', b.id::text, co.id, co.name, b.title, initcap(b.frequency),
      CASE WHEN b.paused THEN 'Paused' ELSE 'Due ' || b.next_due_on::text END,
      CASE WHEN b.paused THEN 'Paused' ELSE 'Due' END, CASE WHEN b.paused THEN NULL ELSE b.next_due_on END,
      b.amount_minor, co.currency, b.title
      FROM public.recurring_bills b JOIN allowed co ON co.id=b.commune_id
    UNION ALL
    SELECT 'member', m.user_id, co.id, co.name, coalesce(u.name,'Member'), 'Commune member',
      initcap(m.role), initcap(m.role), NULL::date, NULL::bigint, co.currency, coalesce(u.name,'')
      FROM public.commune_members m JOIN allowed co ON co.id=m.commune_id
      LEFT JOIN commune_private.accounts(ARRAY(SELECT x.user_id FROM public.commune_members x JOIN allowed a ON a.id=x.commune_id WHERE x.active)) u ON u.id=m.user_id WHERE m.active
    UNION ALL
    SELECT 'template', t.id::text, co.id, co.name, t.name, 'Saved split',
      t.method, t.method, NULL::date, NULL::bigint, co.currency, t.name || ' ' || t.method
      FROM public.split_templates t JOIN allowed co ON co.id=t.commune_id WHERE t.archived_at IS NULL
  ), matches AS MATERIALIZED (
    SELECT *, CASE WHEN lower(title)=lower(v_query) THEN 0
      WHEN starts_with(lower(title),lower(v_query)) THEN 1
      WHEN title ILIKE v_pattern ESCAPE E'\\' THEN 2 ELSE 3 END AS rank
      FROM records WHERE searchable ILIKE v_pattern ESCAPE E'\\'
  ), ranked AS (
    SELECT *, row_number() OVER(PARTITION BY kind ORDER BY rank,title,commune_name,id,commune_id) AS position FROM matches
  )
  SELECT jsonb_build_object('query',v_query,
    'items',coalesce((SELECT jsonb_agg(jsonb_build_object('kind',kind,'id',id,
      'communeId',commune_id,'communeName',commune_name,'title',title,'subtitle',subtitle,
      'meta',meta,'label',label,'date',to_char(on_date,'YYYY-MM-DD'),
      'amountMinor',amount_minor,'currency',currency) ORDER BY kind,position)
      FROM ranked WHERE position<=p_limit),'[]'::jsonb),
    'total',(SELECT count(*) FROM matches),
    'hasMore',EXISTS(SELECT 1 FROM ranked WHERE position>p_limit)) INTO v_result;
  RETURN v_result;
END;
$$;


--
-- Name: send_home_notice(text, text, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.send_home_notice(p_building text, p_title text, p_body text, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_operator commune_private.operators := commune_private.operator_for(ARRAY['homes'], true); v_result jsonb := commune_private.operator_command(p_request_id, 'notice');
  v_title text := regexp_replace(btrim(coalesce(p_title, '')), '\s+', ' ', 'g'); v_body text := btrim(coalesce(p_body, '')); v_id uuid; v_row record; v_homes integer := 0;
BEGIN
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF length(v_title) NOT BETWEEN 3 AND 60 THEN RAISE EXCEPTION 'Give it a title, up to 60 characters' USING ERRCODE = '22023'; END IF;
  IF length(v_body) NOT BETWEEN 3 AND 600 THEN RAISE EXCEPTION 'Write the message, up to 600 characters' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('home-notices:' || v_operator.id, 0));
  IF (SELECT count(*) FROM commune_private.home_notices WHERE operator_id = v_operator.id AND sent_at > now() - interval '1 day') >= 10 THEN
    RAISE EXCEPTION 'You''ve sent 10 notices today. Send the rest tomorrow.' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO commune_private.home_notices (operator_id, building, title, body, sent_by) VALUES (v_operator.id, p_building, v_title, v_body, commune_private.data_api_user_id()) RETURNING id INTO v_id;
  FOR v_row IN SELECT t.id, t.commune_id FROM commune_private.operator_homes h CROSS JOIN LATERAL commune_private.home_tenancy_now(h.id) t
    WHERE h.operator_id = v_operator.id AND h.removed_at IS NULL AND (p_building IS NULL OR h.building = p_building) AND t.id IS NOT NULL ORDER BY h.id LOOP
    INSERT INTO commune_private.home_notice_copies (notice_id, tenancy_id) VALUES (v_id, v_row.id);
    PERFORM commune_private.notify_home(v_row.commune_id, 'home_notice', v_title);
    v_homes := v_homes + 1;
  END LOOP;
  IF v_homes = 0 THEN RAISE EXCEPTION 'No home there has said yes yet' USING ERRCODE = 'P0001'; END IF;
  PERFORM commune_private.operator_note(v_operator.id, commune_private.data_api_user_id(), 'notice_sent', NULL, v_title);
  RETURN commune_private.operator_answer(p_request_id, 'notice', jsonb_build_object('id', v_id, 'homes', v_homes));
END;
$$;


--
-- Name: send_home_repair(uuid, text, text, boolean, uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.send_home_repair(p_commune_id uuid, p_title text, p_detail text, p_urgent boolean, p_file_id uuid, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_result jsonb := commune_private.operator_command(p_request_id, 'repair'); v_tenancy commune_private.home_tenancies; v_id uuid;
  v_title text := regexp_replace(btrim(coalesce(p_title, '')), '\s+', ' ', 'g'); v_detail text := btrim(coalesce(p_detail, ''));
BEGIN
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  v_tenancy := commune_private.resident_tenancy(p_commune_id);
  IF length(v_title) NOT BETWEEN 3 AND 80 OR length(v_detail) > 600 THEN RAISE EXCEPTION 'Say what''s wrong, in up to 80 characters' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('home-repairs:' || v_tenancy.id, 0));
  IF (SELECT count(*) FROM commune_private.home_repairs WHERE tenancy_id = v_tenancy.id AND sent_at > now() - interval '1 day') >= 10 THEN
    RAISE EXCEPTION 'Your home has sent 10 repairs today. Ring your landlord if this one can''t wait.' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO commune_private.home_repairs (home_id, tenancy_id, title, detail, urgent, file_id, sent_by)
    VALUES (v_tenancy.home_id, v_tenancy.id, v_title, v_detail, coalesce(p_urgent, false), commune_private.use_home_file(p_file_id, 'repair'), commune_private.data_api_user_id())
    RETURNING id INTO v_id;
  PERFORM commune_private.operator_note((commune_private.home_operator(v_tenancy.home_id)).id, NULL, CASE WHEN p_urgent THEN 'repair_urgent' ELSE 'repair_new' END, v_tenancy.home_id, v_title);
  -- An urgent one is worth an email to the people who deal with repairs.
  IF p_urgent THEN
    INSERT INTO commune_private.operator_emails (kind, operator_id, subject_id, user_id, queued_by)
      SELECT 'repair_urgent', s.operator_id, v_id, s.user_id, commune_private.data_api_user_id() FROM commune_private.operator_staff s
      WHERE s.operator_id = (commune_private.home_operator(v_tenancy.home_id)).id AND s.active AND s.role IN ('owner', 'repairs');
  END IF;
  RETURN commune_private.operator_answer(p_request_id, 'repair', jsonb_build_object('id', v_id));
END;
$$;


--
-- Name: send_reminder(text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.send_reminder(p_kind text, p_source_id uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_sender text := commune_private.data_api_user_id();
  v_recipient text;
  v_commune_id uuid;
  v_amount bigint;
  v_due_on date;
  v_payer text;
  v_reminder_id uuid;
BEGIN
  IF v_sender IS NULL OR v_sender = '' THEN
    RAISE EXCEPTION 'Sign in to send a reminder' USING ERRCODE = '42501';
  END IF;
  IF p_kind = 'nudge' THEN
    PERFORM 1 FROM public.communes co JOIN public.expenses e ON e.commune_id = co.id
      JOIN public.expense_shares s ON s.expense_id = e.id WHERE s.id = p_source_id FOR KEY SHARE OF co;
    SELECT s.user_id, e.commune_id, s.amount_minor - s.settled_minor,
      e.due_on, e.paid_by_user_id
      INTO v_recipient, v_commune_id, v_amount, v_due_on, v_payer
    FROM public.expense_shares s
    JOIN public.expenses e ON e.id = s.expense_id
    WHERE s.id = p_source_id FOR UPDATE OF s;
    IF NOT FOUND OR v_sender IS DISTINCT FROM v_payer THEN
      RAISE EXCEPTION 'Only the bill payer can nudge this share'
        USING ERRCODE = '42501';
    END IF;
    -- Checked after the share lock, so a void that committed while this call
    -- waited is seen here.
    IF commune_private.expense_is_voided(
        (SELECT s.expense_id FROM public.expense_shares s WHERE s.id = p_source_id)) THEN
      RAISE EXCEPTION 'This expense was voided. There is nothing to remind about.'
        USING ERRCODE = 'P0001';
    END IF;
    IF false THEN
      RAISE EXCEPTION 'Only the bill payer can nudge this share'
        USING ERRCODE = '42501';
    END IF;
  ELSIF p_kind = 'chase' THEN
    PERFORM 1 FROM public.communes co JOIN public.funds f ON f.commune_id = co.id
      JOIN public.fund_commitments c ON c.fund_id = f.id WHERE c.id = p_source_id FOR KEY SHARE OF co;
    SELECT c.user_id, f.commune_id, c.due_on
      INTO v_recipient, v_commune_id, v_due_on
    FROM public.fund_commitments c
    JOIN public.funds f ON f.id = c.fund_id
    WHERE c.id = p_source_id AND c.cancelled_at IS NULL AND f.archived_at IS NULL FOR UPDATE OF c;
    IF NOT FOUND OR NOT public.is_commune_admin(v_commune_id) THEN
      RAISE EXCEPTION 'Only a commune admin can chase this pledge'
        USING ERRCODE = '42501';
    END IF;
    SELECT c.amount_minor - coalesce(sum(fc.amount_minor), 0)
      INTO v_amount
    FROM public.fund_commitments c
    LEFT JOIN public.fund_contributions fc ON fc.commitment_id = c.id AND fc.voided_at IS NULL
    WHERE c.id = p_source_id
    GROUP BY c.amount_minor;
  ELSE
    RAISE EXCEPTION 'Unknown reminder type' USING ERRCODE = '22023';
  END IF;

  IF NOT public.is_commune_member(v_commune_id) OR v_recipient = v_sender OR v_amount IS NULL OR v_amount <= 0
     OR v_due_on IS NULL OR v_due_on > current_date
     OR NOT EXISTS (
       SELECT 1 FROM public.commune_members m
       WHERE m.commune_id = v_commune_id AND m.user_id = v_recipient AND m.active
     ) THEN
    RAISE EXCEPTION 'No due amount to remind this member about'
      USING ERRCODE = '22023';
  END IF;

  -- Serialize *all* reminders from this sender. A pair-only lock would let
  -- simultaneous requests to different people pass the sender-wide cap.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'commune-reminder-sender:' || v_sender, 0
  ));
  IF EXISTS (
    SELECT 1 FROM public.reminders r
    WHERE r.kind = p_kind AND r.source_id = p_source_id
      AND r.recipient_user_id = v_recipient
      AND r.created_at > now() - interval '3 days'
  ) THEN
    RAISE EXCEPTION 'A reminder was already sent in the last 3 days'
      USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.reminders r
    WHERE r.sender_user_id = v_sender
      AND r.recipient_user_id = v_recipient
      AND r.created_at > now() - interval '1 day'
  ) THEN
    RAISE EXCEPTION 'This member was already reminded in the last day'
      USING ERRCODE = 'P0001';
  END IF;
  IF (
    SELECT count(*) FROM public.reminders r
    WHERE r.sender_user_id = v_sender
      AND r.recipient_user_id = v_recipient
      AND r.created_at > now() - interval '30 days'
  ) >= 8 THEN
    RAISE EXCEPTION 'You have reached the limit of 8 reminders to this person in 30 days'
      USING ERRCODE = 'P0001';
  END IF;
  IF (
    SELECT count(*) FROM public.reminders r
    WHERE r.sender_user_id = v_sender
      AND r.created_at > now() - interval '30 days'
  ) >= 60 THEN
    RAISE EXCEPTION 'You have reached the limit of 60 reminders in 30 days'
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.reminders
    (commune_id, kind, source_id, sender_user_id,
      recipient_user_id, amount_minor)
    VALUES (v_commune_id, p_kind, p_source_id, v_sender,
      v_recipient, v_amount)
    RETURNING id INTO v_reminder_id;
  INSERT INTO public.notifications
    (reminder_id, commune_id, recipient_user_id)
    VALUES (v_reminder_id, v_commune_id, v_recipient);
  INSERT INTO public.reminder_email_outbox (reminder_id, status)
    VALUES (v_reminder_id, CASE WHEN coalesce((
      SELECT p.email_reminders FROM public.notification_preferences p
      WHERE p.user_id = v_recipient
    ), true) THEN 'pending' ELSE 'suppressed' END);
  RETURN v_reminder_id;
END;
$$;


--
-- Name: send_reminder_command(text, uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.send_reminder_command(p_kind text, p_source_id uuid, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_existing public.reminders%ROWTYPE;
  v_id uuid;
BEGIN
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'A request id is required to send a reminder' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'commune-reminder-request:' || v_actor || ':' || p_request_id::text, 0));
  SELECT * INTO v_existing FROM public.reminders
    WHERE sender_user_id = v_actor AND request_id = p_request_id;
  IF FOUND THEN
    IF v_existing.kind IS DISTINCT FROM p_kind OR v_existing.source_id IS DISTINCT FROM p_source_id THEN
      RAISE EXCEPTION 'This request was already used for a different reminder' USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object('id', v_existing.id, 'duplicate', true,
      'emailStatus', commune_private.reminder_email_state(v_existing.id));
  END IF;
  v_id := public.send_reminder(p_kind, p_source_id);
  UPDATE public.reminders SET request_id = p_request_id WHERE id = v_id;
  RETURN jsonb_build_object('id', v_id, 'duplicate', false,
    'emailStatus', commune_private.reminder_email_state(v_id));
END;
$$;


--
-- Name: set_admin_switch(text, boolean, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_admin_switch(p_switch text, p_on boolean, p_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.admin_actor(ARRAY[]::text[]); v_now commune_private.plan_settings;
BEGIN
  IF p_switch IS NULL OR p_switch NOT IN ('remind', 'limits', 'pause') OR p_on IS NULL OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'Say why' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_now FROM commune_private.plan_settings FOR UPDATE;
  IF v_now.only_row IS NULL THEN RAISE EXCEPTION 'The plan settings are missing' USING ERRCODE = 'P0001'; END IF;
  IF p_switch = 'pause' AND p_on AND NOT (v_now.enforce_limits AND v_now.remind_hosts) THEN
    RAISE EXCEPTION 'Turn on the reminder and the limits first' USING ERRCODE = 'P0001';
  END IF;
  IF p_switch <> 'pause' AND NOT p_on AND v_now.pause_from IS NOT NULL THEN
    RAISE EXCEPTION 'Turn off pausing first' USING ERRCODE = 'P0001';
  END IF;
  UPDATE commune_private.plan_settings SET remind_hosts = CASE WHEN p_switch = 'remind' THEN p_on ELSE remind_hosts END,
    enforce_limits = CASE WHEN p_switch = 'limits' THEN p_on ELSE enforce_limits END,
    pause_from = CASE WHEN p_switch <> 'pause' THEN pause_from WHEN NOT p_on THEN NULL ELSE coalesce(pause_from, now() + interval '7 days') END;
  PERFORM commune_private.admin_note(v_actor, CASE WHEN p_on THEN 'turned_on' ELSE 'turned_off' END, p_switch, p_reason);
END;
$$;


--
-- Name: set_commune_chat_link(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_commune_chat_link(p_commune_id uuid, p_link text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE
  v_link text := btrim(coalesce(p_link, ''));
  v_code text;
BEGIN
  IF NOT public.is_commune_admin(p_commune_id) THEN
    RAISE EXCEPTION 'Only a commune admin can change the group chat link' USING ERRCODE = '42501';
  END IF;
  IF v_link <> '' THEN
    v_code := substring(v_link FROM '^(?:https?://)?(?:www\.)?chat\.whatsapp\.com/(?:invite/)?([A-Za-z0-9]{10,40})/?(?:[?#].*)?$');
    IF v_code IS NULL THEN
      RAISE EXCEPTION 'Paste a WhatsApp group invite link. It starts with https://chat.whatsapp.com/' USING ERRCODE = '22023';
    END IF;
    v_link := 'https://chat.whatsapp.com/' || v_code;
  END IF;
  UPDATE public.communes SET chat_link = v_link
    WHERE id = p_commune_id AND chat_link IS DISTINCT FROM v_link;
  RETURN v_link;
END;
$_$;


--
-- Name: set_commune_join_mode(uuid, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_commune_join_mode(p_commune_id uuid, p_mode text, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_mode text := lower(btrim(coalesce(p_mode, '')));
  v_old text;
BEGIN
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'A request id is required' USING ERRCODE = '22023';
  END IF;
  IF v_mode NOT IN ('approve', 'instant', 'off') THEN
    RAISE EXCEPTION 'Choose approve, instant or off' USING ERRCODE = '22023';
  END IF;
  SELECT join_mode INTO v_old FROM public.communes WHERE id = p_commune_id FOR UPDATE;
  IF NOT public.is_commune_admin(p_commune_id) THEN
    RAISE EXCEPTION 'Only an admin can change how people join' USING ERRCODE = '42501';
  END IF;
  IF v_old IS DISTINCT FROM v_mode THEN
    UPDATE public.communes SET join_mode = v_mode WHERE id = p_commune_id;
    IF v_mode = 'off' THEN
      UPDATE public.commune_join_codes SET revoked_at = now(), revoked_by = v_actor
        WHERE commune_id = p_commune_id AND revoked_at IS NULL;
    END IF;
  END IF;
  RETURN public.commune_join_state(p_commune_id);
END;
$$;


--
-- Name: set_email_reminders(boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_email_reminders(p_enabled boolean) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.data_api_user_id();
BEGIN
  IF p_enabled IS NULL THEN
    RAISE EXCEPTION 'Choose whether to get reminder emails' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.notification_preferences (user_id, email_reminders)
    VALUES (v_actor, p_enabled)
  ON CONFLICT (user_id) DO UPDATE
    SET email_reminders = EXCLUDED.email_reminders, updated_at = now();
  RETURN p_enabled;
END;
$$;


--
-- Name: set_fund_archived(uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_fund_archived(p_fund_id uuid, p_archived boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_commune uuid;
BEGIN
  PERFORM commune_private.lock_fund_membership(p_fund_id);
  SELECT commune_id INTO v_commune FROM public.funds WHERE id = p_fund_id FOR UPDATE;
  IF NOT public.is_commune_admin(v_commune) THEN RAISE EXCEPTION 'Only an admin can archive a fund' USING ERRCODE = '42501'; END IF;
  IF p_archived IS NULL THEN RAISE EXCEPTION 'Choose archive or restore' USING ERRCODE = '22023'; END IF;
  IF p_archived AND EXISTS (SELECT 1 FROM public.fund_commitments c WHERE c.fund_id = p_fund_id AND c.cancelled_at IS NULL
    AND c.amount_minor > (SELECT coalesce(sum(fc.amount_minor),0) FROM public.fund_contributions fc WHERE fc.commitment_id = c.id AND fc.voided_at IS NULL)) THEN
    RAISE EXCEPTION 'Resolve or cancel outstanding pledges before archiving this fund' USING ERRCODE = 'P0001'; END IF;
  UPDATE public.funds SET archived_at = CASE WHEN p_archived THEN now() ELSE NULL END WHERE id = p_fund_id;
END;
$$;


--
-- Name: set_lives_here(uuid, text, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_lives_here(p_commune_id uuid, p_user_id text, p_lives_here boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.data_api_user_id(); v_tenancy uuid;
BEGIN
  IF NOT public.is_commune_member(p_commune_id) OR NOT (p_user_id = v_actor OR public.is_commune_admin(p_commune_id))
    OR NOT EXISTS (SELECT 1 FROM public.commune_members WHERE commune_id = p_commune_id AND user_id = p_user_id AND active) THEN
    RAISE EXCEPTION 'Only an admin can change this for someone else' USING ERRCODE = '42501';
  END IF;
  v_tenancy := commune_private.commune_tenancy(p_commune_id);
  IF v_tenancy IS NULL OR p_lives_here IS NULL THEN RAISE EXCEPTION 'No landlord pays for this commune' USING ERRCODE = 'P0001'; END IF;
  IF p_lives_here THEN
    DELETE FROM commune_private.home_not_residents WHERE tenancy_id = v_tenancy AND user_id = p_user_id;
  ELSE
    INSERT INTO commune_private.home_not_residents (tenancy_id, user_id, marked_by) VALUES (v_tenancy, p_user_id, v_actor) ON CONFLICT DO NOTHING;
  END IF;
END;
$$;


--
-- Name: set_local_area(text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_local_area(p_district text, p_state text, p_note text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE v_actor text := commune_private.admin_actor(ARRAY[]::text[]);
BEGIN
  IF p_district IS NULL OR p_district !~ '^[A-Z]{1,2}[0-9][A-Z0-9]?$' OR p_state IS NULL OR p_state NOT IN ('watching', 'next', 'paused') OR length(coalesce(p_note, '')) > 300 THEN
    RAISE EXCEPTION 'Choose an area' USING ERRCODE = '22023';
  END IF;
  INSERT INTO commune_private.local_areas (district, state, note, changed_by) VALUES (p_district, p_state, btrim(coalesce(p_note, '')), v_actor)
    ON CONFLICT (district) DO UPDATE SET state = excluded.state, note = excluded.note, changed_by = excluded.changed_by, changed_at = now();
  PERFORM commune_private.admin_note(v_actor, 'local_' || p_state, p_district, p_note);
END;
$_$;


--
-- Name: set_pay_link(text, text, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_pay_link(p_provider text, p_handle text, p_account_name text, p_sort_code text, p_account_number text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_provider text := lower(btrim(coalesce(p_provider, '')));
  v_handle text := nullif(btrim(coalesce(p_handle, '')), '');
  v_name text := nullif(btrim(coalesce(p_account_name, '')), '');
  v_sort text := nullif(regexp_replace(coalesce(p_sort_code, ''), '[\s-]', '', 'g'), '');
  v_account text := nullif(regexp_replace(coalesce(p_account_number, ''), '\s', '', 'g'), '');
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Sign in to save how people pay you' USING ERRCODE = '42501';
  END IF;
  IF v_provider NOT IN ('monzo', 'paypal', 'revolut', 'bank') THEN
    RAISE EXCEPTION 'Choose Monzo, PayPal, Revolut or bank transfer' USING ERRCODE = '22023';
  END IF;
  IF v_provider = 'bank' THEN
    IF v_name IS NULL OR length(v_name) > 60 THEN
      RAISE EXCEPTION 'Enter the name on the account, up to 60 characters' USING ERRCODE = '22023';
    END IF;
    IF v_sort IS NULL OR v_sort !~ '^[0-9]{6}$' THEN
      RAISE EXCEPTION 'Enter a six-digit sort code, for example 20-45-77' USING ERRCODE = '22023';
    END IF;
    IF v_account IS NULL OR v_account !~ '^[0-9]{8}$' THEN
      RAISE EXCEPTION 'Enter an eight-digit account number' USING ERRCODE = '22023';
    END IF;
    v_handle := NULL;
  ELSE
    -- Accept a pasted link or an @name and keep only the username.
    v_handle := regexp_replace(coalesce(v_handle, ''), '^(https?://)?(www\.)?(monzo\.me|paypal\.me|paypal\.com/paypalme|revolut\.me)/', '', 'i');
    v_handle := regexp_replace(regexp_replace(v_handle, '^@', ''), '/.*$', '');
    IF v_handle !~ '^[A-Za-z0-9._-]{1,40}$' THEN
      RAISE EXCEPTION 'Enter your username: letters, numbers, dots, dashes or underscores, up to 40' USING ERRCODE = '22023';
    END IF;
    v_name := NULL; v_sort := NULL; v_account := NULL;
  END IF;
  INSERT INTO public.member_pay_links (user_id, provider, handle, account_name, sort_code, account_number)
    VALUES (v_actor, v_provider, v_handle, v_name, v_sort, v_account)
    ON CONFLICT (user_id, provider) DO UPDATE SET handle = EXCLUDED.handle, account_name = EXCLUDED.account_name,
      sort_code = EXCLUDED.sort_code, account_number = EXCLUDED.account_number, updated_at = now();
  RETURN commune_private.pay_links_for(v_actor);
END;
$_$;


--
-- Name: set_preferred_pay_link(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_preferred_pay_link(p_provider text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_provider text := nullif(lower(btrim(coalesce(p_provider, ''))), '');
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Sign in to change how people pay you' USING ERRCODE = '42501';
  END IF;
  IF v_provider IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.member_pay_links WHERE user_id = v_actor AND provider = v_provider
  ) THEN
    RAISE EXCEPTION 'Add that way to be paid before making it your favourite' USING ERRCODE = '22023';
  END IF;
  UPDATE public.member_pay_links SET preferred = false
    WHERE user_id = v_actor AND preferred AND provider IS DISTINCT FROM v_provider;
  IF v_provider IS NOT NULL THEN
    UPDATE public.member_pay_links SET preferred = true
      WHERE user_id = v_actor AND provider = v_provider AND NOT preferred;
  END IF;
  RETURN commune_private.pay_links_for(v_actor);
END;
$$;


--
-- Name: set_recurring_bill_archived(uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_recurring_bill_archived(p_id uuid, p_archived boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_bill public.recurring_bills%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.communes co JOIN public.recurring_bills b ON b.commune_id = co.id WHERE b.id = p_id FOR UPDATE OF co;
  SELECT * INTO v_bill FROM public.recurring_bills WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR NOT public.is_commune_member(v_bill.commune_id)
     OR (v_actor IS DISTINCT FROM v_bill.created_by AND v_actor IS DISTINCT FROM v_bill.paid_by_user_id
       AND NOT public.is_commune_admin(v_bill.commune_id)) THEN
    RAISE EXCEPTION 'Only the person who added this bill, its payer or an admin can archive or restore it' USING ERRCODE = '42501';
  END IF;
  IF p_archived IS NULL THEN
    RAISE EXCEPTION 'Choose archive or restore' USING ERRCODE = '22023';
  END IF;
  IF (v_bill.archived_at IS NOT NULL) = p_archived THEN
    RETURN commune_private.recurring_bill_result(p_id, true);
  END IF;
  PERFORM set_config('commune.occurrence_event', 'on', true);
  UPDATE public.recurring_bills SET archived_at = CASE WHEN p_archived THEN now() END,
      paused = paused OR p_archived, updated_at = now()
    WHERE id = p_id;
  PERFORM set_config('commune.occurrence_event', 'off', true);
  INSERT INTO public.commune_events (commune_id, actor_id, kind, entity_id, title, description, details)
    VALUES (v_bill.commune_id, v_actor, 'recurring', p_id, v_bill.title, CASE WHEN p_archived THEN 'Archived' ELSE 'Restored, still paused' END,
      jsonb_build_object('before', jsonb_build_object('paused', v_bill.paused, 'archived', v_bill.archived_at IS NOT NULL),
        'after', jsonb_build_object('paused', v_bill.paused OR p_archived, 'archived', p_archived)));
  RETURN commune_private.recurring_bill_result(p_id, false);
END;
$$;


--
-- Name: set_recurring_bill_paused(uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_recurring_bill_paused(p_id uuid, p_paused boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_bill public.recurring_bills%ROWTYPE;
  v_left text[];
BEGIN
  PERFORM 1 FROM public.communes co JOIN public.recurring_bills b ON b.commune_id = co.id WHERE b.id = p_id FOR UPDATE OF co;
  SELECT * INTO v_bill FROM public.recurring_bills WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR NOT public.is_commune_member(v_bill.commune_id)
     OR (v_actor IS DISTINCT FROM v_bill.created_by AND v_actor IS DISTINCT FROM v_bill.paid_by_user_id
       AND NOT public.is_commune_admin(v_bill.commune_id)) THEN
    RAISE EXCEPTION 'Only the person who added this bill, its payer or an admin can pause or resume it' USING ERRCODE = '42501';
  END IF;
  IF p_paused IS NULL THEN
    RAISE EXCEPTION 'Choose pause or resume' USING ERRCODE = '22023';
  END IF;
  IF v_bill.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'This bill is archived. Restore it first.' USING ERRCODE = 'P0001';
  END IF;
  IF v_bill.paused = p_paused THEN
    RETURN commune_private.recurring_bill_result(p_id, true);
  END IF;
  IF NOT p_paused THEN
    v_left := commune_private.recurring_departed_names(v_bill.commune_id, v_bill.paid_by_user_id, v_bill.shares);
    IF cardinality(v_left) > 0 THEN
      RAISE EXCEPTION '% % left the commune. Update the payer and split before resuming this bill.',
        CASE WHEN cardinality(v_left) = 1 THEN v_left[1]
          ELSE array_to_string(v_left[1:cardinality(v_left) - 1], ', ') || ' and ' || v_left[cardinality(v_left)] END,
        CASE WHEN cardinality(v_left) = 1 THEN 'has' ELSE 'have' END USING ERRCODE = 'P0001';
    END IF;
  END IF;
  -- This command writes its own history line instead of a generic "Updated".
  PERFORM set_config('commune.occurrence_event', 'on', true);
  UPDATE public.recurring_bills SET paused = p_paused, updated_at = now() WHERE id = p_id;
  PERFORM set_config('commune.occurrence_event', 'off', true);
  INSERT INTO public.commune_events (commune_id, actor_id, kind, entity_id, title, description, details)
    VALUES (v_bill.commune_id, v_actor, 'recurring', p_id, v_bill.title, CASE WHEN p_paused THEN 'Paused' ELSE 'Resumed' END,
      jsonb_build_object('before', jsonb_build_object('paused', v_bill.paused), 'after', jsonb_build_object('paused', p_paused)));
  RETURN commune_private.recurring_bill_result(p_id, false);
END;
$$;


--
-- Name: skip_recurring_period(uuid, date, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.skip_recurring_period(p_id uuid, p_expected_due_on date, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_bill public.recurring_bills%ROWTYPE;
  v_done public.recurring_bill_occurrences%ROWTYPE;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_opens date;
BEGIN
  PERFORM 1 FROM public.communes co JOIN public.recurring_bills b ON b.commune_id = co.id WHERE b.id = p_id FOR UPDATE OF co;
  SELECT * INTO v_bill FROM public.recurring_bills WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR NOT public.is_commune_member(v_bill.commune_id) OR
     (v_bill.paid_by_user_id <> v_actor AND NOT public.is_commune_admin(v_bill.commune_id)) THEN
    RAISE EXCEPTION 'Only the payer or an admin can skip this bill' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_done FROM public.recurring_bill_occurrences WHERE bill_id = p_id AND due_on = p_expected_due_on;
  IF FOUND THEN
    IF v_done.status = 'skipped' THEN
      RETURN commune_private.recurring_period_result(p_id, p_expected_due_on, true);
    END IF;
    RAISE EXCEPTION 'This period was already recorded. Void its expense instead if it was a mistake.' USING ERRCODE = 'P0001';
  END IF;
  IF v_bill.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'This bill is archived. Restore and resume it before skipping a period.' USING ERRCODE = 'P0001';
  END IF;
  IF v_bill.next_due_on IS DISTINCT FROM p_expected_due_on OR v_bill.paused THEN
    RAISE EXCEPTION 'This period has moved on or the bill is paused. Refresh the schedule.' USING ERRCODE = 'P0001';
  END IF;
  v_opens := CASE v_bill.frequency WHEN 'weekly' THEN v_bill.next_due_on - 7
    ELSE (v_bill.next_due_on - interval '1 month')::date END;
  IF v_opens > current_date + 1 THEN
    RAISE EXCEPTION 'It is too early to skip the % period. You can skip it from %.',
      to_char(v_bill.next_due_on, 'FMDD Mon YYYY'), to_char(v_opens, 'FMDD Mon YYYY') USING ERRCODE = 'P0001';
  END IF;
  IF length(v_reason) NOT BETWEEN 3 AND 240 THEN
    RAISE EXCEPTION 'Say why this period is skipped (3 to 240 characters)' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) FROM public.recurring_bill_occurrences o
      WHERE o.bill_id = p_id AND o.status = 'skipped' AND o.acted_at > now() - interval '1 day') >= 12 THEN
    RAISE EXCEPTION 'This bill has had 12 periods skipped in the last day. To move it on further, edit its next due date.'
      USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.recurring_bill_occurrences (bill_id, due_on, expense_id, status, actor_id, acted_at, note)
    VALUES (p_id, v_bill.next_due_on, NULL, 'skipped', v_actor, clock_timestamp(), v_reason);
  PERFORM set_config('commune.occurrence_event', 'on', true);
  UPDATE public.recurring_bills SET next_due_on = commune_private.recurring_next_due(frequency, next_due_on, anchor_day), updated_at = now()
    WHERE id = p_id;
  PERFORM set_config('commune.occurrence_event', 'off', true);
  INSERT INTO public.commune_events (commune_id, actor_id, kind, entity_id, title, description)
    VALUES (v_bill.commune_id, v_actor, 'recurring', p_id, v_bill.title,
      left('Skipped ' || to_char(v_bill.next_due_on, 'FMDD Mon') || ': ' || v_reason, 240));
  RETURN commune_private.recurring_period_result(p_id, p_expected_due_on, false);
END;
$$;


--
-- Name: start_operator(text, text, text, text, text, uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.start_operator(p_name text, p_kind text, p_company_number text, p_redress_scheme text, p_redress_number text, p_document_id uuid, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_company text := nullif(upper(regexp_replace(coalesce(p_company_number, ''), '\s', '', 'g')), '');
  v_redress text := nullif(btrim(coalesce(p_redress_number, '')), '');
  v_result jsonb := commune_private.operator_command(p_request_id, 'start');
  v_old commune_private.operators;
  v_id uuid;
BEGIN
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF commune_private.verified_email(v_actor) IS NULL THEN
    RAISE EXCEPTION 'Confirm your email address first' USING ERRCODE = '42501';
  END IF;
  IF length(v_name) NOT BETWEEN 2 AND 60 OR v_name ~ '[[:cntrl:]]' OR commune_private.looks_like_contact(v_name) THEN
    RAISE EXCEPTION 'Enter a name residents will know, up to 60 characters' USING ERRCODE = '22023';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('agent', 'landlord', 'company') THEN
    RAISE EXCEPTION 'Say whether you''re a letting agent, a landlord or a company' USING ERRCODE = '22023';
  END IF;
  IF p_kind IN ('agent', 'company') AND (v_company IS NULL OR v_company !~ '^[A-Z0-9]{8}$') THEN
    RAISE EXCEPTION 'A company number has 8 characters' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'agent' AND (p_redress_scheme IS NULL OR p_redress_scheme NOT IN ('tpo', 'prs') OR v_redress IS NULL OR length(v_redress) NOT BETWEEN 3 AND 20) THEN
    RAISE EXCEPTION 'Enter your redress scheme and membership number' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'landlord' AND p_document_id IS NULL THEN
    RAISE EXCEPTION 'Add something with your name and one of your properties on it' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('operator-person:' || v_actor, 0));
  SELECT o.* INTO v_old FROM commune_private.operator_staff s JOIN commune_private.operators o ON o.id = s.operator_id
    WHERE s.user_id = v_actor AND s.active FOR UPDATE OF o;
  IF v_old.id IS NOT NULL AND v_old.status <> 'refused' THEN
    RAISE EXCEPTION 'This account already belongs to %.', v_old.name USING ERRCODE = 'P0001';
  END IF;
  IF p_kind = 'landlord' THEN PERFORM commune_private.use_home_file(p_document_id, 'document'); END IF;
  IF v_old.id IS NOT NULL THEN
    PERFORM commune_private.operator_for(ARRAY['owner']);
    UPDATE commune_private.operators SET name = v_name, kind = p_kind, status = 'checking', version = version + 1,
      company_number = CASE WHEN p_kind <> 'landlord' THEN v_company END, redress_scheme = CASE WHEN p_kind = 'agent' THEN p_redress_scheme END,
      redress_number = CASE WHEN p_kind = 'agent' THEN v_redress END, document_id = CASE WHEN p_kind = 'landlord' THEN p_document_id END,
      decided_by = NULL, decided_at = NULL, decision_note = NULL
      WHERE id = v_old.id RETURNING id INTO v_id;
  ELSE
    INSERT INTO commune_private.operators (name, kind, company_number, redress_scheme, redress_number, document_id, created_by)
      VALUES (v_name, p_kind, CASE WHEN p_kind <> 'landlord' THEN v_company END, CASE WHEN p_kind = 'agent' THEN p_redress_scheme END,
        CASE WHEN p_kind = 'agent' THEN v_redress END, CASE WHEN p_kind = 'landlord' THEN p_document_id END, v_actor)
      RETURNING id INTO v_id;
    INSERT INTO commune_private.operator_staff (operator_id, user_id, role) VALUES (v_id, v_actor, 'owner');
  END IF;
  PERFORM commune_private.operator_note(v_id, v_actor, 'sent_for_checking');
  INSERT INTO commune_private.operator_emails (kind, operator_id, user_id, queued_by) SELECT 'check_waiting', v_id, a.user_id, v_actor FROM commune_private.approvers a;
  RETURN commune_private.operator_answer(p_request_id, 'start', jsonb_build_object('id', v_id));
END;
$_$;


--
-- Name: undo_operation_occurrence(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.undo_operation_occurrence(p_occurrence_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_commune_id uuid;
  v_op public.commune_operations%ROWTYPE;
  v_occurrence public.operation_occurrences%ROWTYPE;
BEGIN
  -- The commune first, then the task, then the occurrence, as in
  -- update_operation.
  SELECT o.commune_id INTO v_commune_id FROM public.commune_operations o
    JOIN public.operation_occurrences h ON h.operation_id = o.id WHERE h.id = p_occurrence_id;
  PERFORM 1 FROM public.communes WHERE id = v_commune_id FOR UPDATE;
  SELECT o.* INTO v_op FROM public.commune_operations o
    JOIN public.operation_occurrences h ON h.operation_id = o.id WHERE h.id = p_occurrence_id FOR UPDATE OF o;
  SELECT * INTO v_occurrence FROM public.operation_occurrences WHERE id = p_occurrence_id FOR UPDATE;
  IF v_op.id IS NULL OR v_occurrence.id IS NULL OR NOT public.is_commune_member(v_op.commune_id) THEN
    RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501';
  END IF;
  IF v_occurrence.undone_at IS NOT NULL THEN
    RETURN commune_private.occurrence_result(v_occurrence.id, true, v_op.id);
  END IF;
  IF v_op.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'This task has been removed' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.operation_occurrences later WHERE later.operation_id = v_op.id
      AND later.undone_at IS NULL AND later.id <> v_occurrence.id AND later.acted_at >= v_occurrence.acted_at)
     OR v_op.date <> v_occurrence.next_date
     OR v_op.assignee_id IS DISTINCT FROM v_occurrence.next_assignee_id
     OR (v_op.assignee_id IS NULL AND v_op.assignee IS DISTINCT FROM v_occurrence.next_assignee)
     OR v_op.turn_owner_id IS DISTINCT FROM v_occurrence.next_turn_owner_id
     OR v_op.status <> v_occurrence.next_status OR v_op.last_done IS DISTINCT FROM v_occurrence.next_last_done THEN
    RAISE EXCEPTION 'This task has changed since then, so it can no longer be undone. Edit the task instead.' USING ERRCODE = 'P0001';
  END IF;
  -- Someone being handed back a task must still be a member.
  IF v_occurrence.prev_assignee_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.commune_members m
      WHERE m.commune_id = v_op.commune_id AND m.user_id = v_occurrence.prev_assignee_id AND m.active) THEN
    RAISE EXCEPTION 'The person who had this task has left, so it can no longer be undone. Edit the task instead.' USING ERRCODE = 'P0001';
  END IF;
  PERFORM set_config('commune.occurrence_event', 'on', true);
  UPDATE public.commune_operations SET date = v_occurrence.prev_date, assignee = v_occurrence.prev_assignee,
    assignee_id = v_occurrence.prev_assignee_id, turn_owner_id = v_occurrence.prev_turn_owner_id,
    status = v_occurrence.prev_status, last_done = v_occurrence.prev_last_done, updated_at = now() WHERE id = v_op.id;
  PERFORM set_config('commune.occurrence_event', 'off', true);
  UPDATE public.operation_occurrences SET undone_at = now(), undone_by = v_actor WHERE id = v_occurrence.id;
  INSERT INTO public.commune_events (commune_id, actor_id, kind, entity_id, title, description)
    VALUES (v_op.commune_id, v_actor, 'operations', v_op.id, v_op.title,
      CASE v_occurrence.action WHEN 'completed' THEN 'Completion undone' WHEN 'skipped' THEN 'Skip undone'
        WHEN 'handed_over' THEN 'Handover undone' ELSE 'Reopening undone' END);
  RETURN commune_private.occurrence_result(v_occurrence.id, false, v_op.id);
END;
$$;


--
-- Name: update_commune_details(uuid, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_commune_details(p_commune_id uuid, p_name text, p_kind text, p_currency text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_currency text;
BEGIN
  IF NOT public.is_commune_admin(p_commune_id) THEN
    RAISE EXCEPTION 'Only a commune admin can change its settings'
      USING ERRCODE = '42501';
  END IF;
  IF length(btrim(coalesce(p_name, ''))) NOT BETWEEN 1 AND 48
     OR p_kind NOT IN ('household', 'workspace', 'trip')
     OR p_currency NOT IN ('GBP', 'USD', 'EUR') THEN
    RAISE EXCEPTION 'Invalid commune details' USING ERRCODE = '22023';
  END IF;

  SELECT currency INTO v_currency FROM public.communes
    WHERE id = p_commune_id FOR UPDATE;
  IF v_currency IS NULL THEN
    RAISE EXCEPTION 'Commune not found' USING ERRCODE = '22023';
  END IF;
  IF btrim(p_name) IS DISTINCT FROM (SELECT c.name FROM public.communes c WHERE c.id = p_commune_id)
     AND commune_private.looks_like_contact(p_name) THEN
    RAISE EXCEPTION 'Commune names can''t include links, email addresses or phone numbers.'
      USING ERRCODE = '22023';
  END IF;
  IF p_currency <> v_currency AND cardinality(commune_private.currency_locked_by(p_commune_id)) > 0 THEN
    RAISE EXCEPTION 'The currency cannot change once this commune has an expense, fund, recurring bill or exact split template, even a voided or archived one'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.communes
    SET name = btrim(p_name), kind = p_kind, currency = p_currency,
      address = CASE WHEN p_kind = 'trip' THEN '' ELSE address END,
      destination = CASE WHEN p_kind = 'trip' THEN destination ELSE '' END,
      stay_name = CASE WHEN p_kind = 'trip' THEN stay_name ELSE '' END,
      stay_address = CASE WHEN p_kind = 'trip' THEN stay_address ELSE '' END
    WHERE id = p_commune_id;
END;
$$;


--
-- Name: update_commune_location(uuid, text, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_commune_location(p_commune_id uuid, p_address text DEFAULT NULL::text, p_destination text DEFAULT NULL::text, p_stay_name text DEFAULT NULL::text, p_stay_address text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_kind text;
  v_address text;
  v_destination text;
  v_stay_name text;
  v_stay_address text;
BEGIN
  IF NOT public.is_commune_admin(p_commune_id) THEN
    RAISE EXCEPTION 'Only a commune admin can change its location'
      USING ERRCODE = '42501';
  END IF;

  SELECT kind, address, destination, stay_name, stay_address
    INTO v_kind, v_address, v_destination, v_stay_name, v_stay_address
    FROM public.communes WHERE id = p_commune_id FOR UPDATE;
  IF v_kind IS NULL THEN
    RAISE EXCEPTION 'Commune not found' USING ERRCODE = '22023';
  END IF;
  v_address := btrim(coalesce(p_address, v_address));
  v_destination := btrim(coalesce(p_destination, v_destination));
  v_stay_name := btrim(coalesce(p_stay_name, v_stay_name));
  v_stay_address := btrim(coalesce(p_stay_address, v_stay_address));

  IF length(v_address) > 160 OR length(v_destination) > 80
     OR length(v_stay_name) > 80 OR length(v_stay_address) > 160
     OR (v_kind = 'trip' AND v_address <> '')
     OR (v_kind <> 'trip' AND
       (v_destination <> '' OR v_stay_name <> '' OR v_stay_address <> '')) THEN
    RAISE EXCEPTION 'Invalid commune location' USING ERRCODE = '22023';
  END IF;

  UPDATE public.communes SET address = v_address,
    destination = v_destination, stay_name = v_stay_name,
    stay_address = v_stay_address WHERE id = p_commune_id;
END;
$$;


--
-- Name: update_commune_with_location(uuid, text, text, text, text, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_commune_with_location(p_commune_id uuid, p_name text, p_kind text, p_currency text, p_address text, p_destination text, p_stay_name text, p_stay_address text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  PERFORM public.update_commune_details(
    p_commune_id, p_name, p_kind, p_currency
  );
  PERFORM public.update_commune_location(
    p_commune_id, p_address, p_destination, p_stay_name, p_stay_address
  );
END;
$$;


--
-- Name: update_fund(uuid, text, bigint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_fund(p_fund_id uuid, p_name text, p_target_minor bigint DEFAULT NULL::bigint) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_commune uuid;
BEGIN
  PERFORM commune_private.lock_fund_membership(p_fund_id);
  SELECT commune_id INTO v_commune FROM public.funds WHERE id = p_fund_id FOR UPDATE;
  IF NOT public.is_commune_admin(v_commune) THEN RAISE EXCEPTION 'Only an admin can edit a fund' USING ERRCODE = '42501'; END IF;
  IF length(btrim(coalesce(p_name, ''))) NOT BETWEEN 1 AND 80 OR (p_target_minor IS NOT NULL AND p_target_minor NOT BETWEEN 1 AND 1000000000000) THEN
    RAISE EXCEPTION 'Invalid fund details' USING ERRCODE = '22023'; END IF;
  UPDATE public.funds SET name = btrim(p_name), target_minor = p_target_minor WHERE id = p_fund_id;
END;
$$;


--
-- Name: update_fund_pledge(uuid, bigint, date, boolean, bigint, date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_fund_pledge(p_commitment_id uuid, p_amount_minor bigint, p_due_on date, p_cancel boolean DEFAULT false, p_expected_amount_minor bigint DEFAULT NULL::bigint, p_expected_due_on date DEFAULT NULL::date) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_row public.fund_commitments%ROWTYPE; v_commune uuid; v_archived timestamptz; v_paid bigint;
  v_currency text; v_changes text[] := ARRAY[]::text[];
BEGIN
  -- Match fund -> pledge lock order used by pledge/archive/contribution.
  PERFORM commune_private.lock_fund_membership((SELECT fund_id FROM public.fund_commitments WHERE id=p_commitment_id));
  SELECT f.commune_id, f.archived_at INTO v_commune, v_archived FROM public.funds f
    JOIN public.fund_commitments c ON c.fund_id = f.id WHERE c.id = p_commitment_id FOR UPDATE OF f;
  SELECT * INTO v_row FROM public.fund_commitments WHERE id = p_commitment_id FOR UPDATE;
  IF v_row.id IS NULL OR NOT public.is_commune_member(v_commune) OR
    (v_row.user_id <> v_actor AND NOT public.is_commune_admin(v_commune)) THEN
    RAISE EXCEPTION 'Only the pledger or an admin can change this pledge' USING ERRCODE = '42501'; END IF;
  IF (p_expected_amount_minor IS NOT NULL AND p_expected_amount_minor IS DISTINCT FROM v_row.amount_minor)
     OR (p_expected_due_on IS NOT NULL AND p_expected_due_on IS DISTINCT FROM v_row.due_on)
     OR (p_cancel IS NOT TRUE AND v_row.cancelled_at IS NOT NULL
       AND (p_expected_amount_minor IS NOT NULL OR p_expected_due_on IS NOT NULL)) THEN
    RAISE EXCEPTION 'This pledge changed while you were editing. Nothing was saved. Check it again.' USING ERRCODE = 'P0001';
  END IF;
  SELECT coalesce(sum(amount_minor),0) INTO v_paid FROM public.fund_contributions WHERE commitment_id = p_commitment_id AND voided_at IS NULL;
  IF p_cancel IS TRUE THEN
    IF v_paid > 0 THEN RAISE EXCEPTION 'A contributed pledge cannot be cancelled; change its total or correct the contribution first' USING ERRCODE = 'P0001'; END IF;
    -- Cancelling again (a retry, a second tab) changes nothing and tells no one twice.
    IF v_row.cancelled_at IS NOT NULL THEN RETURN; END IF;
    UPDATE public.fund_commitments SET cancelled_at = now() WHERE id = p_commitment_id;
    PERFORM commune_private.notify_pledge(v_commune, v_row.user_id, 'pledge_cancelled', p_commitment_id, v_actor, v_row.amount_minor, NULL);
  ELSE
    IF v_archived IS NOT NULL OR v_row.cancelled_at IS NOT NULL OR p_amount_minor IS NULL OR p_amount_minor NOT BETWEEN 1 AND 1000000000000 OR p_amount_minor < v_paid OR p_due_on IS NULL THEN
      RAISE EXCEPTION 'Pledge must cover recorded contributions and belong to an active fund' USING ERRCODE = '22023'; END IF;
    IF v_row.user_id <> v_actor AND (p_amount_minor > v_row.amount_minor OR p_due_on < v_row.due_on) THEN
      RAISE EXCEPTION 'Only the person who made this pledge can raise it or bring its due date forward' USING ERRCODE = '42501'; END IF;
    UPDATE public.fund_commitments SET amount_minor = p_amount_minor, due_on = p_due_on WHERE id = p_commitment_id;
    IF v_row.user_id <> v_actor THEN
      SELECT currency INTO v_currency FROM public.communes WHERE id = v_commune;
      IF p_amount_minor <> v_row.amount_minor THEN
        v_changes := v_changes || format('Lowered from %s to %s.', commune_private.format_money(v_row.amount_minor, v_currency),
          commune_private.format_money(p_amount_minor, v_currency));
      END IF;
      IF p_due_on <> v_row.due_on THEN
        v_changes := v_changes || format('Due date moved from %s to %s.', to_char(v_row.due_on, 'FMDD Mon YYYY'),
          to_char(p_due_on, 'FMDD Mon YYYY'));
      END IF;
      IF cardinality(v_changes) > 0 THEN
        PERFORM commune_private.notify_pledge(v_commune, v_row.user_id, 'pledge_changed', p_commitment_id, v_actor,
          p_amount_minor, array_to_string(v_changes, ' '));
      END IF;
    END IF;
  END IF;
END;
$$;


--
-- Name: update_note(uuid, integer, text, text, text, text, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_note(p_note_id uuid, p_expected_version integer, p_title text, p_pill text, p_kicker text, p_lede text, p_body text, p_facts jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_note public.commune_notes%ROWTYPE;
  v_card jsonb;
  v_new public.commune_notes%ROWTYPE;
  v_version integer;
BEGIN
  SELECT * INTO v_note FROM public.commune_notes WHERE id = p_note_id FOR UPDATE;
  IF v_note.id IS NULL OR NOT public.is_commune_member(v_note.commune_id) THEN
    RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501';
  END IF;
  IF p_expected_version IS NULL THEN
    RAISE EXCEPTION 'Say which version of the note this change is based on' USING ERRCODE = '22023';
  END IF;
  v_card := commune_private.note_content(p_title, p_pill, p_kicker, p_lede, p_body, p_facts);
  IF v_note.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'This note has been removed' USING ERRCODE = 'P0001';
  END IF;
  -- Saving what is already there changes nothing. A retry of a save that
  -- went through is then not mistaken for someone else's change.
  IF v_card = jsonb_build_object('title', v_note.title, 'pill', v_note.pill, 'kicker', v_note.kicker,
      'lede', v_note.lede, 'body', v_note.body, 'facts', v_note.facts) THEN
    RETURN jsonb_build_object('id', v_note.id, 'version', v_note.version, 'duplicate', true);
  END IF;
  IF p_expected_version <> v_note.version THEN
    RAISE EXCEPTION 'This note was changed by someone else. Review the latest version before saving your changes.'
      USING ERRCODE = 'P0001';
  END IF;
  v_new := jsonb_populate_record(NULL::public.commune_notes, v_card);
  UPDATE public.commune_notes SET title = v_new.title, pill = v_new.pill, kicker = v_new.kicker, lede = v_new.lede,
      body = v_new.body, facts = v_new.facts
    WHERE id = p_note_id RETURNING version INTO v_version;
  INSERT INTO public.commune_events (commune_id, actor_id, kind, entity_id, title, description)
    VALUES (v_note.commune_id, v_actor, 'notes', v_note.id, v_new.title, 'Updated');
  RETURN jsonb_build_object('id', v_note.id, 'version', v_version, 'duplicate', false);
END;
$$;


--
-- Name: update_operation(uuid, integer, text, text, text, date, time without time zone, boolean, text, jsonb, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_operation(p_operation_id uuid, p_expected_version integer, p_kind text, p_category text, p_title text, p_date date, p_time time without time zone, p_all_day boolean, p_assignee_id text, p_rotation_ids jsonb, p_repeat text, p_notes text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_commune_id uuid;
  v_op public.commune_operations%ROWTYPE;
  v_item jsonb;
  v_new public.commune_operations%ROWTYPE;
  v_version integer;
BEGIN
  -- The commune first, then the task: the order a member leaving takes them
  -- in (manage_commune_member, then reassign_departed_member). The other
  -- order lets the two wait on each other until one fails as a deadlock.
  SELECT commune_id INTO v_commune_id FROM public.commune_operations WHERE id = p_operation_id;
  PERFORM 1 FROM public.communes WHERE id = v_commune_id FOR UPDATE;
  SELECT * INTO v_op FROM public.commune_operations WHERE id = p_operation_id FOR UPDATE;
  IF v_op.id IS NULL OR NOT public.is_commune_member(v_op.commune_id) THEN
    RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501';
  END IF;
  IF p_expected_version IS NULL THEN
    RAISE EXCEPTION 'Say which version of the task this change is based on' USING ERRCODE = '22023';
  END IF;
  v_item := commune_private.operation_content(p_kind, p_category, p_title, p_date, p_time, p_all_day,
    p_assignee_id, p_rotation_ids, p_repeat, p_notes);
  IF v_op.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'This % has been removed', v_op.kind USING ERRCODE = 'P0001';
  END IF;
  -- Saving what is already there changes nothing, so a retry of a save that
  -- went through is not mistaken for someone else's change. A name kept from
  -- before member ids (0020) is cleared by any save.
  IF v_item = jsonb_build_object('kind', v_op.kind, 'category', v_op.category, 'title', v_op.title, 'date', v_op.date,
      'time', v_op.time, 'all_day', v_op.all_day, 'assignee_id', v_op.assignee_id, 'rotation_ids', v_op.rotation_ids,
      'repeat', v_op.repeat, 'notes', v_op.notes)
     AND (v_op.assignee_id IS NOT NULL OR v_op.assignee IS NULL)
     AND (v_op.rotation_ids IS NOT NULL OR v_op.rotation IS NULL) THEN
    RETURN jsonb_build_object('id', v_op.id, 'version', v_op.version, 'duplicate', true);
  END IF;
  IF p_expected_version <> v_op.version THEN
    RAISE EXCEPTION 'This % was changed by someone else. Review the latest version before saving your changes.', v_op.kind
      USING ERRCODE = 'P0001';
  END IF;
  v_new := jsonb_populate_record(NULL::public.commune_operations, v_item);
  -- The operation_people trigger checks the people, copies their names and
  -- ends a cover when they change; operation_anchor resets the monthly day.
  UPDATE public.commune_operations SET kind = v_new.kind, category = v_new.category, title = v_new.title,
      date = v_new.date, time = v_new.time, all_day = v_new.all_day,
      assignee = NULL, assignee_id = v_new.assignee_id, rotation = NULL, rotation_ids = v_new.rotation_ids,
      repeat = v_new.repeat, notes = v_new.notes, updated_at = now()
    WHERE id = p_operation_id RETURNING version INTO v_version;
  INSERT INTO public.commune_events (commune_id, actor_id, kind, entity_id, title, description)
    VALUES (v_op.commune_id, v_actor, 'operations', v_op.id, v_new.title, 'Updated');
  RETURN jsonb_build_object('id', v_op.id, 'version', v_version, 'duplicate', false);
END;
$$;


--
-- Name: valid_note_facts(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.valid_note_facts(p_facts jsonb) RETURNS boolean
    LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  v_fact jsonb;
  v_part jsonb;
BEGIN
  IF p_facts IS NULL OR jsonb_typeof(p_facts) <> 'array' THEN
    RETURN false;
  END IF;
  IF jsonb_array_length(p_facts) > 30 THEN
    RETURN false;
  END IF;
  FOR v_fact IN SELECT value FROM jsonb_array_elements(p_facts) LOOP
    IF jsonb_typeof(v_fact) <> 'array' THEN
      RETURN false;
    END IF;
    IF jsonb_array_length(v_fact) <> 2 THEN
      RETURN false;
    END IF;
    FOR v_part IN SELECT value FROM jsonb_array_elements(v_fact) LOOP
      IF jsonb_typeof(v_part) <> 'string'
         OR length(v_part #>> '{}') > 120 THEN
        RETURN false;
      END IF;
    END LOOP;
  END LOOP;
  RETURN true;
END;
$$;


--
-- Name: valid_operation_last_done(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.valid_operation_last_done(p_last_done jsonb) RETURNS boolean
    LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE
  v_date text;
  v_year integer;
  v_month integer;
  v_day integer;
  v_days_in_month integer;
BEGIN
  IF p_last_done IS NULL THEN
    RETURN true;
  END IF;
  IF jsonb_typeof(p_last_done) <> 'object'
     OR jsonb_typeof(p_last_done->'by') IS DISTINCT FROM 'string'
     OR jsonb_typeof(p_last_done->'date') IS DISTINCT FROM 'string'
     OR length(btrim(p_last_done->>'by')) NOT BETWEEN 1 AND 80 THEN
    RETURN false;
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_last_done) AS field(key)
    WHERE field.key NOT IN ('by', 'date', 'markedBy', 'covering')
  ) THEN
    RETURN false;
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_each(p_last_done) AS field(key, value)
    WHERE field.key IN ('markedBy', 'covering')
      AND (jsonb_typeof(field.value) <> 'string' OR length(btrim(field.value #>> '{}')) NOT BETWEEN 1 AND 80)
  ) THEN
    RETURN false;
  END IF;
  v_date := p_last_done->>'date';
  IF v_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
    RETURN false;
  END IF;
  v_year := substring(v_date, 1, 4)::integer;
  v_month := substring(v_date, 6, 2)::integer;
  v_day := substring(v_date, 9, 2)::integer;
  IF v_year = 0 OR v_month NOT BETWEEN 1 AND 12 OR v_day < 1 THEN
    RETURN false;
  END IF;
  v_days_in_month := CASE
    WHEN v_month IN (4, 6, 9, 11) THEN 30
    WHEN v_month = 2 THEN CASE
      WHEN mod(v_year, 400) = 0 OR
        (mod(v_year, 4) = 0 AND mod(v_year, 100) <> 0) THEN 29
      ELSE 28 END
    ELSE 31 END;
  RETURN v_day <= v_days_in_month;
END;
$_$;


--
-- Name: valid_operation_member_ids(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.valid_operation_member_ids(p_ids jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT p_ids IS NULL OR (jsonb_typeof(p_ids) = 'array' AND jsonb_array_length(p_ids) BETWEEN 1 AND 50
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_ids) e
      WHERE jsonb_typeof(e.value) <> 'string' OR length(e.value #>> '{}') NOT BETWEEN 1 AND 128)
    AND (SELECT count(DISTINCT e.value) FROM jsonb_array_elements(p_ids) e) = jsonb_array_length(p_ids));
$$;


--
-- Name: valid_operation_rotation(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.valid_operation_rotation(p_rotation jsonb) RETURNS boolean
    LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  v_member jsonb;
BEGIN
  IF p_rotation IS NULL THEN
    RETURN true;
  END IF;
  IF jsonb_typeof(p_rotation) <> 'array' THEN
    RETURN false;
  END IF;
  IF jsonb_array_length(p_rotation) > 50 THEN
    RETURN false;
  END IF;
  FOR v_member IN SELECT value FROM jsonb_array_elements(p_rotation) LOOP
    IF jsonb_typeof(v_member) <> 'string'
       OR length(v_member #>> '{}') > 80 THEN
      RETURN false;
    END IF;
  END LOOP;
  RETURN true;
END;
$$;


--
-- Name: void_expense(uuid, integer, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.void_expense(p_expense_id uuid, p_expected_version integer, p_reason text, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_expense public.expenses%ROWTYPE;
  v_replay public.expense_revisions%ROWTYPE;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_before jsonb; v_member record;
BEGIN
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'A request id is required to void an expense' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.communes co JOIN public.expenses e ON e.commune_id = co.id
    WHERE e.id = p_expense_id FOR UPDATE OF co;
  SELECT * INTO v_expense FROM public.expenses WHERE id = p_expense_id FOR UPDATE;
  IF v_expense.id IS NULL OR NOT public.is_commune_member(v_expense.commune_id)
     OR (v_actor IS DISTINCT FROM v_expense.paid_by_user_id AND NOT public.is_commune_admin(v_expense.commune_id)) THEN
    RAISE EXCEPTION 'Only the bill payer or an admin can void this expense' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_replay FROM public.expense_revisions WHERE actor_id = v_actor AND request_id = p_request_id;
  IF FOUND THEN
    IF v_replay.expense_id <> p_expense_id OR v_replay.action <> 'voided' OR v_replay.reason <> v_reason THEN
      RAISE EXCEPTION 'This request was already used for a different change' USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object('version', v_replay.version, 'duplicate', true);
  END IF;
  IF v_expense.voided_at IS NOT NULL THEN
    RAISE EXCEPTION 'This expense was already voided' USING ERRCODE = 'P0001';
  END IF;
  IF p_expected_version IS DISTINCT FROM v_expense.version THEN
    RAISE EXCEPTION 'This expense was changed by someone else. Review the latest version before voiding it.' USING ERRCODE = 'P0001';
  END IF;
  IF length(v_reason) NOT BETWEEN 3 AND 240 THEN
    RAISE EXCEPTION 'Give a reason for voiding this expense (3 to 240 characters)' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.expense_share_receipts r JOIN public.expense_shares s ON s.id = r.share_id
    WHERE s.expense_id = p_expense_id AND r.reversed_at IS NULL
      AND EXISTS (SELECT 1 FROM public.commune_members m WHERE m.commune_id = v_expense.commune_id AND m.user_id = s.user_id AND m.active)
      AND EXISTS (SELECT 1 FROM public.commune_members m WHERE m.commune_id = v_expense.commune_id AND m.user_id = v_expense.paid_by_user_id AND m.active)) THEN
    RAISE EXCEPTION 'Repayments are recorded on this expense. The bill payer needs to reverse them before it can be voided.' USING ERRCODE = 'P0001';
  END IF;
  -- send_reminder holds a share's row lock while it works. Taking the same
  -- locks here means a reminder either finished before this void (and its
  -- queued email is suppressed below) or waits and then sees the void.
  PERFORM 1 FROM public.expense_shares WHERE expense_id = p_expense_id ORDER BY id FOR UPDATE;
  -- Repayments that can no longer be reversed are closed with the void, so
  -- the record stays explained. No debt reopens: a voided bill never counts.
  UPDATE public.expense_share_receipts r SET reversed_at = now(), reversed_by = v_actor,
      reversal_reason = left('Expense voided: ' || v_reason, 240)
    FROM public.expense_shares s
    WHERE s.id = r.share_id AND s.expense_id = p_expense_id AND r.reversed_at IS NULL;
  PERFORM commune_private.project_share_settlement(s.id) FROM public.expense_shares s
    WHERE s.expense_id = p_expense_id AND s.user_id <> v_expense.paid_by_user_id;
  v_before := commune_private.expense_state(p_expense_id);
  UPDATE public.expenses SET voided_at = now(), voided_by = v_actor, void_reason = v_reason,
      version = version + 1, updated_at = now() WHERE id = p_expense_id;
  INSERT INTO public.expense_revisions (expense_id, version, action, actor_id, reason, before, after, request_id)
    VALUES (p_expense_id, v_expense.version + 1, 'voided', v_actor, v_reason, v_before,
      v_before || jsonb_build_object('voided', true), p_request_id);
  INSERT INTO public.commune_events (commune_id, actor_id, kind, entity_id, title, description, details)
    VALUES (v_expense.commune_id, v_actor, 'expenses', p_expense_id, v_expense.title, 'Expense voided',
      jsonb_build_object('version', v_expense.version + 1, 'reason', v_reason, 'before', v_before));
  -- A queued reminder email about a voided bill must not go out later.
  UPDATE public.reminder_email_outbox q SET status = 'suppressed', updated_at = now()
    FROM public.reminders r JOIN public.expense_shares s ON s.id = r.source_id
    WHERE q.reminder_id = r.id AND r.kind = 'nudge' AND s.expense_id = p_expense_id AND q.status IN ('pending', 'failed');
  FOR v_member IN
    SELECT s.user_id, s.amount_minor FROM public.expense_shares s WHERE s.expense_id = p_expense_id
    UNION SELECT v_expense.paid_by_user_id, NULL::bigint
      WHERE NOT EXISTS (SELECT 1 FROM public.expense_shares s WHERE s.expense_id = p_expense_id AND s.user_id = v_expense.paid_by_user_id)
  LOOP
    PERFORM commune_private.notify_ledger(v_expense.commune_id, v_member.user_id, 'expense_voided',
      p_expense_id, v_actor, v_member.amount_minor, v_reason);
  END LOOP;
  RETURN jsonb_build_object('version', v_expense.version + 1, 'duplicate', false);
END;
$$;


--
-- Name: void_fund_contribution(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.void_fund_contribution(p_contribution_id uuid, p_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_commune uuid; v_commitment uuid; v_archived timestamptz;
BEGIN
  PERFORM commune_private.lock_fund_membership((SELECT c.fund_id FROM public.fund_contributions fc JOIN public.fund_commitments c ON c.id=fc.commitment_id WHERE fc.id=p_contribution_id));
  SELECT f.commune_id,fc.commitment_id,f.archived_at INTO v_commune,v_commitment,v_archived FROM public.fund_contributions fc
    JOIN public.fund_commitments c ON c.id=fc.commitment_id JOIN public.funds f ON f.id=c.fund_id WHERE fc.id=p_contribution_id FOR UPDATE OF f;
  IF NOT public.is_commune_admin(v_commune) THEN RAISE EXCEPTION 'Only an admin can correct a contribution' USING ERRCODE = '42501'; END IF;
  IF v_archived IS NOT NULL OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 3 AND 240 THEN
    RAISE EXCEPTION 'Restore the fund and enter a correction reason (3 to 240 characters)' USING ERRCODE = '22023'; END IF;
  PERFORM 1 FROM public.fund_commitments WHERE id=v_commitment FOR UPDATE;
  -- A new debt cannot be reintroduced after the member has left.
  IF NOT EXISTS (SELECT 1 FROM public.fund_commitments c JOIN public.commune_members m ON m.user_id=c.user_id
    WHERE c.id=v_commitment AND m.commune_id=v_commune AND m.active) THEN
    RAISE EXCEPTION 'Cannot reopen an obligation for a former member' USING ERRCODE = 'P0001'; END IF;
  UPDATE public.fund_contributions SET voided_at=now(), voided_by=commune_private.data_api_user_id(),void_reason=btrim(p_reason)
    WHERE id=p_contribution_id AND voided_at IS NULL;
END;
$$;


--
-- Name: withdraw_admin_invite(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.withdraw_admin_invite(p_invite_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_actor text := commune_private.admin_actor(ARRAY[]::text[]);
BEGIN
  UPDATE commune_private.admin_invites SET status = 'withdrawn' WHERE id = p_invite_id AND status = 'open';
  IF NOT FOUND THEN RAISE EXCEPTION 'That invitation is no longer open' USING ERRCODE = 'P0001'; END IF;
  PERFORM commune_private.admin_note(v_actor, 'withdrew', 'invite:' || p_invite_id, NULL);
END;
$$;


--
-- Name: withdraw_operator_staff_invite(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.withdraw_operator_staff_invite(p_invite_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_operator commune_private.operators := commune_private.operator_for(ARRAY['owner']);
BEGIN
  UPDATE commune_private.operator_staff_invites SET status = 'withdrawn' WHERE id = p_invite_id AND operator_id = v_operator.id AND status = 'open';
  IF NOT FOUND THEN RAISE EXCEPTION 'That invitation is no longer open' USING ERRCODE = 'P0001'; END IF;
END;
$$;


--
-- Name: withdraw_share_payment_report(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.withdraw_share_payment_report(p_report_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_report public.expense_share_payment_reports%ROWTYPE;
  v_commune uuid;
BEGIN
  SELECT e.commune_id INTO v_commune FROM public.expense_share_payment_reports r
    JOIN public.expense_shares s ON s.id = r.share_id JOIN public.expenses e ON e.id = s.expense_id WHERE r.id = p_report_id;
  PERFORM 1 FROM public.communes WHERE id = v_commune FOR UPDATE;
  SELECT * INTO v_report FROM public.expense_share_payment_reports WHERE id = p_report_id FOR UPDATE;
  IF v_report.id IS NULL OR NOT public.is_commune_member(v_commune) OR v_actor IS DISTINCT FROM v_report.reported_by THEN
    RAISE EXCEPTION 'Only the member who reported this payment can withdraw it' USING ERRCODE = '42501';
  END IF;
  IF v_report.status = 'withdrawn' THEN
    RETURN commune_private.payment_report_result(v_report.id, true);
  END IF;
  IF v_report.status <> 'pending' THEN
    RAISE EXCEPTION 'The bill payer has already answered this report' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.expense_share_payment_reports SET status = 'withdrawn', resolved_at = now(), resolved_by = v_actor
    WHERE id = p_report_id;
  RETURN commune_private.payment_report_result(v_report.id, false);
END;
$$;


--
-- Name: admin_invites; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.admin_invites (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email text NOT NULL,
    role text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    invited_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '7 days'::interval) NOT NULL,
    CONSTRAINT admin_invites_email_check CHECK (((email = lower(btrim(email))) AND ((length(email) >= 3) AND (length(email) <= 254)))),
    CONSTRAINT admin_invites_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'support'::text, 'checks'::text, 'money'::text, 'viewer'::text]))),
    CONSTRAINT admin_invites_status_check CHECK ((status = ANY (ARRAY['open'::text, 'accepted'::text, 'withdrawn'::text])))
);


--
-- Name: admin_log; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.admin_log (
    id bigint NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    user_id text NOT NULL,
    action text NOT NULL,
    subject text,
    detail text,
    CONSTRAINT admin_log_action_check CHECK (((length(action) >= 1) AND (length(action) <= 60))),
    CONSTRAINT admin_log_detail_check CHECK ((length(detail) <= 300)),
    CONSTRAINT admin_log_subject_check CHECK ((length(subject) <= 160))
);


--
-- Name: admin_log_id_seq; Type: SEQUENCE; Schema: commune_private; Owner: -
--

ALTER TABLE commune_private.admin_log ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME commune_private.admin_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: admin_team; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.admin_team (
    user_id text NOT NULL,
    role text DEFAULT 'checks'::text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    added_at timestamp with time zone DEFAULT now() NOT NULL,
    added_by text,
    seen_at timestamp with time zone,
    CONSTRAINT admin_team_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'support'::text, 'checks'::text, 'money'::text, 'viewer'::text])))
);


--
-- Name: admin_work; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.admin_work (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    kind text NOT NULL,
    subject text,
    title text NOT NULL,
    detail text DEFAULT ''::text NOT NULL,
    town text,
    state text DEFAULT 'new'::text NOT NULL,
    holder text,
    due_at timestamp with time zone,
    created_by text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    done_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    request_id uuid,
    CONSTRAINT admin_work_check CHECK (((state = 'done'::text) = (done_at IS NOT NULL))),
    CONSTRAINT admin_work_detail_check CHECK ((length(detail) <= 500)),
    CONSTRAINT admin_work_kind_check CHECK ((kind = ANY (ARRAY['landlord'::text, 'payment'::text, 'person'::text, 'other'::text]))),
    CONSTRAINT admin_work_state_check CHECK ((state = ANY (ARRAY['new'::text, 'doing'::text, 'waiting'::text, 'done'::text]))),
    CONSTRAINT admin_work_title_check CHECK (((length(btrim(title)) >= 1) AND (length(btrim(title)) <= 120))),
    CONSTRAINT admin_work_town_check CHECK ((length(town) <= 60))
);


--
-- Name: admin_work_notes; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.admin_work_notes (
    id bigint NOT NULL,
    work_id uuid NOT NULL,
    user_id text NOT NULL,
    body text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT admin_work_notes_body_check CHECK (((length(btrim(body)) >= 1) AND (length(btrim(body)) <= 500)))
);


--
-- Name: admin_work_notes_id_seq; Type: SEQUENCE; Schema: commune_private; Owner: -
--

ALTER TABLE commune_private.admin_work_notes ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME commune_private.admin_work_notes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: approvers; Type: VIEW; Schema: commune_private; Owner: -
--

CREATE VIEW commune_private.approvers AS
 SELECT user_id,
    added_at
   FROM commune_private.admin_team
  WHERE (active AND (role = ANY (ARRAY['owner'::text, 'checks'::text])));


--
-- Name: client_reports; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.client_reports (
    id bigint NOT NULL,
    user_id text NOT NULL,
    kind text NOT NULL,
    release text NOT NULL,
    route text NOT NULL,
    browser text NOT NULL,
    message text,
    stack text,
    lcp_ms integer,
    inp_ms integer,
    cls numeric(8,4),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT client_reports_check CHECK (
CASE kind
    WHEN 'error'::text THEN ((message IS NOT NULL) AND (num_nonnulls(lcp_ms, inp_ms, cls) = 0))
    ELSE ((num_nulls(message, stack) = 2) AND (num_nonnulls(lcp_ms, inp_ms, cls) > 0))
END),
    CONSTRAINT client_reports_kind_check CHECK ((kind = ANY (ARRAY['error'::text, 'speed'::text])))
);


--
-- Name: client_reports_id_seq; Type: SEQUENCE; Schema: commune_private; Owner: -
--

ALTER TABLE commune_private.client_reports ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME commune_private.client_reports_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: commune_changes; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.commune_changes (
    id bigint NOT NULL,
    commune_id uuid NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: commune_changes_id_seq; Type: SEQUENCE; Schema: commune_private; Owner: -
--

ALTER TABLE commune_private.commune_changes ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME commune_private.commune_changes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: commune_places; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.commune_places (
    commune_id uuid NOT NULL,
    read_from text NOT NULL,
    town text,
    district text
);


--
-- Name: confirmed_phones; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.confirmed_phones (
    user_id text NOT NULL,
    phone text NOT NULL,
    confirmed_by text NOT NULL,
    confirmed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT confirmed_phones_by_check CHECK ((confirmed_by = ANY (ARRAY['whatsapp'::text, 'text'::text]))),
    CONSTRAINT confirmed_phones_phone_check CHECK ((phone ~ '^\+[1-9][0-9]{7,14}$'::text))
);


--
-- Name: home_certificate_reminders; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.home_certificate_reminders (
    certificate_id uuid NOT NULL,
    days integer NOT NULL,
    queued_on date NOT NULL,
    CONSTRAINT home_certificate_reminders_days_check CHECK ((days = ANY (ARRAY[60, 30, 7])))
);


--
-- Name: home_certificates; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.home_certificates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    home_id uuid NOT NULL,
    kind text NOT NULL,
    checked_on date NOT NULL,
    due_on date NOT NULL,
    file_id uuid NOT NULL,
    added_by text NOT NULL,
    added_at timestamp with time zone DEFAULT now() NOT NULL,
    replaced_at timestamp with time zone,
    CONSTRAINT home_certificates_check CHECK ((due_on > checked_on)),
    CONSTRAINT home_certificates_kind_check CHECK ((kind = ANY (ARRAY['gas'::text, 'electrics'::text])))
);


--
-- Name: home_files; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.home_files (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    kind text NOT NULL,
    content_type text NOT NULL,
    size_bytes integer NOT NULL,
    uploaded_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    stored_at timestamp with time zone,
    used_at timestamp with time zone,
    CONSTRAINT home_files_check CHECK (((kind <> 'repair'::text) OR (content_type <> 'application/pdf'::text))),
    CONSTRAINT home_files_content_type_check CHECK ((content_type = ANY (ARRAY['image/jpeg'::text, 'image/png'::text, 'image/webp'::text, 'application/pdf'::text]))),
    CONSTRAINT home_files_kind_check CHECK ((kind = ANY (ARRAY['document'::text, 'repair'::text, 'certificate'::text]))),
    CONSTRAINT home_files_size_bytes_check CHECK (((size_bytes >= 1) AND (size_bytes <= 8388608)))
);


--
-- Name: home_files_to_erase; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.home_files_to_erase (
    id uuid NOT NULL,
    since timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: home_not_residents; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.home_not_residents (
    tenancy_id uuid NOT NULL,
    user_id text NOT NULL,
    marked_by text NOT NULL,
    marked_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: home_notice_copies; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.home_notice_copies (
    notice_id uuid NOT NULL,
    tenancy_id uuid NOT NULL
);


--
-- Name: home_notices; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.home_notices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    operator_id uuid NOT NULL,
    building text,
    title text NOT NULL,
    body text NOT NULL,
    sent_by text NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT home_notices_body_check CHECK (((length(body) >= 3) AND (length(body) <= 600))),
    CONSTRAINT home_notices_title_check CHECK (((length(title) >= 3) AND (length(title) <= 60)))
);


--
-- Name: home_packs; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.home_packs (
    operator_id uuid NOT NULL,
    building text NOT NULL,
    sections jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    changed_by text NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: home_visits; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.home_visits (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    home_id uuid NOT NULL,
    tenancy_id uuid NOT NULL,
    why text NOT NULL,
    visit_on date NOT NULL,
    visit_from smallint NOT NULL,
    status text DEFAULT 'asked'::text NOT NULL,
    other_on date,
    other_from smallint,
    asked_by text NOT NULL,
    asked_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT home_visits_check CHECK (((status <> 'other'::text) OR ((other_on IS NOT NULL) AND (other_from IS NOT NULL)))),
    CONSTRAINT home_visits_other_from_check CHECK (((other_from >= 8) AND (other_from <= 18))),
    CONSTRAINT home_visits_status_check CHECK ((status = ANY (ARRAY['asked'::text, 'yes'::text, 'other'::text, 'cancelled'::text]))),
    CONSTRAINT home_visits_visit_from_check CHECK (((visit_from >= 8) AND (visit_from <= 18))),
    CONSTRAINT home_visits_why_check CHECK (((length(why) >= 3) AND (length(why) <= 80)))
);


--
-- Name: host_plans; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.host_plans (
    user_id text NOT NULL,
    plan text NOT NULL,
    status text NOT NULL,
    store text NOT NULL,
    product_id text NOT NULL,
    period_ends_at timestamp with time zone,
    sandbox boolean NOT NULL,
    event_at timestamp with time zone NOT NULL,
    last_event_id text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT host_plans_plan_check CHECK ((plan = ANY (ARRAY['standard'::text, 'pro'::text, 'collective'::text]))),
    CONSTRAINT host_plans_product_id_check CHECK (((length(product_id) >= 1) AND (length(product_id) <= 200))),
    CONSTRAINT host_plans_status_check CHECK ((status = ANY (ARRAY['trial'::text, 'active'::text, 'ending'::text, 'billing_issue'::text, 'lapsed'::text]))),
    CONSTRAINT host_plans_store_check CHECK (((length(store) >= 1) AND (length(store) <= 40)))
);


--
-- Name: invite_addressees; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.invite_addressees (
    invite_id uuid NOT NULL,
    user_id text NOT NULL,
    declined_at timestamp with time zone
);


--
-- Name: local_areas; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.local_areas (
    district text NOT NULL,
    state text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    changed_by text NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT local_areas_district_check CHECK ((district ~ '^[A-Z]{1,2}[0-9][A-Z0-9]?$'::text)),
    CONSTRAINT local_areas_note_check CHECK ((length(note) <= 300)),
    CONSTRAINT local_areas_state_check CHECK ((state = ANY (ARRAY['watching'::text, 'next'::text, 'paused'::text])))
);


--
-- Name: operator_bill_homes; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.operator_bill_homes (
    bill_id uuid NOT NULL,
    home_id uuid NOT NULL,
    reference text NOT NULL
);


--
-- Name: operator_bills; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.operator_bills (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    operator_id uuid NOT NULL,
    month date NOT NULL,
    homes integer NOT NULL,
    lines jsonb NOT NULL,
    total_minor integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    invoice_id text,
    invoice_url text,
    sent_at timestamp with time zone,
    failed_at timestamp with time zone,
    paid_at timestamp with time zone,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    last_error text,
    CONSTRAINT operator_bills_check CHECK (((status = 'paid'::text) = (paid_at IS NOT NULL))),
    CONSTRAINT operator_bills_homes_check CHECK ((homes > 0)),
    CONSTRAINT operator_bills_invoice_id_check CHECK (((length(invoice_id) >= 4) AND (length(invoice_id) <= 255))),
    CONSTRAINT operator_bills_invoice_url_check CHECK (((invoice_url ~ '^https://'::text) AND (length(invoice_url) <= 2000))),
    CONSTRAINT operator_bills_month_check CHECK ((EXTRACT(day FROM month) = (1)::numeric)),
    CONSTRAINT operator_bills_status_check CHECK ((status = ANY (ARRAY['open'::text, 'paid'::text]))),
    CONSTRAINT operator_bills_total_minor_check CHECK ((total_minor > 0))
);


--
-- Name: operator_commands; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.operator_commands (
    actor text NOT NULL,
    request_id uuid NOT NULL,
    command text NOT NULL,
    result jsonb NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: operator_emails; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.operator_emails (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    kind text NOT NULL,
    operator_id uuid NOT NULL,
    subject_id uuid,
    email text,
    user_id text,
    queued_by text,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    provider_message_id text,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT operator_emails_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT operator_emails_check CHECK (((email IS NULL) <> (user_id IS NULL))),
    CONSTRAINT operator_emails_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sending'::text, 'sent'::text, 'failed'::text, 'suppressed'::text])))
);


--
-- Name: operator_log; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.operator_log (
    id bigint NOT NULL,
    operator_id uuid NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    actor text,
    kind text NOT NULL,
    home_id uuid,
    detail text,
    CONSTRAINT operator_log_detail_check CHECK ((length(detail) <= 240))
);


--
-- Name: operator_log_id_seq; Type: SEQUENCE; Schema: commune_private; Owner: -
--

ALTER TABLE commune_private.operator_log ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME commune_private.operator_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: operator_payers; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.operator_payers (
    operator_id uuid NOT NULL,
    customer_id text NOT NULL,
    card_brand text,
    card_last4 text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    card_at timestamp with time zone,
    CONSTRAINT operator_payers_card_brand_check CHECK (((length(card_brand) >= 1) AND (length(card_brand) <= 30))),
    CONSTRAINT operator_payers_card_last4_check CHECK ((card_last4 ~ '^[0-9]{4}$'::text)),
    CONSTRAINT operator_payers_check CHECK (((card_brand IS NULL) = (card_last4 IS NULL))),
    CONSTRAINT operator_payers_customer_id_check CHECK (((length(customer_id) >= 4) AND (length(customer_id) <= 255)))
);


--
-- Name: operator_payment_events; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.operator_payment_events (
    id text NOT NULL,
    kind text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT operator_payment_events_id_check CHECK (((length(id) >= 4) AND (length(id) <= 255)))
);


--
-- Name: operator_prices; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.operator_prices (
    from_on date NOT NULL,
    bands jsonb NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT operator_prices_from_on_check CHECK ((EXTRACT(day FROM from_on) = (1)::numeric))
);


--
-- Name: operator_staff; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.operator_staff (
    operator_id uuid NOT NULL,
    user_id text NOT NULL,
    role text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    joined_at timestamp with time zone DEFAULT now() NOT NULL,
    removed_at timestamp with time zone,
    seen_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT operator_staff_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'billing'::text, 'homes'::text, 'repairs'::text])))
);


--
-- Name: operator_staff_invites; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.operator_staff_invites (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    operator_id uuid NOT NULL,
    email text NOT NULL,
    role text NOT NULL,
    invited_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '7 days'::interval) NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    CONSTRAINT operator_staff_invites_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'billing'::text, 'homes'::text, 'repairs'::text]))),
    CONSTRAINT operator_staff_invites_status_check CHECK ((status = ANY (ARRAY['open'::text, 'accepted'::text, 'declined'::text, 'withdrawn'::text])))
);


--
-- Name: phone_alerts; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.phone_alerts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    token text NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    opens text NOT NULL,
    commune_id uuid,
    urgent boolean DEFAULT false NOT NULL,
    queued_by text,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    receipt_id text,
    receipt_checked_at timestamp with time zone,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT phone_alerts_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT phone_alerts_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sending'::text, 'sent'::text, 'failed'::text])))
);


--
-- Name: phones; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.phones (
    token text NOT NULL,
    user_id text NOT NULL,
    platform text NOT NULL,
    kinds text[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    seen_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT phones_kinds_check CHECK ((kinds <@ ARRAY['home'::text, 'landlord'::text])),
    CONSTRAINT phones_platform_check CHECK ((platform = ANY (ARRAY['ios'::text, 'android'::text]))),
    CONSTRAINT phones_token_check CHECK ((token ~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,80}\]$'::text))
);


--
-- Name: plan_notices; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.plan_notices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    kind text NOT NULL,
    due_at timestamp with time zone NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    provider_message_id text,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT plan_notices_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT plan_notices_kind_check CHECK ((kind = ANY (ARRAY['trial_ending'::text, 'pausing'::text]))),
    CONSTRAINT plan_notices_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sending'::text, 'sent'::text, 'failed'::text, 'suppressed'::text])))
);


--
-- Name: plan_settings; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.plan_settings (
    only_row boolean DEFAULT true NOT NULL,
    enforce_limits boolean DEFAULT false NOT NULL,
    pause_from timestamp with time zone,
    remind_hosts boolean DEFAULT false NOT NULL,
    CONSTRAINT plan_settings_only_row_check CHECK (only_row)
);


--
-- Name: postcode_areas; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.postcode_areas (
    area text NOT NULL,
    town text NOT NULL,
    CONSTRAINT postcode_areas_area_check CHECK ((area ~ '^[A-Z]{1,2}$'::text))
);


--
-- Name: store_events; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.store_events (
    event_id text NOT NULL,
    type text NOT NULL,
    app_user_id text NOT NULL,
    sandbox boolean NOT NULL,
    outcome text NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    event jsonb NOT NULL,
    CONSTRAINT store_events_app_user_id_check CHECK (((length(app_user_id) >= 1) AND (length(app_user_id) <= 200))),
    CONSTRAINT store_events_event_id_check CHECK (((length(event_id) >= 1) AND (length(event_id) <= 200))),
    CONSTRAINT store_events_outcome_check CHECK ((outcome = ANY (ARRAY['applied'::text, 'stale'::text, 'ignored'::text]))),
    CONSTRAINT store_events_type_check CHECK (((length(type) >= 1) AND (length(type) <= 64)))
);


--
-- Name: towns; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.towns (
    town text NOT NULL,
    country text NOT NULL
);


--
-- Name: trial_claims; Type: TABLE; Schema: commune_private; Owner: -
--

CREATE TABLE commune_private.trial_claims (
    email_hash text NOT NULL,
    claimed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT trial_claims_email_hash_check CHECK ((email_hash ~ '^[0-9a-f]{64}$'::text))
);


--
-- Name: announcement_acknowledgements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.announcement_acknowledgements (
    announcement_id uuid NOT NULL,
    user_id text NOT NULL,
    acknowledged_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: commune_announcements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.commune_announcements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    commune_id uuid NOT NULL,
    author_id text NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    needs_acknowledgement boolean DEFAULT false NOT NULL,
    request_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    archived_at timestamp with time zone,
    archived_by text,
    CONSTRAINT commune_announcements_body_check CHECK ((length(body) <= 1000)),
    CONSTRAINT commune_announcements_check CHECK (((archived_at IS NULL) = (archived_by IS NULL))),
    CONSTRAINT commune_announcements_title_check CHECK (((length(btrim(title)) >= 1) AND (length(btrim(title)) <= 80)))
);


--
-- Name: commune_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.commune_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    commune_id uuid NOT NULL,
    actor_id text NOT NULL,
    kind text NOT NULL,
    entity_id uuid NOT NULL,
    title text NOT NULL,
    description text NOT NULL,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: commune_invites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.commune_invites (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    commune_id uuid NOT NULL,
    email text,
    role text NOT NULL,
    token_hash bytea NOT NULL,
    invited_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '7 days'::interval) NOT NULL,
    accepted_at timestamp with time zone,
    accepted_by text,
    revoked_at timestamp with time zone,
    invitee_name text,
    sent_via text,
    CONSTRAINT commune_invites_check CHECK (((accepted_at IS NULL) = (accepted_by IS NULL))),
    CONSTRAINT commune_invites_check1 CHECK (((accepted_at IS NULL) OR (revoked_at IS NULL))),
    CONSTRAINT commune_invites_email_check CHECK (((length(email) >= 3) AND (length(email) <= 254))),
    CONSTRAINT commune_invites_invitee_name_check CHECK (((invitee_name IS NULL) OR ((invitee_name = btrim(invitee_name)) AND ((length(invitee_name) >= 1) AND (length(invitee_name) <= 80)) AND (invitee_name !~ '[[:cntrl:]]'::text)))),
    CONSTRAINT commune_invites_one_kind CHECK (((email IS NULL) = (invitee_name IS NOT NULL))),
    CONSTRAINT commune_invites_personal_fields CHECK (((email IS NULL) OR (sent_via IS NULL))),
    CONSTRAINT commune_invites_personal_member CHECK (((email IS NOT NULL) OR (role = 'member'::text))),
    CONSTRAINT commune_invites_role_check CHECK ((role = ANY (ARRAY['admin'::text, 'member'::text]))),
    CONSTRAINT commune_invites_sent_via_check CHECK (((sent_via IS NULL) OR (sent_via = ANY (ARRAY['whatsapp'::text, 'text'::text, 'link'::text]))))
);


--
-- Name: commune_join_code_tries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.commune_join_code_tries (
    id bigint NOT NULL,
    user_id text NOT NULL,
    tried_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: commune_join_code_tries_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.commune_join_code_tries ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.commune_join_code_tries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: commune_join_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.commune_join_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    commune_id uuid NOT NULL,
    code_id uuid NOT NULL,
    user_id text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    decided_by text,
    request_id uuid NOT NULL,
    CONSTRAINT commune_join_requests_decided CHECK (((status = 'pending'::text) = (decided_at IS NULL))),
    CONSTRAINT commune_join_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'declined'::text, 'cancelled'::text])))
);


--
-- Name: commune_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.commune_members (
    commune_id uuid NOT NULL,
    user_id text NOT NULL,
    role text NOT NULL,
    joined_at timestamp with time zone DEFAULT now() NOT NULL,
    active boolean DEFAULT true NOT NULL,
    left_at timestamp with time zone,
    CONSTRAINT commune_members_role_check CHECK ((role = ANY (ARRAY['admin'::text, 'member'::text])))
);


--
-- Name: commune_notes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.commune_notes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    commune_id uuid NOT NULL,
    title text NOT NULL,
    pill text DEFAULT ''::text NOT NULL,
    kicker text DEFAULT ''::text NOT NULL,
    lede text DEFAULT ''::text NOT NULL,
    body text DEFAULT ''::text NOT NULL,
    facts jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    updated_by text,
    request_id uuid,
    request_digest text,
    deleted_at timestamp with time zone,
    deleted_by text,
    CONSTRAINT commune_notes_body_check CHECK ((length(body) <= 2000)),
    CONSTRAINT commune_notes_facts_check CHECK (public.valid_note_facts(facts)),
    CONSTRAINT commune_notes_kicker_check CHECK ((length(kicker) <= 120)),
    CONSTRAINT commune_notes_lede_check CHECK ((length(lede) <= 200)),
    CONSTRAINT commune_notes_pill_check CHECK ((length(pill) <= 80)),
    CONSTRAINT commune_notes_removed_check CHECK (((deleted_at IS NULL) = (deleted_by IS NULL))),
    CONSTRAINT commune_notes_title_check CHECK (((length(btrim(title)) >= 1) AND (length(btrim(title)) <= 80))),
    CONSTRAINT commune_notes_version_check CHECK ((version >= 1))
);


--
-- Name: commune_operations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.commune_operations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    commune_id uuid NOT NULL,
    kind text NOT NULL,
    category text NOT NULL,
    title text NOT NULL,
    date date NOT NULL,
    "time" time without time zone,
    all_day boolean DEFAULT true NOT NULL,
    assignee text,
    rotation jsonb,
    last_done jsonb,
    repeat text DEFAULT 'none'::text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    anchor_day smallint,
    assignee_id text,
    rotation_ids jsonb,
    turn_owner_id text,
    version integer DEFAULT 1 NOT NULL,
    request_id uuid,
    request_digest text,
    deleted_at timestamp with time zone,
    deleted_by text,
    CONSTRAINT commune_operations_anchor_day_check CHECK (((anchor_day IS NULL) OR ((anchor_day >= 1) AND (anchor_day <= 31)))),
    CONSTRAINT commune_operations_assignee_check CHECK (((assignee IS NULL) OR (length(assignee) <= 80))),
    CONSTRAINT commune_operations_assignee_id_check CHECK (((assignee_id IS NULL) OR ((length(assignee_id) >= 1) AND (length(assignee_id) <= 128)))),
    CONSTRAINT commune_operations_category_check CHECK ((category = ANY (ARRAY['chore'::text, 'delivery'::text, 'visit'::text, 'appointment'::text, 'other'::text]))),
    CONSTRAINT commune_operations_kind_check CHECK ((kind = ANY (ARRAY['task'::text, 'event'::text]))),
    CONSTRAINT commune_operations_last_done_check CHECK (public.valid_operation_last_done(last_done)),
    CONSTRAINT commune_operations_notes_check CHECK ((length(notes) <= 1000)),
    CONSTRAINT commune_operations_removed_check CHECK (((deleted_at IS NULL) = (deleted_by IS NULL))),
    CONSTRAINT commune_operations_repeat_check CHECK ((repeat = ANY (ARRAY['none'::text, 'weekly'::text, 'monthly'::text]))),
    CONSTRAINT commune_operations_rotation_check CHECK (public.valid_operation_rotation(rotation)),
    CONSTRAINT commune_operations_rotation_ids_check CHECK (public.valid_operation_member_ids(rotation_ids)),
    CONSTRAINT commune_operations_status_check CHECK ((status = ANY (ARRAY['open'::text, 'done'::text]))),
    CONSTRAINT commune_operations_title_check CHECK (((length(btrim(title)) >= 1) AND (length(btrim(title)) <= 80))),
    CONSTRAINT commune_operations_turn_owner_id_check CHECK (((turn_owner_id IS NULL) OR ((length(turn_owner_id) >= 1) AND (length(turn_owner_id) <= 128)))),
    CONSTRAINT commune_operations_version_check CHECK ((version >= 1))
);


--
-- Name: communes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.communes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    kind text NOT NULL,
    currency text NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    address text DEFAULT ''::text NOT NULL,
    destination text DEFAULT ''::text NOT NULL,
    stay_name text DEFAULT ''::text NOT NULL,
    stay_address text DEFAULT ''::text NOT NULL,
    join_mode text DEFAULT 'approve'::text NOT NULL,
    chat_link text DEFAULT ''::text NOT NULL,
    CONSTRAINT commune_location_matches_kind CHECK ((((kind = 'trip'::text) AND (address = ''::text)) OR ((kind = ANY (ARRAY['household'::text, 'workspace'::text])) AND (destination = ''::text) AND (stay_name = ''::text) AND (stay_address = ''::text)))),
    CONSTRAINT communes_address_check CHECK ((length(address) <= 160)),
    CONSTRAINT communes_chat_link_check CHECK (((chat_link = ''::text) OR (chat_link ~ '^https://chat\.whatsapp\.com/[A-Za-z0-9]{10,40}$'::text))),
    CONSTRAINT communes_currency_check CHECK ((currency = ANY (ARRAY['GBP'::text, 'USD'::text, 'EUR'::text]))),
    CONSTRAINT communes_destination_check CHECK ((length(destination) <= 80)),
    CONSTRAINT communes_join_mode_check CHECK ((join_mode = ANY (ARRAY['approve'::text, 'instant'::text, 'off'::text]))),
    CONSTRAINT communes_kind_check CHECK ((kind = ANY (ARRAY['household'::text, 'workspace'::text, 'trip'::text]))),
    CONSTRAINT communes_name_check CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 80))),
    CONSTRAINT communes_stay_address_check CHECK ((length(stay_address) <= 160)),
    CONSTRAINT communes_stay_name_check CHECK ((length(stay_name) <= 80))
);


--
-- Name: email_suppressions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.email_suppressions (
    email text NOT NULL,
    reason text NOT NULL,
    provider_event_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT email_suppressions_email_check CHECK (((email = lower(email)) AND ((length(email) >= 3) AND (length(email) <= 320)))),
    CONSTRAINT email_suppressions_provider_event_id_check CHECK (((length(provider_event_id) >= 1) AND (length(provider_event_id) <= 256))),
    CONSTRAINT email_suppressions_reason_check CHECK ((reason = ANY (ARRAY['bounce'::text, 'complaint'::text])))
);


--
-- Name: expense_revisions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.expense_revisions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    expense_id uuid NOT NULL,
    version integer NOT NULL,
    action text NOT NULL,
    actor_id text NOT NULL,
    reason text NOT NULL,
    before jsonb NOT NULL,
    after jsonb NOT NULL,
    request_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT expense_revisions_action_check CHECK ((action = ANY (ARRAY['corrected'::text, 'voided'::text]))),
    CONSTRAINT expense_revisions_reason_check CHECK (((length(btrim(reason)) >= 3) AND (length(btrim(reason)) <= 240))),
    CONSTRAINT expense_revisions_version_check CHECK ((version >= 2))
);


--
-- Name: expense_share_payment_reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.expense_share_payment_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    share_id uuid NOT NULL,
    reported_by text NOT NULL,
    amount_minor bigint NOT NULL,
    sent_on date NOT NULL,
    reference text,
    reported_at timestamp with time zone DEFAULT now() NOT NULL,
    request_id uuid NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    resolved_at timestamp with time zone,
    resolved_by text,
    resolution_note text,
    receipt_id uuid,
    CONSTRAINT expense_share_payment_reports_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT expense_share_payment_reports_check CHECK (((status = 'pending'::text) = (resolved_at IS NULL))),
    CONSTRAINT expense_share_payment_reports_check1 CHECK (((status <> 'confirmed'::text) OR (receipt_id IS NOT NULL))),
    CONSTRAINT expense_share_payment_reports_check2 CHECK (((status <> 'declined'::text) OR (resolution_note IS NOT NULL))),
    CONSTRAINT expense_share_payment_reports_reference_check CHECK (((reference IS NULL) OR ((length(reference) >= 1) AND (length(reference) <= 80)))),
    CONSTRAINT expense_share_payment_reports_resolution_note_check CHECK (((resolution_note IS NULL) OR ((length(resolution_note) >= 3) AND (length(resolution_note) <= 240)))),
    CONSTRAINT expense_share_payment_reports_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'declined'::text, 'withdrawn'::text, 'closed'::text])))
);


--
-- Name: expense_share_receipts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.expense_share_receipts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    share_id uuid NOT NULL,
    amount_minor bigint NOT NULL,
    received_on date NOT NULL,
    reference text,
    recorded_by text NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    request_id uuid NOT NULL,
    origin text DEFAULT 'recorded'::text NOT NULL,
    reversed_at timestamp with time zone,
    reversed_by text,
    reversal_reason text,
    CONSTRAINT expense_share_receipts_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT expense_share_receipts_check CHECK ((((reversed_at IS NULL) AND (reversed_by IS NULL) AND (reversal_reason IS NULL)) OR ((reversed_at IS NOT NULL) AND (reversed_by IS NOT NULL) AND ((length(btrim(reversal_reason)) >= 3) AND (length(btrim(reversal_reason)) <= 240))))),
    CONSTRAINT expense_share_receipts_origin_check CHECK ((origin = ANY (ARRAY['recorded'::text, 'migrated'::text]))),
    CONSTRAINT expense_share_receipts_reference_check CHECK (((reference IS NULL) OR ((length(reference) >= 1) AND (length(reference) <= 80))))
);


--
-- Name: expense_shares; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.expense_shares (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    expense_id uuid NOT NULL,
    user_id text NOT NULL,
    amount_minor bigint NOT NULL,
    settled_minor bigint DEFAULT 0 NOT NULL,
    settled_at timestamp with time zone,
    CONSTRAINT expense_shares_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT expense_shares_check CHECK (((settled_minor >= 0) AND (settled_minor <= amount_minor)))
);


--
-- Name: expenses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.expenses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    commune_id uuid NOT NULL,
    title text NOT NULL,
    amount_minor bigint NOT NULL,
    paid_by_user_id text NOT NULL,
    due_on date,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    category text DEFAULT 'Other'::text NOT NULL,
    recorded_by text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    updated_at timestamp with time zone,
    voided_at timestamp with time zone,
    voided_by text,
    void_reason text,
    request_id uuid,
    CONSTRAINT expenses_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT expenses_category_check CHECK (((length(btrim(category)) >= 1) AND (length(btrim(category)) <= 40))),
    CONSTRAINT expenses_title_check CHECK (((length(btrim(title)) >= 1) AND (length(btrim(title)) <= 160))),
    CONSTRAINT expenses_version_check CHECK ((version >= 1)),
    CONSTRAINT expenses_void_check CHECK ((((voided_at IS NULL) AND (voided_by IS NULL) AND (void_reason IS NULL)) OR ((voided_at IS NOT NULL) AND (voided_by IS NOT NULL) AND ((length(btrim(void_reason)) >= 3) AND (length(btrim(void_reason)) <= 240)))))
);


--
-- Name: fund_commitments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fund_commitments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    fund_id uuid NOT NULL,
    user_id text NOT NULL,
    amount_minor bigint NOT NULL,
    due_on date NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    cancelled_at timestamp with time zone,
    CONSTRAINT fund_commitments_amount_minor_check CHECK ((amount_minor > 0))
);


--
-- Name: fund_contributions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fund_contributions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    commitment_id uuid NOT NULL,
    amount_minor bigint NOT NULL,
    recorded_by text NOT NULL,
    contributed_at timestamp with time zone DEFAULT now() NOT NULL,
    voided_at timestamp with time zone,
    voided_by text,
    void_reason text,
    request_id uuid,
    CONSTRAINT fund_contributions_amount_minor_check CHECK ((amount_minor > 0))
);


--
-- Name: fund_pledge_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fund_pledge_requests (
    user_id text NOT NULL,
    request_id uuid NOT NULL,
    commitment_id uuid NOT NULL,
    amount_minor bigint NOT NULL,
    due_on date NOT NULL,
    seq bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: fund_pledge_requests_seq_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.fund_pledge_requests ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.fund_pledge_requests_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: funds; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.funds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    commune_id uuid NOT NULL,
    name text NOT NULL,
    target_minor bigint,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    archived_at timestamp with time zone,
    request_id uuid,
    CONSTRAINT funds_name_check CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 120))),
    CONSTRAINT funds_target_minor_check CHECK ((target_minor > 0))
);


--
-- Name: invitation_email_deliveries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invitation_email_deliveries (
    invite_id uuid NOT NULL,
    commune_id uuid NOT NULL,
    sender_id text NOT NULL,
    recipient_email text NOT NULL,
    status text NOT NULL,
    attempts integer DEFAULT 1 NOT NULL,
    payload jsonb NOT NULL,
    provider_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT invitation_email_deliveries_attempts_check CHECK (((attempts >= 1) AND (attempts <= 5))),
    CONSTRAINT invitation_email_deliveries_status_check CHECK ((status = ANY (ARRAY['sending'::text, 'sent'::text, 'failed'::text])))
);


--
-- Name: member_pay_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.member_pay_links (
    user_id text NOT NULL,
    provider text NOT NULL,
    handle text,
    account_name text,
    sort_code text,
    account_number text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    preferred boolean DEFAULT false NOT NULL,
    CONSTRAINT member_pay_links_account_name_check CHECK (((length(btrim(account_name)) >= 1) AND (length(btrim(account_name)) <= 60))),
    CONSTRAINT member_pay_links_account_number_check CHECK ((account_number ~ '^[0-9]{8}$'::text)),
    CONSTRAINT member_pay_links_check CHECK (
CASE
    WHEN (provider = 'bank'::text) THEN ((handle IS NULL) AND (account_name IS NOT NULL) AND (sort_code IS NOT NULL) AND (account_number IS NOT NULL))
    ELSE ((handle IS NOT NULL) AND (account_name IS NULL) AND (sort_code IS NULL) AND (account_number IS NULL))
END),
    CONSTRAINT member_pay_links_handle_check CHECK ((handle ~ '^[A-Za-z0-9._-]{1,40}$'::text)),
    CONSTRAINT member_pay_links_provider_check CHECK ((provider = ANY (ARRAY['monzo'::text, 'paypal'::text, 'revolut'::text, 'bank'::text]))),
    CONSTRAINT member_pay_links_sort_code_check CHECK ((sort_code ~ '^[0-9]{6}$'::text))
);


--
-- Name: note_revisions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.note_revisions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    note_id uuid NOT NULL,
    commune_id uuid NOT NULL,
    version integer NOT NULL,
    title text NOT NULL,
    pill text NOT NULL,
    kicker text NOT NULL,
    lede text NOT NULL,
    body text NOT NULL,
    facts jsonb NOT NULL,
    edited_by text,
    edited_at timestamp with time zone NOT NULL,
    replaced_by text,
    replaced_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: notification_preferences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notification_preferences (
    user_id text NOT NULL,
    email_reminders boolean DEFAULT true NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    reminder_id uuid,
    commune_id uuid NOT NULL,
    recipient_user_id text NOT NULL,
    read_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    notice_kind text,
    expense_id uuid,
    actor_user_id text,
    amount_minor bigint,
    detail text,
    commitment_id uuid,
    CONSTRAINT notifications_detail_check CHECK (((detail IS NULL) OR (length(detail) <= 240))),
    CONSTRAINT notifications_source_check CHECK ((((reminder_id IS NOT NULL) AND (notice_kind IS NULL)) OR ((reminder_id IS NULL) AND (expense_id IS NOT NULL) AND (actor_user_id IS NOT NULL) AND (notice_kind = ANY (ARRAY['receipt_reversed'::text, 'expense_corrected'::text, 'expense_voided'::text, 'payment_reported'::text, 'payment_confirmed'::text, 'payment_declined'::text]))) OR ((reminder_id IS NULL) AND (expense_id IS NULL) AND (commitment_id IS NOT NULL) AND (actor_user_id IS NOT NULL) AND (notice_kind = ANY (ARRAY['pledge_changed'::text, 'pledge_cancelled'::text]))) OR ((reminder_id IS NULL) AND (expense_id IS NULL) AND (commitment_id IS NULL) AND (actor_user_id = recipient_user_id) AND (detail IS NOT NULL) AND (notice_kind = ANY (ARRAY['trial_ending'::text, 'commune_pausing'::text, 'home_covered'::text, 'home_ending'::text, 'home_notice'::text, 'home_visit'::text, 'home_repair'::text, 'home_certificate'::text, 'home_pack'::text])))))
);


--
-- Name: operation_occurrences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.operation_occurrences (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    operation_id uuid NOT NULL,
    commune_id uuid NOT NULL,
    action text NOT NULL,
    due_on date NOT NULL,
    assignee text,
    actor_id text NOT NULL,
    acted_on date NOT NULL,
    acted_at timestamp with time zone DEFAULT now() NOT NULL,
    request_id uuid NOT NULL,
    prev_date date NOT NULL,
    prev_assignee text,
    prev_status text NOT NULL,
    prev_last_done jsonb,
    next_date date NOT NULL,
    next_assignee text,
    next_status text NOT NULL,
    next_last_done jsonb,
    undone_at timestamp with time zone,
    undone_by text,
    assignee_id text,
    prev_assignee_id text,
    next_assignee_id text,
    reason text,
    prev_turn_owner_id text,
    next_turn_owner_id text,
    done_by_id text,
    CONSTRAINT operation_occurrences_action_check CHECK ((action = ANY (ARRAY['completed'::text, 'skipped'::text, 'reopened'::text, 'handed_over'::text]))),
    CONSTRAINT operation_occurrences_check CHECK (((undone_at IS NULL) = (undone_by IS NULL))),
    CONSTRAINT operation_occurrences_done_by_id_check CHECK (((done_by_id IS NULL) OR ((length(done_by_id) >= 1) AND (length(done_by_id) <= 128)))),
    CONSTRAINT operation_occurrences_reason_check CHECK (((reason IS NULL) OR ((length(reason) >= 1) AND (length(reason) <= 200))))
);


--
-- Name: recurring_bill_occurrences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recurring_bill_occurrences (
    bill_id uuid NOT NULL,
    due_on date NOT NULL,
    expense_id uuid,
    status text DEFAULT 'recorded'::text NOT NULL,
    amount_minor bigint,
    actor_id text,
    acted_at timestamp with time zone DEFAULT now() NOT NULL,
    note text,
    CONSTRAINT recurring_bill_occurrences_amount_minor_check CHECK (((amount_minor IS NULL) OR (amount_minor > 0))),
    CONSTRAINT recurring_bill_occurrences_note_check CHECK (((note IS NULL) OR ((length(note) >= 3) AND (length(note) <= 240)))),
    CONSTRAINT recurring_bill_occurrences_status_check CHECK ((status = ANY (ARRAY['recorded'::text, 'skipped'::text]))),
    CONSTRAINT recurring_occurrence_shape CHECK ((((status = 'recorded'::text) AND (expense_id IS NOT NULL)) OR ((status = 'skipped'::text) AND (expense_id IS NULL) AND (note IS NOT NULL))))
);


--
-- Name: recurring_bills; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recurring_bills (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    commune_id uuid NOT NULL,
    title text NOT NULL,
    amount_minor bigint NOT NULL,
    paid_by_user_id text NOT NULL,
    shares jsonb NOT NULL,
    frequency text NOT NULL,
    next_due_on date NOT NULL,
    anchor_day integer NOT NULL,
    paused boolean DEFAULT false NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    archived_at timestamp with time zone,
    request_id uuid,
    CONSTRAINT recurring_archived_paused CHECK (((archived_at IS NULL) OR paused)),
    CONSTRAINT recurring_bills_amount_minor_check CHECK (((amount_minor >= 1) AND (amount_minor <= '1000000000000'::bigint))),
    CONSTRAINT recurring_bills_anchor_day_check CHECK (((anchor_day >= 1) AND (anchor_day <= 31))),
    CONSTRAINT recurring_bills_frequency_check CHECK ((frequency = ANY (ARRAY['weekly'::text, 'monthly'::text]))),
    CONSTRAINT recurring_bills_shares_check CHECK ((jsonb_typeof(shares) = 'array'::text)),
    CONSTRAINT recurring_bills_title_check CHECK (((length(btrim(title)) >= 1) AND (length(btrim(title)) <= 80))),
    CONSTRAINT recurring_bills_version_check CHECK ((version >= 1))
);


--
-- Name: reminder_email_outbox; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reminder_email_outbox (
    reminder_id uuid NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    payload jsonb,
    payload_amount_minor bigint,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    provider_message_id text,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT reminder_email_outbox_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT reminder_email_outbox_payload_amount_minor_check CHECK ((payload_amount_minor > 0)),
    CONSTRAINT reminder_email_outbox_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sending'::text, 'sent'::text, 'failed'::text, 'suppressed'::text])))
);


--
-- Name: reminders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reminders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    commune_id uuid NOT NULL,
    kind text NOT NULL,
    source_id uuid NOT NULL,
    sender_user_id text NOT NULL,
    recipient_user_id text NOT NULL,
    amount_minor bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    request_id uuid,
    CONSTRAINT reminders_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT reminders_check CHECK ((sender_user_id <> recipient_user_id)),
    CONSTRAINT reminders_kind_check CHECK ((kind = ANY (ARRAY['nudge'::text, 'chase'::text])))
);


--
-- Name: split_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.split_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    commune_id uuid NOT NULL,
    name text NOT NULL,
    method text NOT NULL,
    participants jsonb NOT NULL,
    created_by text NOT NULL,
    archived_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT split_templates_method_check CHECK ((method = ANY (ARRAY['Equal'::text, 'Exact'::text, 'Percentage'::text, 'Shares'::text]))),
    CONSTRAINT split_templates_name_check CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 60))),
    CONSTRAINT split_templates_participants_check CHECK ((jsonb_typeof(participants) = 'array'::text))
);


--
-- Name: admin_invites admin_invites_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.admin_invites
    ADD CONSTRAINT admin_invites_pkey PRIMARY KEY (id);


--
-- Name: admin_log admin_log_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.admin_log
    ADD CONSTRAINT admin_log_pkey PRIMARY KEY (id);


--
-- Name: admin_team admin_team_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.admin_team
    ADD CONSTRAINT admin_team_pkey PRIMARY KEY (user_id);


--
-- Name: admin_work_notes admin_work_notes_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.admin_work_notes
    ADD CONSTRAINT admin_work_notes_pkey PRIMARY KEY (id);


--
-- Name: admin_work admin_work_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.admin_work
    ADD CONSTRAINT admin_work_pkey PRIMARY KEY (id);


--
-- Name: admin_work admin_work_request_id_key; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.admin_work
    ADD CONSTRAINT admin_work_request_id_key UNIQUE (request_id);


--
-- Name: client_reports client_reports_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.client_reports
    ADD CONSTRAINT client_reports_pkey PRIMARY KEY (id);


--
-- Name: commune_changes commune_changes_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.commune_changes
    ADD CONSTRAINT commune_changes_pkey PRIMARY KEY (id);


--
-- Name: commune_places commune_places_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.commune_places
    ADD CONSTRAINT commune_places_pkey PRIMARY KEY (commune_id);


--
-- Name: confirmed_phones confirmed_phones_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.confirmed_phones
    ADD CONSTRAINT confirmed_phones_pkey PRIMARY KEY (user_id);


--
-- Name: home_certificate_reminders home_certificate_reminders_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.home_certificate_reminders
    ADD CONSTRAINT home_certificate_reminders_pkey PRIMARY KEY (certificate_id, days);


--
-- Name: home_certificates home_certificates_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.home_certificates
    ADD CONSTRAINT home_certificates_pkey PRIMARY KEY (id);


--
-- Name: home_files home_files_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.home_files
    ADD CONSTRAINT home_files_pkey PRIMARY KEY (id);


--
-- Name: home_files_to_erase home_files_to_erase_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.home_files_to_erase
    ADD CONSTRAINT home_files_to_erase_pkey PRIMARY KEY (id);


--
-- Name: home_not_residents home_not_residents_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.home_not_residents
    ADD CONSTRAINT home_not_residents_pkey PRIMARY KEY (tenancy_id, user_id);


--
-- Name: home_notice_copies home_notice_copies_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.home_notice_copies
    ADD CONSTRAINT home_notice_copies_pkey PRIMARY KEY (notice_id, tenancy_id);


--
-- Name: home_notices home_notices_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.home_notices
    ADD CONSTRAINT home_notices_pkey PRIMARY KEY (id);


--
-- Name: home_packs home_packs_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.home_packs
    ADD CONSTRAINT home_packs_pkey PRIMARY KEY (operator_id, building);


--
-- Name: home_repairs home_repairs_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.home_repairs
    ADD CONSTRAINT home_repairs_pkey PRIMARY KEY (id);


--
-- Name: home_tenancies home_tenancies_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.home_tenancies
    ADD CONSTRAINT home_tenancies_pkey PRIMARY KEY (id);


--
-- Name: home_visits home_visits_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.home_visits
    ADD CONSTRAINT home_visits_pkey PRIMARY KEY (id);


--
-- Name: host_plans host_plans_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.host_plans
    ADD CONSTRAINT host_plans_pkey PRIMARY KEY (user_id);


--
-- Name: invite_addressees invite_addressees_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.invite_addressees
    ADD CONSTRAINT invite_addressees_pkey PRIMARY KEY (invite_id);


--
-- Name: local_areas local_areas_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.local_areas
    ADD CONSTRAINT local_areas_pkey PRIMARY KEY (district);


--
-- Name: operator_bill_homes operator_bill_homes_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.operator_bill_homes
    ADD CONSTRAINT operator_bill_homes_pkey PRIMARY KEY (bill_id, home_id);


--
-- Name: operator_bills operator_bills_invoice_id_key; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.operator_bills
    ADD CONSTRAINT operator_bills_invoice_id_key UNIQUE (invoice_id);


--
-- Name: operator_bills operator_bills_operator_id_month_key; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.operator_bills
    ADD CONSTRAINT operator_bills_operator_id_month_key UNIQUE (operator_id, month);


--
-- Name: operator_bills operator_bills_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.operator_bills
    ADD CONSTRAINT operator_bills_pkey PRIMARY KEY (id);


--
-- Name: operator_commands operator_commands_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.operator_commands
    ADD CONSTRAINT operator_commands_pkey PRIMARY KEY (actor, request_id);


--
-- Name: operator_emails operator_emails_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.operator_emails
    ADD CONSTRAINT operator_emails_pkey PRIMARY KEY (id);


--
-- Name: operator_homes operator_homes_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.operator_homes
    ADD CONSTRAINT operator_homes_pkey PRIMARY KEY (id);


--
-- Name: operator_log operator_log_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.operator_log
    ADD CONSTRAINT operator_log_pkey PRIMARY KEY (id);


--
-- Name: operator_payers operator_payers_customer_id_key; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.operator_payers
    ADD CONSTRAINT operator_payers_customer_id_key UNIQUE (customer_id);


--
-- Name: operator_payers operator_payers_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.operator_payers
    ADD CONSTRAINT operator_payers_pkey PRIMARY KEY (operator_id);


--
-- Name: operator_payment_events operator_payment_events_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.operator_payment_events
    ADD CONSTRAINT operator_payment_events_pkey PRIMARY KEY (id);


--
-- Name: operator_prices operator_prices_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.operator_prices
    ADD CONSTRAINT operator_prices_pkey PRIMARY KEY (from_on);


--
-- Name: operator_staff_invites operator_staff_invites_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.operator_staff_invites
    ADD CONSTRAINT operator_staff_invites_pkey PRIMARY KEY (id);


--
-- Name: operator_staff operator_staff_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.operator_staff
    ADD CONSTRAINT operator_staff_pkey PRIMARY KEY (operator_id, user_id);


--
-- Name: operators operators_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.operators
    ADD CONSTRAINT operators_pkey PRIMARY KEY (id);


--
-- Name: phone_alerts phone_alerts_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.phone_alerts
    ADD CONSTRAINT phone_alerts_pkey PRIMARY KEY (id);


--
-- Name: phones phones_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.phones
    ADD CONSTRAINT phones_pkey PRIMARY KEY (token);


--
-- Name: plan_notices plan_notices_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.plan_notices
    ADD CONSTRAINT plan_notices_pkey PRIMARY KEY (id);


--
-- Name: plan_notices plan_notices_user_id_kind_due_at_key; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.plan_notices
    ADD CONSTRAINT plan_notices_user_id_kind_due_at_key UNIQUE (user_id, kind, due_at);


--
-- Name: plan_settings plan_settings_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.plan_settings
    ADD CONSTRAINT plan_settings_pkey PRIMARY KEY (only_row);


--
-- Name: postcode_areas postcode_areas_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.postcode_areas
    ADD CONSTRAINT postcode_areas_pkey PRIMARY KEY (area);


--
-- Name: repair_jobs repair_jobs_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.repair_jobs
    ADD CONSTRAINT repair_jobs_pkey PRIMARY KEY (id);


--
-- Name: repair_jobs repair_jobs_token_key; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.repair_jobs
    ADD CONSTRAINT repair_jobs_token_key UNIQUE (token);


--
-- Name: store_events store_events_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.store_events
    ADD CONSTRAINT store_events_pkey PRIMARY KEY (event_id);


--
-- Name: towns towns_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.towns
    ADD CONSTRAINT towns_pkey PRIMARY KEY (town);


--
-- Name: trial_claims trial_claims_pkey; Type: CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.trial_claims
    ADD CONSTRAINT trial_claims_pkey PRIMARY KEY (email_hash);


--
-- Name: announcement_acknowledgements announcement_acknowledgements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.announcement_acknowledgements
    ADD CONSTRAINT announcement_acknowledgements_pkey PRIMARY KEY (announcement_id, user_id);


--
-- Name: commune_announcements commune_announcements_author_id_request_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_announcements
    ADD CONSTRAINT commune_announcements_author_id_request_id_key UNIQUE (author_id, request_id);


--
-- Name: commune_announcements commune_announcements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_announcements
    ADD CONSTRAINT commune_announcements_pkey PRIMARY KEY (id);


--
-- Name: commune_events commune_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_events
    ADD CONSTRAINT commune_events_pkey PRIMARY KEY (id);


--
-- Name: commune_invites commune_invites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_invites
    ADD CONSTRAINT commune_invites_pkey PRIMARY KEY (id);


--
-- Name: commune_invites commune_invites_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_invites
    ADD CONSTRAINT commune_invites_token_hash_key UNIQUE (token_hash);


--
-- Name: commune_join_code_tries commune_join_code_tries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_join_code_tries
    ADD CONSTRAINT commune_join_code_tries_pkey PRIMARY KEY (id);


--
-- Name: commune_join_codes commune_join_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_join_codes
    ADD CONSTRAINT commune_join_codes_pkey PRIMARY KEY (id);


--
-- Name: commune_join_codes commune_join_codes_request; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_join_codes
    ADD CONSTRAINT commune_join_codes_request UNIQUE (created_by, request_id);


--
-- Name: commune_join_codes commune_join_codes_short_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_join_codes
    ADD CONSTRAINT commune_join_codes_short_code_key UNIQUE (short_code);


--
-- Name: commune_join_codes commune_join_codes_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_join_codes
    ADD CONSTRAINT commune_join_codes_token_key UNIQUE (token);


--
-- Name: commune_join_requests commune_join_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_join_requests
    ADD CONSTRAINT commune_join_requests_pkey PRIMARY KEY (id);


--
-- Name: commune_join_requests commune_join_requests_request; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_join_requests
    ADD CONSTRAINT commune_join_requests_request UNIQUE (user_id, request_id);


--
-- Name: commune_members commune_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_members
    ADD CONSTRAINT commune_members_pkey PRIMARY KEY (commune_id, user_id);


--
-- Name: commune_notes commune_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_notes
    ADD CONSTRAINT commune_notes_pkey PRIMARY KEY (id);


--
-- Name: commune_operations commune_operations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_operations
    ADD CONSTRAINT commune_operations_pkey PRIMARY KEY (id);


--
-- Name: communes communes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.communes
    ADD CONSTRAINT communes_pkey PRIMARY KEY (id);


--
-- Name: email_suppressions email_suppressions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_suppressions
    ADD CONSTRAINT email_suppressions_pkey PRIMARY KEY (email);


--
-- Name: expense_revisions expense_revisions_actor_id_request_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_revisions
    ADD CONSTRAINT expense_revisions_actor_id_request_id_key UNIQUE (actor_id, request_id);


--
-- Name: expense_revisions expense_revisions_expense_id_version_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_revisions
    ADD CONSTRAINT expense_revisions_expense_id_version_key UNIQUE (expense_id, version);


--
-- Name: expense_revisions expense_revisions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_revisions
    ADD CONSTRAINT expense_revisions_pkey PRIMARY KEY (id);


--
-- Name: expense_share_payment_reports expense_share_payment_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_share_payment_reports
    ADD CONSTRAINT expense_share_payment_reports_pkey PRIMARY KEY (id);


--
-- Name: expense_share_payment_reports expense_share_payment_reports_reported_by_request_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_share_payment_reports
    ADD CONSTRAINT expense_share_payment_reports_reported_by_request_id_key UNIQUE (reported_by, request_id);


--
-- Name: expense_share_receipts expense_share_receipts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_share_receipts
    ADD CONSTRAINT expense_share_receipts_pkey PRIMARY KEY (id);


--
-- Name: expense_share_receipts expense_share_receipts_recorded_by_request_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_share_receipts
    ADD CONSTRAINT expense_share_receipts_recorded_by_request_id_key UNIQUE (recorded_by, request_id);


--
-- Name: expense_shares expense_shares_expense_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_shares
    ADD CONSTRAINT expense_shares_expense_id_user_id_key UNIQUE (expense_id, user_id);


--
-- Name: expense_shares expense_shares_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_shares
    ADD CONSTRAINT expense_shares_pkey PRIMARY KEY (id);


--
-- Name: expenses expenses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expenses
    ADD CONSTRAINT expenses_pkey PRIMARY KEY (id);


--
-- Name: fund_commitments fund_commitments_fund_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fund_commitments
    ADD CONSTRAINT fund_commitments_fund_id_user_id_key UNIQUE (fund_id, user_id);


--
-- Name: fund_commitments fund_commitments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fund_commitments
    ADD CONSTRAINT fund_commitments_pkey PRIMARY KEY (id);


--
-- Name: fund_contributions fund_contributions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fund_contributions
    ADD CONSTRAINT fund_contributions_pkey PRIMARY KEY (id);


--
-- Name: fund_pledge_requests fund_pledge_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fund_pledge_requests
    ADD CONSTRAINT fund_pledge_requests_pkey PRIMARY KEY (user_id, request_id);


--
-- Name: funds funds_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.funds
    ADD CONSTRAINT funds_pkey PRIMARY KEY (id);


--
-- Name: invitation_email_deliveries invitation_email_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invitation_email_deliveries
    ADD CONSTRAINT invitation_email_deliveries_pkey PRIMARY KEY (invite_id);


--
-- Name: member_pay_links member_pay_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.member_pay_links
    ADD CONSTRAINT member_pay_links_pkey PRIMARY KEY (user_id, provider);


--
-- Name: note_revisions note_revisions_note_id_version_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.note_revisions
    ADD CONSTRAINT note_revisions_note_id_version_key UNIQUE (note_id, version);


--
-- Name: note_revisions note_revisions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.note_revisions
    ADD CONSTRAINT note_revisions_pkey PRIMARY KEY (id);


--
-- Name: notification_preferences notification_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_preferences
    ADD CONSTRAINT notification_preferences_pkey PRIMARY KEY (user_id);


--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);


--
-- Name: notifications notifications_reminder_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_reminder_id_key UNIQUE (reminder_id);


--
-- Name: operation_occurrences operation_occurrences_actor_id_request_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.operation_occurrences
    ADD CONSTRAINT operation_occurrences_actor_id_request_id_key UNIQUE (actor_id, request_id);


--
-- Name: operation_occurrences operation_occurrences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.operation_occurrences
    ADD CONSTRAINT operation_occurrences_pkey PRIMARY KEY (id);


--
-- Name: recurring_bill_occurrences recurring_bill_occurrences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recurring_bill_occurrences
    ADD CONSTRAINT recurring_bill_occurrences_pkey PRIMARY KEY (bill_id, due_on);


--
-- Name: recurring_bills recurring_bills_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recurring_bills
    ADD CONSTRAINT recurring_bills_pkey PRIMARY KEY (id);


--
-- Name: reminder_email_outbox reminder_email_outbox_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reminder_email_outbox
    ADD CONSTRAINT reminder_email_outbox_pkey PRIMARY KEY (reminder_id);


--
-- Name: reminders reminders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reminders
    ADD CONSTRAINT reminders_pkey PRIMARY KEY (id);


--
-- Name: split_templates split_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.split_templates
    ADD CONSTRAINT split_templates_pkey PRIMARY KEY (id);


--
-- Name: admin_invites_open; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE UNIQUE INDEX admin_invites_open ON commune_private.admin_invites USING btree (email) WHERE (status = 'open'::text);


--
-- Name: admin_work_notes_work; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE INDEX admin_work_notes_work ON commune_private.admin_work_notes USING btree (work_id, at);


--
-- Name: admin_work_subject; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE UNIQUE INDEX admin_work_subject ON commune_private.admin_work USING btree (kind, subject) WHERE ((state <> 'done'::text) AND (subject IS NOT NULL));


--
-- Name: client_reports_account_idx; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE INDEX client_reports_account_idx ON commune_private.client_reports USING btree (user_id, created_at);


--
-- Name: client_reports_age_idx; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE INDEX client_reports_age_idx ON commune_private.client_reports USING btree (created_at);


--
-- Name: commune_changes_age_idx; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE INDEX commune_changes_age_idx ON commune_private.commune_changes USING btree (changed_at);


--
-- Name: commune_changes_recent_idx; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE INDEX commune_changes_recent_idx ON commune_private.commune_changes USING btree (commune_id, changed_at) INCLUDE (id);


--
-- Name: confirmed_phones_phone_key; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE UNIQUE INDEX confirmed_phones_phone_key ON commune_private.confirmed_phones USING btree (phone);


--
-- Name: home_certificates_current; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE UNIQUE INDEX home_certificates_current ON commune_private.home_certificates USING btree (home_id, kind) WHERE (replaced_at IS NULL);


--
-- Name: home_files_uploader; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE INDEX home_files_uploader ON commune_private.home_files USING btree (uploaded_by, created_at);


--
-- Name: home_notice_copies_tenancy; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE INDEX home_notice_copies_tenancy ON commune_private.home_notice_copies USING btree (tenancy_id);


--
-- Name: home_notices_operator; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE INDEX home_notices_operator ON commune_private.home_notices USING btree (operator_id, sent_at DESC);


--
-- Name: home_repairs_home; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE INDEX home_repairs_home ON commune_private.home_repairs USING btree (home_id, sent_at DESC);


--
-- Name: home_repairs_tenancy; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE INDEX home_repairs_tenancy ON commune_private.home_repairs USING btree (tenancy_id);


--
-- Name: home_tenancies_commune; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE UNIQUE INDEX home_tenancies_commune ON commune_private.home_tenancies USING btree (commune_id) WHERE ((status = 'yes'::text) AND (ends_on IS NULL));


--
-- Name: home_tenancies_communes; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE INDEX home_tenancies_communes ON commune_private.home_tenancies USING btree (commune_id) WHERE (status = 'yes'::text);


--
-- Name: home_tenancies_email; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE INDEX home_tenancies_email ON commune_private.home_tenancies USING btree (email) WHERE (status = 'invited'::text);


--
-- Name: home_tenancies_home; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE INDEX home_tenancies_home ON commune_private.home_tenancies USING btree (home_id);


--
-- Name: home_tenancies_open; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE UNIQUE INDEX home_tenancies_open ON commune_private.home_tenancies USING btree (home_id) WHERE ((status = ANY (ARRAY['invited'::text, 'yes'::text])) AND (ends_on IS NULL));


--
-- Name: home_visits_home; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE INDEX home_visits_home ON commune_private.home_visits USING btree (home_id, visit_on);


--
-- Name: invite_addressees_user; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE INDEX invite_addressees_user ON commune_private.invite_addressees USING btree (user_id);


--
-- Name: operator_bill_homes_home; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE INDEX operator_bill_homes_home ON commune_private.operator_bill_homes USING btree (home_id);


--
-- Name: operator_bills_to_send; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE INDEX operator_bills_to_send ON commune_private.operator_bills USING btree (next_attempt_at) WHERE ((status = 'open'::text) AND (sent_at IS NULL));


--
-- Name: operator_emails_waiting; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE INDEX operator_emails_waiting ON commune_private.operator_emails USING btree (next_attempt_at) WHERE (status = ANY (ARRAY['pending'::text, 'failed'::text, 'sending'::text]));


--
-- Name: operator_homes_reference; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE UNIQUE INDEX operator_homes_reference ON commune_private.operator_homes USING btree (operator_id, lower(reference)) WHERE (removed_at IS NULL);


--
-- Name: operator_log_recent; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE INDEX operator_log_recent ON commune_private.operator_log USING btree (operator_id, id DESC);


--
-- Name: operator_staff_invites_open; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE UNIQUE INDEX operator_staff_invites_open ON commune_private.operator_staff_invites USING btree (operator_id, email) WHERE (status = 'open'::text);


--
-- Name: operator_staff_one_place; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE UNIQUE INDEX operator_staff_one_place ON commune_private.operator_staff USING btree (user_id) WHERE active;


--
-- Name: phone_alerts_receipts; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE INDEX phone_alerts_receipts ON commune_private.phone_alerts USING btree (updated_at) WHERE ((status = 'sent'::text) AND (receipt_checked_at IS NULL));


--
-- Name: phone_alerts_token; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE INDEX phone_alerts_token ON commune_private.phone_alerts USING btree (token);


--
-- Name: phone_alerts_waiting; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE INDEX phone_alerts_waiting ON commune_private.phone_alerts USING btree (next_attempt_at) WHERE (status = ANY (ARRAY['pending'::text, 'failed'::text, 'sending'::text]));


--
-- Name: phones_user; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE INDEX phones_user ON commune_private.phones USING btree (user_id);


--
-- Name: repair_jobs_open; Type: INDEX; Schema: commune_private; Owner: -
--

CREATE UNIQUE INDEX repair_jobs_open ON commune_private.repair_jobs USING btree (repair_id) WHERE (ended_at IS NULL);


--
-- Name: commune_announcements_active_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX commune_announcements_active_idx ON public.commune_announcements USING btree (commune_id, created_at DESC) WHERE (archived_at IS NULL);


--
-- Name: commune_events_corrections_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX commune_events_corrections_idx ON public.commune_events USING btree (commune_id, commune_private.money_correction_reserve(kind, description, details), created_at DESC) WHERE (commune_private.money_correction_reserve(kind, description, details) IS NOT NULL);


--
-- Name: commune_events_recent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX commune_events_recent_idx ON public.commune_events USING btree (commune_id, created_at DESC);


--
-- Name: commune_invites_commune_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX commune_invites_commune_idx ON public.commune_invites USING btree (commune_id, created_at DESC);


--
-- Name: commune_invites_email_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX commune_invites_email_idx ON public.commune_invites USING btree (email, expires_at DESC) WHERE ((accepted_at IS NULL) AND (revoked_at IS NULL));


--
-- Name: commune_join_code_tries_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX commune_join_code_tries_user_idx ON public.commune_join_code_tries USING btree (user_id, tried_at DESC);


--
-- Name: commune_join_codes_commune_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX commune_join_codes_commune_idx ON public.commune_join_codes USING btree (commune_id) WHERE (revoked_at IS NULL);


--
-- Name: commune_join_codes_one_sticker; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX commune_join_codes_one_sticker ON public.commune_join_codes USING btree (commune_id) WHERE ((kind = 'sticker'::text) AND (revoked_at IS NULL));


--
-- Name: commune_join_requests_one_pending; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX commune_join_requests_one_pending ON public.commune_join_requests USING btree (commune_id, user_id) WHERE (status = 'pending'::text);


--
-- Name: commune_join_requests_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX commune_join_requests_user_idx ON public.commune_join_requests USING btree (user_id, created_at DESC);


--
-- Name: commune_members_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX commune_members_user_idx ON public.commune_members USING btree (user_id, commune_id);


--
-- Name: commune_notes_commune_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX commune_notes_commune_idx ON public.commune_notes USING btree (commune_id, created_at DESC);


--
-- Name: commune_notes_request_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX commune_notes_request_idx ON public.commune_notes USING btree (created_by, request_id) WHERE (request_id IS NOT NULL);


--
-- Name: commune_operations_commune_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX commune_operations_commune_date_idx ON public.commune_operations USING btree (commune_id, date, "time");


--
-- Name: commune_operations_request_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX commune_operations_request_idx ON public.commune_operations USING btree (created_by, request_id) WHERE (request_id IS NOT NULL);


--
-- Name: communes_created_by_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX communes_created_by_idx ON public.communes USING btree (created_by, created_at);


--
-- Name: expense_share_payment_reports_pending_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX expense_share_payment_reports_pending_idx ON public.expense_share_payment_reports USING btree (share_id) WHERE (status = 'pending'::text);


--
-- Name: expense_share_payment_reports_share_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX expense_share_payment_reports_share_idx ON public.expense_share_payment_reports USING btree (share_id, reported_at DESC);


--
-- Name: expense_share_receipts_share_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX expense_share_receipts_share_idx ON public.expense_share_receipts USING btree (share_id, recorded_at DESC);


--
-- Name: expense_shares_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX expense_shares_user_idx ON public.expense_shares USING btree (user_id, expense_id);


--
-- Name: expenses_commune_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX expenses_commune_idx ON public.expenses USING btree (commune_id, created_at DESC);


--
-- Name: expenses_recorder_request_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX expenses_recorder_request_idx ON public.expenses USING btree (recorded_by, request_id) WHERE (request_id IS NOT NULL);


--
-- Name: expenses_search_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX expenses_search_idx ON public.expenses USING gin ((((title || ' '::text) || category)) public.gin_trgm_ops);


--
-- Name: fund_commitments_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fund_commitments_user_idx ON public.fund_commitments USING btree (user_id, fund_id);


--
-- Name: fund_contributions_commitment_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fund_contributions_commitment_idx ON public.fund_contributions USING btree (commitment_id, contributed_at DESC);


--
-- Name: fund_contributions_recorder_request_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX fund_contributions_recorder_request_idx ON public.fund_contributions USING btree (recorded_by, request_id) WHERE (request_id IS NOT NULL);


--
-- Name: fund_pledge_requests_commitment_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fund_pledge_requests_commitment_idx ON public.fund_pledge_requests USING btree (commitment_id, seq);


--
-- Name: funds_commune_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX funds_commune_idx ON public.funds USING btree (commune_id, created_at DESC);


--
-- Name: funds_creator_request_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX funds_creator_request_idx ON public.funds USING btree (created_by, request_id) WHERE (request_id IS NOT NULL);


--
-- Name: funds_search_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX funds_search_idx ON public.funds USING gin (name public.gin_trgm_ops) WHERE (archived_at IS NULL);


--
-- Name: invitation_email_commune_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invitation_email_commune_idx ON public.invitation_email_deliveries USING btree (commune_id, created_at);


--
-- Name: invitation_email_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invitation_email_created_idx ON public.invitation_email_deliveries USING btree (created_at);


--
-- Name: invitation_email_recipient_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invitation_email_recipient_idx ON public.invitation_email_deliveries USING btree (recipient_email, created_at);


--
-- Name: invitation_email_sender_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invitation_email_sender_idx ON public.invitation_email_deliveries USING btree (sender_id, created_at);


--
-- Name: member_pay_links_one_preferred; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX member_pay_links_one_preferred ON public.member_pay_links USING btree (user_id) WHERE preferred;


--
-- Name: note_revisions_note_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX note_revisions_note_idx ON public.note_revisions USING btree (note_id, version DESC);


--
-- Name: notes_search_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notes_search_idx ON public.commune_notes USING gin ((((((title || ' '::text) ||
CASE
    WHEN (pill = 'Landlord'::text) THEN 'Contacts'::text
    ELSE pill
END) || ' '::text) || commune_private.note_search_excerpt(pill, body, lede, facts))) public.gin_trgm_ops);


--
-- Name: notifications_recipient_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notifications_recipient_idx ON public.notifications USING btree (recipient_user_id, created_at DESC);


--
-- Name: notifications_unread_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notifications_unread_idx ON public.notifications USING btree (recipient_user_id, commune_id) WHERE (read_at IS NULL);


--
-- Name: operation_occurrences_operation_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX operation_occurrences_operation_idx ON public.operation_occurrences USING btree (operation_id, acted_at DESC);


--
-- Name: operations_search_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX operations_search_idx ON public.commune_operations USING gin ((((title || ' '::text) || category)) public.gin_trgm_ops);


--
-- Name: recurring_bills_commune_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recurring_bills_commune_idx ON public.recurring_bills USING btree (commune_id, next_due_on);


--
-- Name: recurring_bills_request_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX recurring_bills_request_idx ON public.recurring_bills USING btree (created_by, request_id) WHERE (request_id IS NOT NULL);


--
-- Name: recurring_occurrences_expense_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recurring_occurrences_expense_idx ON public.recurring_bill_occurrences USING btree (expense_id) WHERE (expense_id IS NOT NULL);


--
-- Name: recurring_search_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recurring_search_idx ON public.recurring_bills USING gin (title public.gin_trgm_ops);


--
-- Name: reminder_email_outbox_payload_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX reminder_email_outbox_payload_idx ON public.reminder_email_outbox USING btree (created_at) WHERE (payload IS NOT NULL);


--
-- Name: reminder_email_outbox_pending_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX reminder_email_outbox_pending_idx ON public.reminder_email_outbox USING btree (next_attempt_at) WHERE (status = ANY (ARRAY['pending'::text, 'failed'::text]));


--
-- Name: reminders_commune_sender_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX reminders_commune_sender_idx ON public.reminders USING btree (commune_id, sender_user_id, created_at DESC);


--
-- Name: reminders_cooldown_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX reminders_cooldown_idx ON public.reminders USING btree (kind, source_id, recipient_user_id, created_at DESC);


--
-- Name: reminders_recipient_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX reminders_recipient_idx ON public.reminders USING btree (recipient_user_id, created_at DESC);


--
-- Name: reminders_sender_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX reminders_sender_created_idx ON public.reminders USING btree (sender_user_id, created_at DESC);


--
-- Name: reminders_sender_request_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX reminders_sender_request_idx ON public.reminders USING btree (sender_user_id, request_id) WHERE (request_id IS NOT NULL);


--
-- Name: split_templates_commune_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX split_templates_commune_idx ON public.split_templates USING btree (commune_id);


--
-- Name: templates_search_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX templates_search_idx ON public.split_templates USING gin ((((name || ' '::text) || method)) public.gin_trgm_ops) WHERE (archived_at IS NULL);


--
-- Name: admin_log keep_admin_log; Type: TRIGGER; Schema: commune_private; Owner: -
--

CREATE TRIGGER keep_admin_log BEFORE DELETE OR UPDATE ON commune_private.admin_log FOR EACH ROW EXECUTE FUNCTION commune_private.keep_admin_log();


--
-- Name: admin_log keep_admin_log_whole; Type: TRIGGER; Schema: commune_private; Owner: -
--

CREATE TRIGGER keep_admin_log_whole BEFORE TRUNCATE ON commune_private.admin_log FOR EACH STATEMENT EXECUTE FUNCTION commune_private.keep_admin_log();


--
-- Name: operator_bill_homes operator_bill_homes_keep; Type: TRIGGER; Schema: commune_private; Owner: -
--

CREATE TRIGGER operator_bill_homes_keep BEFORE DELETE OR UPDATE ON commune_private.operator_bill_homes FOR EACH ROW EXECUTE FUNCTION commune_private.keep_operator_bills();


--
-- Name: operator_bills operator_bills_keep; Type: TRIGGER; Schema: commune_private; Owner: -
--

CREATE TRIGGER operator_bills_keep BEFORE DELETE OR UPDATE ON commune_private.operator_bills FOR EACH ROW EXECUTE FUNCTION commune_private.keep_operator_bills();


--
-- Name: announcement_acknowledgements change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE ON public.announcement_acknowledgements FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('announcement_id');


--
-- Name: commune_announcements change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE ON public.commune_announcements FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('commune_id');


--
-- Name: commune_events change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE ON public.commune_events FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('commune_id');


--
-- Name: commune_invites change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE ON public.commune_invites FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('commune_id');


--
-- Name: commune_join_codes change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE ON public.commune_join_codes FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('commune_id');


--
-- Name: commune_join_requests change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE ON public.commune_join_requests FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('commune_id');


--
-- Name: commune_members change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE ON public.commune_members FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('commune_id');


--
-- Name: commune_notes change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE ON public.commune_notes FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('commune_id');


--
-- Name: commune_operations change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE ON public.commune_operations FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('commune_id');


--
-- Name: communes change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE ON public.communes FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('id');


--
-- Name: expense_revisions change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE ON public.expense_revisions FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('expense_id');


--
-- Name: expense_share_payment_reports change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE ON public.expense_share_payment_reports FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('share_id');


--
-- Name: expense_share_receipts change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE ON public.expense_share_receipts FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('share_id');


--
-- Name: expense_shares change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE ON public.expense_shares FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('expense_id');


--
-- Name: expenses change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE ON public.expenses FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('commune_id');


--
-- Name: fund_commitments change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE ON public.fund_commitments FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('fund_id');


--
-- Name: fund_contributions change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE ON public.fund_contributions FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('commitment_id');


--
-- Name: fund_pledge_requests change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE ON public.fund_pledge_requests FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('commitment_id');


--
-- Name: funds change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE ON public.funds FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('commune_id');


--
-- Name: note_revisions change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE ON public.note_revisions FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('commune_id');


--
-- Name: notifications change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE ON public.notifications FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('commune_id');


--
-- Name: operation_occurrences change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE ON public.operation_occurrences FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('commune_id');


--
-- Name: recurring_bill_occurrences change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE ON public.recurring_bill_occurrences FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('bill_id');


--
-- Name: recurring_bills change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE ON public.recurring_bills FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('commune_id');


--
-- Name: reminder_email_outbox change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE OF status, last_error ON public.reminder_email_outbox FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('reminder_id');


--
-- Name: reminders change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE ON public.reminders FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('commune_id');


--
-- Name: split_templates change_mark; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER change_mark AFTER INSERT OR DELETE OR UPDATE ON public.split_templates FOR EACH ROW EXECUTE FUNCTION commune_private.note_commune_change('commune_id');


--
-- Name: commune_members commune_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER commune_change AFTER INSERT OR UPDATE ON public.commune_members FOR EACH ROW EXECUTE FUNCTION commune_private.record_commune_change();


--
-- Name: fund_commitments commune_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER commune_change AFTER INSERT OR UPDATE ON public.fund_commitments FOR EACH ROW EXECUTE FUNCTION commune_private.record_commune_change();


--
-- Name: fund_contributions commune_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER commune_change AFTER INSERT OR UPDATE ON public.fund_contributions FOR EACH ROW EXECUTE FUNCTION commune_private.record_commune_change();


--
-- Name: funds commune_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER commune_change AFTER INSERT OR UPDATE ON public.funds FOR EACH ROW EXECUTE FUNCTION commune_private.record_commune_change();


--
-- Name: recurring_bills commune_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER commune_change AFTER INSERT OR UPDATE ON public.recurring_bills FOR EACH ROW EXECUTE FUNCTION commune_private.record_commune_change();


--
-- Name: split_templates commune_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER commune_change AFTER INSERT OR UPDATE ON public.split_templates FOR EACH ROW EXECUTE FUNCTION commune_private.record_commune_change();


--
-- Name: expenses expense_payer_matches_settlement; Type: TRIGGER; Schema: public; Owner: -
--

CREATE CONSTRAINT TRIGGER expense_payer_matches_settlement AFTER UPDATE OF paid_by_user_id ON public.expenses DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION commune_private.check_share_settlement();


--
-- Name: expenses expense_voided_closes_reports; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER expense_voided_closes_reports AFTER UPDATE OF voided_at ON public.expenses FOR EACH ROW WHEN (((old.voided_at IS NULL) AND (new.voided_at IS NOT NULL))) EXECUTE FUNCTION commune_private.close_payment_reports();


--
-- Name: commune_members keep_operators_out; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER keep_operators_out BEFORE INSERT OR UPDATE OF active ON public.commune_members FOR EACH ROW EXECUTE FUNCTION commune_private.keep_operators_out();


--
-- Name: commune_members member_departure_operations; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER member_departure_operations AFTER UPDATE OF active ON public.commune_members FOR EACH ROW WHEN ((old.active AND (NOT new.active))) EXECUTE FUNCTION commune_private.reassign_departed_member();


--
-- Name: commune_notes note_revision; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER note_revision BEFORE UPDATE ON public.commune_notes FOR EACH ROW EXECUTE FUNCTION commune_private.record_note_revision();


--
-- Name: commune_notes note_version_start; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER note_version_start BEFORE INSERT ON public.commune_notes FOR EACH ROW EXECUTE FUNCTION commune_private.start_note_version();


--
-- Name: commune_operations operation_anchor; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER operation_anchor BEFORE INSERT OR UPDATE ON public.commune_operations FOR EACH ROW EXECUTE FUNCTION commune_private.set_operation_anchor();


--
-- Name: commune_operations operation_people; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER operation_people BEFORE INSERT OR UPDATE ON public.commune_operations FOR EACH ROW EXECUTE FUNCTION commune_private.set_operation_people();


--
-- Name: commune_operations operation_version; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER operation_version BEFORE UPDATE ON public.commune_operations FOR EACH ROW EXECUTE FUNCTION commune_private.next_operation_version();


--
-- Name: commune_announcements paused_add; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER paused_add BEFORE INSERT ON public.commune_announcements FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('add');


--
-- Name: commune_notes paused_add; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER paused_add BEFORE INSERT ON public.commune_notes FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('add');


--
-- Name: commune_operations paused_add; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER paused_add BEFORE INSERT ON public.commune_operations FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('add');


--
-- Name: expenses paused_add; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER paused_add BEFORE INSERT ON public.expenses FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('add');


--
-- Name: fund_commitments paused_add; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER paused_add BEFORE INSERT ON public.fund_commitments FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('pledge');


--
-- Name: funds paused_add; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER paused_add BEFORE INSERT ON public.funds FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('add');


--
-- Name: operation_occurrences paused_add; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER paused_add BEFORE INSERT ON public.operation_occurrences FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('add');


--
-- Name: recurring_bills paused_add; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER paused_add BEFORE INSERT ON public.recurring_bills FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('add');


--
-- Name: split_templates paused_add; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER paused_add BEFORE INSERT ON public.split_templates FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('add');


--
-- Name: commune_notes paused_edit; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER paused_edit BEFORE UPDATE OF title ON public.commune_notes FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('add');


--
-- Name: commune_operations paused_edit; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER paused_edit BEFORE UPDATE OF title ON public.commune_operations FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('add');


--
-- Name: recurring_bills paused_edit; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER paused_edit BEFORE UPDATE OF title ON public.recurring_bills FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('add');


--
-- Name: split_templates paused_edit; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER paused_edit BEFORE UPDATE OF name ON public.split_templates FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('add');


--
-- Name: commune_invites paused_people; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER paused_people BEFORE INSERT ON public.commune_invites FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('people');


--
-- Name: commune_join_codes paused_people; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER paused_people BEFORE INSERT ON public.commune_join_codes FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('people');


--
-- Name: commune_join_requests paused_people; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER paused_people BEFORE INSERT ON public.commune_join_requests FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('people');


--
-- Name: commune_members plan_limits_join; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER plan_limits_join AFTER INSERT ON public.commune_members FOR EACH ROW WHEN (new.active) EXECUTE FUNCTION commune_private.check_plan_limits();


--
-- Name: commune_members plan_limits_return; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER plan_limits_return AFTER UPDATE OF active ON public.commune_members FOR EACH ROW WHEN ((new.active AND (NOT old.active))) EXECUTE FUNCTION commune_private.check_plan_limits();


--
-- Name: commune_members plan_pause_join; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER plan_pause_join AFTER INSERT ON public.commune_members FOR EACH ROW WHEN (new.active) EXECUTE FUNCTION commune_private.refuse_while_paused('people');


--
-- Name: commune_members plan_pause_return; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER plan_pause_return AFTER UPDATE OF active ON public.commune_members FOR EACH ROW WHEN ((new.active AND (NOT old.active))) EXECUTE FUNCTION commune_private.refuse_while_paused('people');


--
-- Name: expense_share_receipts receipt_event; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER receipt_event AFTER INSERT OR UPDATE ON public.expense_share_receipts FOR EACH ROW EXECUTE FUNCTION commune_private.record_receipt_event();


--
-- Name: expense_share_receipts receipt_matches_share_settlement; Type: TRIGGER; Schema: public; Owner: -
--

CREATE CONSTRAINT TRIGGER receipt_matches_share_settlement AFTER INSERT OR UPDATE ON public.expense_share_receipts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION commune_private.check_share_settlement();


--
-- Name: recurring_bills recurring_bill_version; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER recurring_bill_version BEFORE UPDATE ON public.recurring_bills FOR EACH ROW EXECUTE FUNCTION commune_private.bump_recurring_bill_version();


--
-- Name: expense_shares share_settled_closes_reports; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER share_settled_closes_reports AFTER UPDATE OF settled_minor ON public.expense_shares FOR EACH ROW WHEN ((new.settled_minor >= new.amount_minor)) EXECUTE FUNCTION commune_private.close_payment_reports();


--
-- Name: expense_shares share_settlement_matches_receipts; Type: TRIGGER; Schema: public; Owner: -
--

CREATE CONSTRAINT TRIGGER share_settlement_matches_receipts AFTER INSERT OR UPDATE ON public.expense_shares DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION commune_private.check_share_settlement();


--
-- Name: admin_work_notes admin_work_notes_work_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.admin_work_notes
    ADD CONSTRAINT admin_work_notes_work_id_fkey FOREIGN KEY (work_id) REFERENCES commune_private.admin_work(id);


--
-- Name: commune_places commune_places_commune_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.commune_places
    ADD CONSTRAINT commune_places_commune_id_fkey FOREIGN KEY (commune_id) REFERENCES public.communes(id) ON DELETE CASCADE;


--
-- Name: home_certificate_reminders home_certificate_reminders_certificate_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.home_certificate_reminders
    ADD CONSTRAINT home_certificate_reminders_certificate_id_fkey FOREIGN KEY (certificate_id) REFERENCES commune_private.home_certificates(id);


--
-- Name: home_certificates home_certificates_file_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.home_certificates
    ADD CONSTRAINT home_certificates_file_id_fkey FOREIGN KEY (file_id) REFERENCES commune_private.home_files(id);


--
-- Name: home_certificates home_certificates_home_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.home_certificates
    ADD CONSTRAINT home_certificates_home_id_fkey FOREIGN KEY (home_id) REFERENCES commune_private.operator_homes(id);


--
-- Name: home_not_residents home_not_residents_tenancy_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.home_not_residents
    ADD CONSTRAINT home_not_residents_tenancy_id_fkey FOREIGN KEY (tenancy_id) REFERENCES commune_private.home_tenancies(id) ON DELETE CASCADE;


--
-- Name: home_notice_copies home_notice_copies_notice_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.home_notice_copies
    ADD CONSTRAINT home_notice_copies_notice_id_fkey FOREIGN KEY (notice_id) REFERENCES commune_private.home_notices(id);


--
-- Name: home_notice_copies home_notice_copies_tenancy_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.home_notice_copies
    ADD CONSTRAINT home_notice_copies_tenancy_id_fkey FOREIGN KEY (tenancy_id) REFERENCES commune_private.home_tenancies(id);


--
-- Name: home_notices home_notices_operator_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.home_notices
    ADD CONSTRAINT home_notices_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES commune_private.operators(id);


--
-- Name: home_packs home_packs_operator_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.home_packs
    ADD CONSTRAINT home_packs_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES commune_private.operators(id);


--
-- Name: home_repairs home_repairs_file_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.home_repairs
    ADD CONSTRAINT home_repairs_file_id_fkey FOREIGN KEY (file_id) REFERENCES commune_private.home_files(id);


--
-- Name: home_repairs home_repairs_home_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.home_repairs
    ADD CONSTRAINT home_repairs_home_id_fkey FOREIGN KEY (home_id) REFERENCES commune_private.operator_homes(id);


--
-- Name: home_repairs home_repairs_tenancy_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.home_repairs
    ADD CONSTRAINT home_repairs_tenancy_id_fkey FOREIGN KEY (tenancy_id) REFERENCES commune_private.home_tenancies(id);


--
-- Name: home_tenancies home_tenancies_commune_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.home_tenancies
    ADD CONSTRAINT home_tenancies_commune_id_fkey FOREIGN KEY (commune_id) REFERENCES public.communes(id) ON DELETE SET NULL;


--
-- Name: home_tenancies home_tenancies_home_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.home_tenancies
    ADD CONSTRAINT home_tenancies_home_id_fkey FOREIGN KEY (home_id) REFERENCES commune_private.operator_homes(id);


--
-- Name: home_visits home_visits_home_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.home_visits
    ADD CONSTRAINT home_visits_home_id_fkey FOREIGN KEY (home_id) REFERENCES commune_private.operator_homes(id);


--
-- Name: home_visits home_visits_tenancy_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.home_visits
    ADD CONSTRAINT home_visits_tenancy_id_fkey FOREIGN KEY (tenancy_id) REFERENCES commune_private.home_tenancies(id);


--
-- Name: host_plans host_plans_last_event_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.host_plans
    ADD CONSTRAINT host_plans_last_event_id_fkey FOREIGN KEY (last_event_id) REFERENCES commune_private.store_events(event_id);


--
-- Name: invite_addressees invite_addressees_invite_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.invite_addressees
    ADD CONSTRAINT invite_addressees_invite_id_fkey FOREIGN KEY (invite_id) REFERENCES public.commune_invites(id) ON DELETE CASCADE;


--
-- Name: operator_bill_homes operator_bill_homes_bill_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.operator_bill_homes
    ADD CONSTRAINT operator_bill_homes_bill_id_fkey FOREIGN KEY (bill_id) REFERENCES commune_private.operator_bills(id);


--
-- Name: operator_bill_homes operator_bill_homes_home_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.operator_bill_homes
    ADD CONSTRAINT operator_bill_homes_home_id_fkey FOREIGN KEY (home_id) REFERENCES commune_private.operator_homes(id);


--
-- Name: operator_bills operator_bills_operator_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.operator_bills
    ADD CONSTRAINT operator_bills_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES commune_private.operators(id);


--
-- Name: operator_emails operator_emails_operator_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.operator_emails
    ADD CONSTRAINT operator_emails_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES commune_private.operators(id);


--
-- Name: operator_homes operator_homes_operator_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.operator_homes
    ADD CONSTRAINT operator_homes_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES commune_private.operators(id);


--
-- Name: operator_log operator_log_home_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.operator_log
    ADD CONSTRAINT operator_log_home_id_fkey FOREIGN KEY (home_id) REFERENCES commune_private.operator_homes(id);


--
-- Name: operator_log operator_log_operator_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.operator_log
    ADD CONSTRAINT operator_log_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES commune_private.operators(id);


--
-- Name: operator_payers operator_payers_operator_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.operator_payers
    ADD CONSTRAINT operator_payers_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES commune_private.operators(id);


--
-- Name: operator_staff_invites operator_staff_invites_operator_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.operator_staff_invites
    ADD CONSTRAINT operator_staff_invites_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES commune_private.operators(id);


--
-- Name: operator_staff operator_staff_operator_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.operator_staff
    ADD CONSTRAINT operator_staff_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES commune_private.operators(id);


--
-- Name: operators operators_document_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.operators
    ADD CONSTRAINT operators_document_id_fkey FOREIGN KEY (document_id) REFERENCES commune_private.home_files(id);


--
-- Name: phone_alerts phone_alerts_token_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.phone_alerts
    ADD CONSTRAINT phone_alerts_token_fkey FOREIGN KEY (token) REFERENCES commune_private.phones(token) ON DELETE CASCADE;


--
-- Name: repair_jobs repair_jobs_repair_id_fkey; Type: FK CONSTRAINT; Schema: commune_private; Owner: -
--

ALTER TABLE ONLY commune_private.repair_jobs
    ADD CONSTRAINT repair_jobs_repair_id_fkey FOREIGN KEY (repair_id) REFERENCES commune_private.home_repairs(id);


--
-- Name: announcement_acknowledgements announcement_acknowledgements_announcement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.announcement_acknowledgements
    ADD CONSTRAINT announcement_acknowledgements_announcement_id_fkey FOREIGN KEY (announcement_id) REFERENCES public.commune_announcements(id) ON DELETE CASCADE;


--
-- Name: commune_announcements commune_announcements_commune_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_announcements
    ADD CONSTRAINT commune_announcements_commune_id_fkey FOREIGN KEY (commune_id) REFERENCES public.communes(id) ON DELETE CASCADE;


--
-- Name: commune_events commune_events_commune_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_events
    ADD CONSTRAINT commune_events_commune_id_fkey FOREIGN KEY (commune_id) REFERENCES public.communes(id) ON DELETE CASCADE;


--
-- Name: commune_invites commune_invites_commune_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_invites
    ADD CONSTRAINT commune_invites_commune_id_fkey FOREIGN KEY (commune_id) REFERENCES public.communes(id) ON DELETE CASCADE;


--
-- Name: commune_invites commune_invites_commune_id_invited_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_invites
    ADD CONSTRAINT commune_invites_commune_id_invited_by_fkey FOREIGN KEY (commune_id, invited_by) REFERENCES public.commune_members(commune_id, user_id);


--
-- Name: commune_join_codes commune_join_codes_commune_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_join_codes
    ADD CONSTRAINT commune_join_codes_commune_id_fkey FOREIGN KEY (commune_id) REFERENCES public.communes(id) ON DELETE CASCADE;


--
-- Name: commune_join_requests commune_join_requests_code_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_join_requests
    ADD CONSTRAINT commune_join_requests_code_id_fkey FOREIGN KEY (code_id) REFERENCES public.commune_join_codes(id) ON DELETE CASCADE;


--
-- Name: commune_join_requests commune_join_requests_commune_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_join_requests
    ADD CONSTRAINT commune_join_requests_commune_id_fkey FOREIGN KEY (commune_id) REFERENCES public.communes(id) ON DELETE CASCADE;


--
-- Name: commune_members commune_members_commune_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_members
    ADD CONSTRAINT commune_members_commune_id_fkey FOREIGN KEY (commune_id) REFERENCES public.communes(id) ON DELETE CASCADE;


--
-- Name: commune_notes commune_notes_commune_id_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_notes
    ADD CONSTRAINT commune_notes_commune_id_created_by_fkey FOREIGN KEY (commune_id, created_by) REFERENCES public.commune_members(commune_id, user_id);


--
-- Name: commune_notes commune_notes_commune_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_notes
    ADD CONSTRAINT commune_notes_commune_id_fkey FOREIGN KEY (commune_id) REFERENCES public.communes(id) ON DELETE CASCADE;


--
-- Name: commune_operations commune_operations_commune_id_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_operations
    ADD CONSTRAINT commune_operations_commune_id_created_by_fkey FOREIGN KEY (commune_id, created_by) REFERENCES public.commune_members(commune_id, user_id);


--
-- Name: commune_operations commune_operations_commune_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commune_operations
    ADD CONSTRAINT commune_operations_commune_id_fkey FOREIGN KEY (commune_id) REFERENCES public.communes(id) ON DELETE CASCADE;


--
-- Name: expense_revisions expense_revisions_expense_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_revisions
    ADD CONSTRAINT expense_revisions_expense_id_fkey FOREIGN KEY (expense_id) REFERENCES public.expenses(id) ON DELETE CASCADE;


--
-- Name: expense_share_payment_reports expense_share_payment_reports_receipt_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_share_payment_reports
    ADD CONSTRAINT expense_share_payment_reports_receipt_id_fkey FOREIGN KEY (receipt_id) REFERENCES public.expense_share_receipts(id);


--
-- Name: expense_share_payment_reports expense_share_payment_reports_share_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_share_payment_reports
    ADD CONSTRAINT expense_share_payment_reports_share_id_fkey FOREIGN KEY (share_id) REFERENCES public.expense_shares(id) ON DELETE CASCADE;


--
-- Name: expense_share_receipts expense_share_receipts_share_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_share_receipts
    ADD CONSTRAINT expense_share_receipts_share_id_fkey FOREIGN KEY (share_id) REFERENCES public.expense_shares(id) ON DELETE CASCADE;


--
-- Name: expense_shares expense_shares_expense_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_shares
    ADD CONSTRAINT expense_shares_expense_id_fkey FOREIGN KEY (expense_id) REFERENCES public.expenses(id) ON DELETE CASCADE;


--
-- Name: expenses expenses_commune_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expenses
    ADD CONSTRAINT expenses_commune_id_fkey FOREIGN KEY (commune_id) REFERENCES public.communes(id) ON DELETE CASCADE;


--
-- Name: expenses expenses_commune_id_paid_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expenses
    ADD CONSTRAINT expenses_commune_id_paid_by_user_id_fkey FOREIGN KEY (commune_id, paid_by_user_id) REFERENCES public.commune_members(commune_id, user_id);


--
-- Name: fund_commitments fund_commitments_fund_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fund_commitments
    ADD CONSTRAINT fund_commitments_fund_id_fkey FOREIGN KEY (fund_id) REFERENCES public.funds(id) ON DELETE CASCADE;


--
-- Name: fund_contributions fund_contributions_commitment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fund_contributions
    ADD CONSTRAINT fund_contributions_commitment_id_fkey FOREIGN KEY (commitment_id) REFERENCES public.fund_commitments(id) ON DELETE CASCADE;


--
-- Name: fund_pledge_requests fund_pledge_requests_commitment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fund_pledge_requests
    ADD CONSTRAINT fund_pledge_requests_commitment_id_fkey FOREIGN KEY (commitment_id) REFERENCES public.fund_commitments(id) ON DELETE CASCADE;


--
-- Name: funds funds_commune_id_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.funds
    ADD CONSTRAINT funds_commune_id_created_by_fkey FOREIGN KEY (commune_id, created_by) REFERENCES public.commune_members(commune_id, user_id);


--
-- Name: funds funds_commune_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.funds
    ADD CONSTRAINT funds_commune_id_fkey FOREIGN KEY (commune_id) REFERENCES public.communes(id) ON DELETE CASCADE;


--
-- Name: invitation_email_deliveries invitation_email_deliveries_commune_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invitation_email_deliveries
    ADD CONSTRAINT invitation_email_deliveries_commune_id_fkey FOREIGN KEY (commune_id) REFERENCES public.communes(id) ON DELETE CASCADE;


--
-- Name: invitation_email_deliveries invitation_email_deliveries_invite_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invitation_email_deliveries
    ADD CONSTRAINT invitation_email_deliveries_invite_id_fkey FOREIGN KEY (invite_id) REFERENCES public.commune_invites(id) ON DELETE CASCADE;


--
-- Name: note_revisions note_revisions_commune_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.note_revisions
    ADD CONSTRAINT note_revisions_commune_id_fkey FOREIGN KEY (commune_id) REFERENCES public.communes(id) ON DELETE CASCADE;


--
-- Name: note_revisions note_revisions_note_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.note_revisions
    ADD CONSTRAINT note_revisions_note_id_fkey FOREIGN KEY (note_id) REFERENCES public.commune_notes(id) ON DELETE CASCADE;


--
-- Name: notifications notifications_commitment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_commitment_id_fkey FOREIGN KEY (commitment_id) REFERENCES public.fund_commitments(id) ON DELETE CASCADE;


--
-- Name: notifications notifications_commune_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_commune_id_fkey FOREIGN KEY (commune_id) REFERENCES public.communes(id) ON DELETE CASCADE;


--
-- Name: notifications notifications_expense_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_expense_id_fkey FOREIGN KEY (expense_id) REFERENCES public.expenses(id) ON DELETE CASCADE;


--
-- Name: notifications notifications_reminder_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_reminder_id_fkey FOREIGN KEY (reminder_id) REFERENCES public.reminders(id) ON DELETE CASCADE;


--
-- Name: operation_occurrences operation_occurrences_commune_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.operation_occurrences
    ADD CONSTRAINT operation_occurrences_commune_id_fkey FOREIGN KEY (commune_id) REFERENCES public.communes(id) ON DELETE CASCADE;


--
-- Name: operation_occurrences operation_occurrences_operation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.operation_occurrences
    ADD CONSTRAINT operation_occurrences_operation_id_fkey FOREIGN KEY (operation_id) REFERENCES public.commune_operations(id) ON DELETE CASCADE;


--
-- Name: recurring_bill_occurrences recurring_bill_occurrences_bill_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recurring_bill_occurrences
    ADD CONSTRAINT recurring_bill_occurrences_bill_id_fkey FOREIGN KEY (bill_id) REFERENCES public.recurring_bills(id);


--
-- Name: recurring_bill_occurrences recurring_bill_occurrences_expense_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recurring_bill_occurrences
    ADD CONSTRAINT recurring_bill_occurrences_expense_id_fkey FOREIGN KEY (expense_id) REFERENCES public.expenses(id);


--
-- Name: recurring_bills recurring_bills_commune_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recurring_bills
    ADD CONSTRAINT recurring_bills_commune_id_fkey FOREIGN KEY (commune_id) REFERENCES public.communes(id);


--
-- Name: recurring_bills recurring_bills_commune_id_paid_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recurring_bills
    ADD CONSTRAINT recurring_bills_commune_id_paid_by_user_id_fkey FOREIGN KEY (commune_id, paid_by_user_id) REFERENCES public.commune_members(commune_id, user_id);


--
-- Name: reminder_email_outbox reminder_email_outbox_reminder_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reminder_email_outbox
    ADD CONSTRAINT reminder_email_outbox_reminder_id_fkey FOREIGN KEY (reminder_id) REFERENCES public.reminders(id) ON DELETE CASCADE;


--
-- Name: reminders reminders_commune_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reminders
    ADD CONSTRAINT reminders_commune_id_fkey FOREIGN KEY (commune_id) REFERENCES public.communes(id) ON DELETE CASCADE;


--
-- Name: split_templates split_templates_commune_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.split_templates
    ADD CONSTRAINT split_templates_commune_id_fkey FOREIGN KEY (commune_id) REFERENCES public.communes(id);


--
-- Name: client_reports; Type: ROW SECURITY; Schema: commune_private; Owner: -
--

ALTER TABLE commune_private.client_reports ENABLE ROW LEVEL SECURITY;

--
-- Name: commune_changes; Type: ROW SECURITY; Schema: commune_private; Owner: -
--

ALTER TABLE commune_private.commune_changes ENABLE ROW LEVEL SECURITY;

--
-- Name: announcement_acknowledgements announcement_acknowledgement_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY announcement_acknowledgement_read ON public.announcement_acknowledgements FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.commune_announcements a
  WHERE ((a.id = announcement_acknowledgements.announcement_id) AND public.is_commune_member(a.commune_id)))));


--
-- Name: announcement_acknowledgements; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.announcement_acknowledgements ENABLE ROW LEVEL SECURITY;

--
-- Name: commune_announcements announcement_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY announcement_read ON public.commune_announcements FOR SELECT TO authenticated USING (public.is_commune_member(commune_id));


--
-- Name: commune_announcements; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.commune_announcements ENABLE ROW LEVEL SECURITY;

--
-- Name: commune_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.commune_events ENABLE ROW LEVEL SECURITY;

--
-- Name: commune_invites; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.commune_invites ENABLE ROW LEVEL SECURITY;

--
-- Name: commune_join_code_tries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.commune_join_code_tries ENABLE ROW LEVEL SECURITY;

--
-- Name: commune_join_codes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.commune_join_codes ENABLE ROW LEVEL SECURITY;

--
-- Name: commune_join_requests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.commune_join_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: commune_members; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.commune_members ENABLE ROW LEVEL SECURITY;

--
-- Name: commune_notes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.commune_notes ENABLE ROW LEVEL SECURITY;

--
-- Name: commune_notes commune_notes_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY commune_notes_read ON public.commune_notes FOR SELECT TO authenticated USING ((public.is_commune_member(commune_id) AND (deleted_at IS NULL)));


--
-- Name: commune_operations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.commune_operations ENABLE ROW LEVEL SECURITY;

--
-- Name: commune_operations commune_operations_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY commune_operations_read ON public.commune_operations FOR SELECT TO authenticated USING ((public.is_commune_member(commune_id) AND (deleted_at IS NULL)));


--
-- Name: communes commune_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY commune_read ON public.communes FOR SELECT TO authenticated USING ((id = ANY (( SELECT commune_private.my_commune_ids() AS my_commune_ids)::uuid[])));


--
-- Name: communes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.communes ENABLE ROW LEVEL SECURITY;

--
-- Name: email_suppressions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.email_suppressions ENABLE ROW LEVEL SECURITY;

--
-- Name: commune_events event_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY event_read ON public.commune_events FOR SELECT TO authenticated USING (public.is_commune_member(commune_id));


--
-- Name: expenses expense_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY expense_read ON public.expenses FOR SELECT TO authenticated USING (public.is_commune_member(commune_id));


--
-- Name: expense_revisions expense_revision_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY expense_revision_read ON public.expense_revisions FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.expenses e
  WHERE ((e.id = expense_revisions.expense_id) AND public.is_commune_member(e.commune_id)))));


--
-- Name: expense_revisions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.expense_revisions ENABLE ROW LEVEL SECURITY;

--
-- Name: expense_share_payment_reports; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.expense_share_payment_reports ENABLE ROW LEVEL SECURITY;

--
-- Name: expense_shares expense_share_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY expense_share_read ON public.expense_shares FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.expenses e
  WHERE ((e.id = expense_shares.expense_id) AND public.is_commune_member(e.commune_id)))));


--
-- Name: expense_share_receipts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.expense_share_receipts ENABLE ROW LEVEL SECURITY;

--
-- Name: expense_shares; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.expense_shares ENABLE ROW LEVEL SECURITY;

--
-- Name: expenses; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;

--
-- Name: fund_commitments fund_commitment_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fund_commitment_read ON public.fund_commitments FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.funds f
  WHERE ((f.id = fund_commitments.fund_id) AND public.is_commune_member(f.commune_id)))));


--
-- Name: fund_commitments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.fund_commitments ENABLE ROW LEVEL SECURITY;

--
-- Name: fund_contributions fund_contribution_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fund_contribution_read ON public.fund_contributions FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM (public.fund_commitments c
     JOIN public.funds f ON ((f.id = c.fund_id)))
  WHERE ((c.id = fund_contributions.commitment_id) AND public.is_commune_member(f.commune_id)))));


--
-- Name: fund_contributions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.fund_contributions ENABLE ROW LEVEL SECURITY;

--
-- Name: fund_pledge_requests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.fund_pledge_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: funds fund_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fund_read ON public.funds FOR SELECT TO authenticated USING (public.is_commune_member(commune_id));


--
-- Name: funds; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.funds ENABLE ROW LEVEL SECURITY;

--
-- Name: invitation_email_deliveries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.invitation_email_deliveries ENABLE ROW LEVEL SECURITY;

--
-- Name: member_pay_links; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.member_pay_links ENABLE ROW LEVEL SECURITY;

--
-- Name: commune_members member_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY member_read ON public.commune_members FOR SELECT TO authenticated USING ((commune_id = ANY (( SELECT commune_private.my_commune_ids() AS my_commune_ids)::uuid[])));


--
-- Name: note_revisions note_revision_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY note_revision_read ON public.note_revisions FOR SELECT TO authenticated USING ((public.is_commune_member(commune_id) AND (EXISTS ( SELECT 1
   FROM public.commune_notes n
  WHERE ((n.id = note_revisions.note_id) AND (n.deleted_at IS NULL))))));


--
-- Name: note_revisions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.note_revisions ENABLE ROW LEVEL SECURITY;

--
-- Name: notification_preferences; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;

--
-- Name: notifications notification_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notification_read ON public.notifications FOR SELECT TO authenticated USING ((recipient_user_id = commune_private.data_api_user_id()));


--
-- Name: notifications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

--
-- Name: recurring_bill_occurrences occurrence_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY occurrence_read ON public.recurring_bill_occurrences FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.recurring_bills b
  WHERE ((b.id = recurring_bill_occurrences.bill_id) AND public.is_commune_member(b.commune_id)))));


--
-- Name: operation_occurrences operation_occurrence_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY operation_occurrence_read ON public.operation_occurrences FOR SELECT TO authenticated USING ((public.is_commune_member(commune_id) AND (EXISTS ( SELECT 1
   FROM public.commune_operations o
  WHERE ((o.id = operation_occurrences.operation_id) AND (o.deleted_at IS NULL))))));


--
-- Name: operation_occurrences; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.operation_occurrences ENABLE ROW LEVEL SECURITY;

--
-- Name: expense_share_payment_reports payment_report_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY payment_report_read ON public.expense_share_payment_reports FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM (public.expense_shares s
     JOIN public.expenses e ON ((e.id = s.expense_id)))
  WHERE ((s.id = expense_share_payment_reports.share_id) AND public.is_commune_member(e.commune_id)))));


--
-- Name: notification_preferences preferences_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY preferences_insert ON public.notification_preferences FOR INSERT TO authenticated WITH CHECK ((user_id = commune_private.data_api_user_id()));


--
-- Name: notification_preferences preferences_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY preferences_read ON public.notification_preferences FOR SELECT TO authenticated USING ((user_id = commune_private.data_api_user_id()));


--
-- Name: notification_preferences preferences_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY preferences_update ON public.notification_preferences FOR UPDATE TO authenticated USING ((user_id = commune_private.data_api_user_id())) WITH CHECK ((user_id = commune_private.data_api_user_id()));


--
-- Name: expense_share_receipts receipt_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY receipt_read ON public.expense_share_receipts FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM (public.expense_shares s
     JOIN public.expenses e ON ((e.id = s.expense_id)))
  WHERE ((s.id = expense_share_receipts.share_id) AND public.is_commune_member(e.commune_id)))));


--
-- Name: recurring_bill_occurrences; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.recurring_bill_occurrences ENABLE ROW LEVEL SECURITY;

--
-- Name: recurring_bills; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.recurring_bills ENABLE ROW LEVEL SECURITY;

--
-- Name: recurring_bills recurring_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY recurring_read ON public.recurring_bills FOR SELECT TO authenticated USING (public.is_commune_member(commune_id));


--
-- Name: reminder_email_outbox; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.reminder_email_outbox ENABLE ROW LEVEL SECURITY;

--
-- Name: reminders reminder_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY reminder_read ON public.reminders FOR SELECT TO authenticated USING (((sender_user_id = commune_private.data_api_user_id()) OR (recipient_user_id = commune_private.data_api_user_id())));


--
-- Name: reminders; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.reminders ENABLE ROW LEVEL SECURITY;

--
-- Name: split_templates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.split_templates ENABLE ROW LEVEL SECURITY;

--
-- Name: split_templates template_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY template_read ON public.split_templates FOR SELECT TO authenticated USING (public.is_commune_member(commune_id));


--
-- Name: SCHEMA commune_private; Type: ACL; Schema: -; Owner: -
--

GRANT USAGE ON SCHEMA commune_private TO authenticated;


--
-- Name: SCHEMA public; Type: ACL; Schema: -; Owner: -
--

GRANT USAGE ON SCHEMA public TO authenticated;


--
-- Name: FUNCTION gtrgm_in(cstring); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.gtrgm_in(cstring) FROM PUBLIC;


--
-- Name: FUNCTION gtrgm_out(public.gtrgm); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.gtrgm_out(public.gtrgm) FROM PUBLIC;


--
-- Name: FUNCTION account_for_phone(p_phone text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.account_for_phone(p_phone text) FROM PUBLIC;


--
-- Name: FUNCTION accounts(p_ids text[]); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.accounts(p_ids text[]) FROM PUBLIC;


--
-- Name: FUNCTION activity_record_type(p_event_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.activity_record_type(p_event_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION add_member_by_code(p_commune_id uuid, p_user_id text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.add_member_by_code(p_commune_id uuid, p_user_id text) FROM PUBLIC;


--
-- Name: FUNCTION admin_actor(p_roles text[]); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.admin_actor(p_roles text[]) FROM PUBLIC;


--
-- Name: FUNCTION admin_named(p_subject text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.admin_named(p_subject text) FROM PUBLIC;


--
-- Name: FUNCTION admin_note(p_actor text, p_action text, p_subject text, p_detail text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.admin_note(p_actor text, p_action text, p_subject text, p_detail text) FROM PUBLIC;


--
-- Name: FUNCTION admin_sees_work(p_role text, p_kind text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.admin_sees_work(p_role text, p_kind text) FROM PUBLIC;


--
-- Name: FUNCTION announcement_result(p_id uuid, p_duplicate boolean); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.announcement_result(p_id uuid, p_duplicate boolean) FROM PUBLIC;


--
-- Name: FUNCTION answer_repair(p_repair commune_private.home_repairs, p_expected_version integer, p_fixed boolean, p_on date, p_from smallint, p_message text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.answer_repair(p_repair commune_private.home_repairs, p_expected_version integer, p_fixed boolean, p_on date, p_from smallint, p_message text) FROM PUBLIC;


--
-- Name: FUNCTION answer_repair_job(p_token text, p_expected_version integer, p_fixed boolean, p_on date, p_from smallint); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.answer_repair_job(p_token text, p_expected_version integer, p_fixed boolean, p_on date, p_from smallint) FROM PUBLIC;


--
-- Name: FUNCTION bump_recurring_bill_version(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.bump_recurring_bill_version() FROM PUBLIC;


--
-- Name: FUNCTION change_mark(p_commune_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.change_mark(p_commune_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION check_plan_limits(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.check_plan_limits() FROM PUBLIC;


--
-- Name: FUNCTION check_share_settlement(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.check_share_settlement() FROM PUBLIC;


--
-- Name: FUNCTION claim_operator_bill(p_operator_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.claim_operator_bill(p_operator_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION close_payment_reports(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.close_payment_reports() FROM PUBLIC;


--
-- Name: FUNCTION commune_host(p_commune_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.commune_host(p_commune_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION commune_operator(p_commune_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.commune_operator(p_commune_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION commune_pause(p_commune_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.commune_pause(p_commune_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION commune_tenancy(p_commune_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.commune_tenancy(p_commune_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION confirm_phone(p_user_id text, p_phone text, p_by text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.confirm_phone(p_user_id text, p_phone text, p_by text) FROM PUBLIC;


--
-- Name: FUNCTION currency_locked_by(p_commune_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.currency_locked_by(p_commune_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION data_api_user_id(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.data_api_user_id() FROM PUBLIC;
GRANT ALL ON FUNCTION commune_private.data_api_user_id() TO authenticated;


--
-- Name: FUNCTION done_without_names(p_done jsonb, p_names text[]); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.done_without_names(p_done jsonb, p_names text[]) FROM PUBLIC;


--
-- Name: FUNCTION e164_phone(p_phone text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.e164_phone(p_phone text) FROM PUBLIC;


--
-- Name: FUNCTION email_hash(p_email text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.email_hash(p_email text) FROM PUBLIC;


--
-- Name: FUNCTION enough_notice(p_on date, p_from smallint); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.enough_notice(p_on date, p_from smallint) FROM PUBLIC;


--
-- Name: FUNCTION erase_commune(p_commune_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.erase_commune(p_commune_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION erase_from_admin(p_user_id text, p_email text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.erase_from_admin(p_user_id text, p_email text) FROM PUBLIC;


--
-- Name: FUNCTION erase_from_operators(p_user_id text, p_email text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.erase_from_operators(p_user_id text, p_email text) FROM PUBLIC;


--
-- Name: FUNCTION erase_member_name(p_commune_id uuid, p_user_id text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.erase_member_name(p_commune_id uuid, p_user_id text) FROM PUBLIC;


--
-- Name: FUNCTION erase_sign_in(p_user_id text, p_email text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.erase_sign_in(p_user_id text, p_email text) FROM PUBLIC;


--
-- Name: FUNCTION expense_history(p_commune_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.expense_history(p_commune_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION expense_is_voided(p_expense_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.expense_is_voided(p_expense_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION expense_records(p_ids uuid[]); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.expense_records(p_ids uuid[]) FROM PUBLIC;


--
-- Name: FUNCTION expense_state(p_expense_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.expense_state(p_expense_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION expense_window_start(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.expense_window_start() FROM PUBLIC;


--
-- Name: FUNCTION find_accounts(p_like text, p_most integer); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.find_accounts(p_like text, p_most integer) FROM PUBLIC;


--
-- Name: FUNCTION format_money(p_minor bigint, p_currency text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.format_money(p_minor bigint, p_currency text) FROM PUBLIC;


--
-- Name: FUNCTION home_file_access(p_file_id uuid, p_user_id text, p_store boolean); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.home_file_access(p_file_id uuid, p_user_id text, p_store boolean) FROM PUBLIC;


--
-- Name: FUNCTION home_file_erased(p_file_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.home_file_erased(p_file_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION home_file_stored(p_file_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.home_file_stored(p_file_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION home_operator(p_home_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.home_operator(p_home_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION home_people(p_tenancy_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.home_people(p_tenancy_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION home_people_limit(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.home_people_limit() FROM PUBLIC;


--
-- Name: FUNCTION home_tenancy_now(p_home_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.home_tenancy_now(p_home_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION host_communes(p_host text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.host_communes(p_host text) FROM PUBLIC;


--
-- Name: FUNCTION host_places(p_host text, p_communes integer); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.host_places(p_host text, p_communes integer) FROM PUBLIC;


--
-- Name: FUNCTION is_email(p_text text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.is_email(p_text text) FROM PUBLIC;


--
-- Name: FUNCTION keep_admin_log(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.keep_admin_log() FROM PUBLIC;


--
-- Name: FUNCTION keep_operator_bills(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.keep_operator_bills() FROM PUBLIC;


--
-- Name: FUNCTION keep_operators_out(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.keep_operators_out() FROM PUBLIC;


--
-- Name: FUNCTION live_join_code(p_token text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.live_join_code(p_token text) FROM PUBLIC;


--
-- Name: FUNCTION lock_fund_membership(p_fund_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.lock_fund_membership(p_fund_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION looks_like_address(p_text text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.looks_like_address(p_text text) FROM PUBLIC;


--
-- Name: FUNCTION looks_like_contact(p_text text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.looks_like_contact(p_text text) FROM PUBLIC;


--
-- Name: FUNCTION mail_operator_payers(p_operator_id uuid, p_kind text, p_queued_by text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.mail_operator_payers(p_operator_id uuid, p_kind text, p_queued_by text) FROM PUBLIC;


--
-- Name: FUNCTION make_operator_bills(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.make_operator_bills() FROM PUBLIC;


--
-- Name: FUNCTION masked_address(p_email text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.masked_address(p_email text) FROM PUBLIC;


--
-- Name: FUNCTION member_by_name(p_commune_id uuid, p_name text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.member_by_name(p_commune_id uuid, p_name text) FROM PUBLIC;


--
-- Name: FUNCTION member_name(p_user_id text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.member_name(p_user_id text) FROM PUBLIC;


--
-- Name: FUNCTION member_names(p_commune_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.member_names(p_commune_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION money_correction_reserve(p_kind text, p_description text, p_details jsonb); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.money_correction_reserve(p_kind text, p_description text, p_details jsonb) FROM PUBLIC;


--
-- Name: FUNCTION month_end(p_day date); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.month_end(p_day date) FROM PUBLIC;


--
-- Name: FUNCTION my_commune_ids(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.my_commune_ids() FROM PUBLIC;
GRANT ALL ON FUNCTION commune_private.my_commune_ids() TO authenticated;


--
-- Name: FUNCTION new_join_short_code(p_commune_name text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.new_join_short_code(p_commune_name text) FROM PUBLIC;


--
-- Name: FUNCTION next_in_rotation(p_commune_id uuid, p_rotation jsonb, p_current text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.next_in_rotation(p_commune_id uuid, p_rotation jsonb, p_current text) FROM PUBLIC;


--
-- Name: FUNCTION next_operation_version(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.next_operation_version() FROM PUBLIC;


--
-- Name: FUNCTION normalised_email(p_email text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.normalised_email(p_email text) FROM PUBLIC;


--
-- Name: FUNCTION note_commune_change(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.note_commune_change() FROM PUBLIC;


--
-- Name: FUNCTION note_content(p_title text, p_pill text, p_kicker text, p_lede text, p_body text, p_facts jsonb); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.note_content(p_title text, p_pill text, p_kicker text, p_lede text, p_body text, p_facts jsonb) FROM PUBLIC;


--
-- Name: FUNCTION note_search_excerpt(p_pill text, p_body text, p_lede text, p_facts jsonb); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.note_search_excerpt(p_pill text, p_body text, p_lede text, p_facts jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION commune_private.note_search_excerpt(p_pill text, p_body text, p_lede text, p_facts jsonb) TO authenticated;


--
-- Name: FUNCTION notify_home(p_commune_id uuid, p_kind text, p_detail text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.notify_home(p_commune_id uuid, p_kind text, p_detail text) FROM PUBLIC;


--
-- Name: FUNCTION notify_ledger(p_commune_id uuid, p_recipient text, p_kind text, p_expense_id uuid, p_actor text, p_amount_minor bigint, p_detail text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.notify_ledger(p_commune_id uuid, p_recipient text, p_kind text, p_expense_id uuid, p_actor text, p_amount_minor bigint, p_detail text) FROM PUBLIC;


--
-- Name: FUNCTION notify_pledge(p_commune_id uuid, p_recipient text, p_kind text, p_commitment_id uuid, p_actor text, p_amount_minor bigint, p_detail text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.notify_pledge(p_commune_id uuid, p_recipient text, p_kind text, p_commitment_id uuid, p_actor text, p_amount_minor bigint, p_detail text) FROM PUBLIC;


--
-- Name: FUNCTION occurrence_reason(p_reason text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.occurrence_reason(p_reason text) FROM PUBLIC;


--
-- Name: FUNCTION occurrence_result(p_id uuid, p_duplicate boolean, p_operation_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.occurrence_result(p_id uuid, p_duplicate boolean, p_operation_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION operation_content(p_kind text, p_category text, p_title text, p_date date, p_time time without time zone, p_all_day boolean, p_assignee_id text, p_rotation_ids jsonb, p_repeat text, p_notes text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.operation_content(p_kind text, p_category text, p_title text, p_date date, p_time time without time zone, p_all_day boolean, p_assignee_id text, p_rotation_ids jsonb, p_repeat text, p_notes text) FROM PUBLIC;


--
-- Name: FUNCTION operator_answer(p_request_id uuid, p_command text, p_result jsonb); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.operator_answer(p_request_id uuid, p_command text, p_result jsonb) FROM PUBLIC;


--
-- Name: FUNCTION operator_bill_progress(p_bill_id uuid, p_invoice_id text, p_invoice_url text, p_sent boolean, p_error text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.operator_bill_progress(p_bill_id uuid, p_invoice_id text, p_invoice_url text, p_sent boolean, p_error text) FROM PUBLIC;


--
-- Name: FUNCTION operator_billable_homes(p_operator_id uuid, p_month date); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.operator_billable_homes(p_operator_id uuid, p_month date) FROM PUBLIC;


--
-- Name: FUNCTION operator_command(p_request_id uuid, p_command text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.operator_command(p_request_id uuid, p_command text) FROM PUBLIC;


--
-- Name: FUNCTION operator_email_details(p_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.operator_email_details(p_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION operator_for(p_roles text[], p_approved boolean); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.operator_for(p_roles text[], p_approved boolean) FROM PUBLIC;


--
-- Name: FUNCTION operator_home(p_operator_id uuid, p_home_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.operator_home(p_operator_id uuid, p_home_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION operator_in_grace(p_failed_at timestamp with time zone); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.operator_in_grace(p_failed_at timestamp with time zone) FROM PUBLIC;


--
-- Name: FUNCTION operator_note(p_operator_id uuid, p_actor text, p_kind text, p_home_id uuid, p_detail text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.operator_note(p_operator_id uuid, p_actor text, p_kind text, p_home_id uuid, p_detail text) FROM PUBLIC;


--
-- Name: FUNCTION operator_payer(p_user_id text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.operator_payer(p_user_id text) FROM PUBLIC;


--
-- Name: FUNCTION operator_payment_failed(p_bill_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.operator_payment_failed(p_bill_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION operator_quote(p_homes integer, p_month date); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.operator_quote(p_homes integer, p_month date) FROM PUBLIC;


--
-- Name: FUNCTION pay_links_for(p_user_id text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.pay_links_for(p_user_id text) FROM PUBLIC;


--
-- Name: FUNCTION payment_report_result(p_id uuid, p_duplicate boolean); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.payment_report_result(p_id uuid, p_duplicate boolean) FROM PUBLIC;


--
-- Name: FUNCTION pays_for_operator(p_operator_id uuid, p_user_id text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.pays_for_operator(p_operator_id uuid, p_user_id text) FROM PUBLIC;


--
-- Name: FUNCTION place_of(p_text text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.place_of(p_text text) FROM PUBLIC;


--
-- Name: FUNCTION plan_covers(p_status text, p_ends timestamp with time zone); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.plan_covers(p_status text, p_ends timestamp with time zone) FROM PUBLIC;


--
-- Name: FUNCTION plan_limits(p_plan text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.plan_limits(p_plan text) FROM PUBLIC;


--
-- Name: FUNCTION plan_notice_details(p_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.plan_notice_details(p_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION project_share_settlement(p_share_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.project_share_settlement(p_share_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION prune_delivery_records(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.prune_delivery_records() FROM PUBLIC;


--
-- Name: FUNCTION queue_certificate_reminders(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.queue_certificate_reminders() FROM PUBLIC;


--
-- Name: FUNCTION queue_payment_reminders(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.queue_payment_reminders() FROM PUBLIC;


--
-- Name: FUNCTION queue_phone_alerts(p_people text[], p_kind text, p_title text, p_body text, p_opens text, p_commune_id uuid, p_urgent boolean); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.queue_phone_alerts(p_people text[], p_kind text, p_title text, p_body text, p_opens text, p_commune_id uuid, p_urgent boolean) FROM PUBLIC;


--
-- Name: FUNCTION queue_plan_notices(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.queue_plan_notices() FROM PUBLIC;


--
-- Name: FUNCTION read_places(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.read_places() FROM PUBLIC;


--
-- Name: FUNCTION reassign_departed_member(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.reassign_departed_member() FROM PUBLIC;


--
-- Name: FUNCTION record_commune_change(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.record_commune_change() FROM PUBLIC;


--
-- Name: FUNCTION record_note_revision(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.record_note_revision() FROM PUBLIC;


--
-- Name: FUNCTION record_operator_card(p_event_id text, p_customer_id text, p_brand text, p_last4 text, p_user_id text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.record_operator_card(p_event_id text, p_customer_id text, p_brand text, p_last4 text, p_user_id text) FROM PUBLIC;


--
-- Name: FUNCTION record_operator_payment(p_event_id text, p_invoice_id text, p_paid boolean, p_invoice_url text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.record_operator_payment(p_event_id text, p_invoice_id text, p_paid boolean, p_invoice_url text) FROM PUBLIC;


--
-- Name: FUNCTION record_receipt_event(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.record_receipt_event() FROM PUBLIC;


--
-- Name: FUNCTION record_store_event(p_event jsonb); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.record_store_event(p_event jsonb) FROM PUBLIC;


--
-- Name: FUNCTION recurring_bill_result(p_id uuid, p_duplicate boolean); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.recurring_bill_result(p_id uuid, p_duplicate boolean) FROM PUBLIC;


--
-- Name: FUNCTION recurring_departed_names(p_commune_id uuid, p_paid_by text, p_shares jsonb); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.recurring_departed_names(p_commune_id uuid, p_paid_by text, p_shares jsonb) FROM PUBLIC;


--
-- Name: FUNCTION recurring_next_due(p_frequency text, p_due date, p_anchor_day integer); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.recurring_next_due(p_frequency text, p_due date, p_anchor_day integer) FROM PUBLIC;


--
-- Name: FUNCTION recurring_period_result(p_bill_id uuid, p_due date, p_duplicate boolean); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.recurring_period_result(p_bill_id uuid, p_due date, p_duplicate boolean) FROM PUBLIC;


--
-- Name: FUNCTION refuse_while_paused(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.refuse_while_paused() FROM PUBLIC;


--
-- Name: FUNCTION reminder_email_state(p_reminder_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.reminder_email_state(p_reminder_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION repair_job(p_token text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.repair_job(p_token text) FROM PUBLIC;


--
-- Name: FUNCTION repair_job_ends(p_job commune_private.repair_jobs, p_repair commune_private.home_repairs); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.repair_job_ends(p_job commune_private.repair_jobs, p_repair commune_private.home_repairs) FROM PUBLIC;


--
-- Name: FUNCTION report_text(p_text text, p_limit integer); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.report_text(p_text text, p_limit integer) FROM PUBLIC;


--
-- Name: FUNCTION resident_tenancy(p_commune_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.resident_tenancy(p_commune_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION revoke_orphaned_invites(p_commune_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.revoke_orphaned_invites(p_commune_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION save_operator_customer(p_operator_id uuid, p_customer_id text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.save_operator_customer(p_operator_id uuid, p_customer_id text) FROM PUBLIC;


--
-- Name: FUNCTION scale_recurring_shares(p_shares jsonb, p_amount_minor bigint); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.scale_recurring_shares(p_shares jsonb, p_amount_minor bigint) FROM PUBLIC;


--
-- Name: FUNCTION send_home_invite(p_operator_id uuid, p_home commune_private.operator_homes, p_email text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.send_home_invite(p_operator_id uuid, p_home commune_private.operator_homes, p_email text) FROM PUBLIC;


--
-- Name: FUNCTION set_operation_anchor(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.set_operation_anchor() FROM PUBLIC;


--
-- Name: FUNCTION set_operation_people(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.set_operation_people() FROM PUBLIC;


--
-- Name: FUNCTION set_operator_prices(p_bands jsonb, p_from_on date); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.set_operator_prices(p_bands jsonb, p_from_on date) FROM PUBLIC;


--
-- Name: FUNCTION snapshot_announcements(p_commune_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.snapshot_announcements(p_commune_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION snapshot_expense_ids(p_commune_id uuid, p_since timestamp with time zone); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.snapshot_expense_ids(p_commune_id uuid, p_since timestamp with time zone) FROM PUBLIC;


--
-- Name: FUNCTION snapshot_expenses(p_commune_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.snapshot_expenses(p_commune_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION snapshot_notifications(p_commune_id uuid, p_actor text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.snapshot_notifications(p_commune_id uuid, p_actor text) FROM PUBLIC;


--
-- Name: FUNCTION snapshot_operations(p_commune_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.snapshot_operations(p_commune_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION snapshot_pay_links(p_commune_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.snapshot_pay_links(p_commune_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION snapshot_sent_reminders(p_commune_id uuid, p_actor text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.snapshot_sent_reminders(p_commune_id uuid, p_actor text) FROM PUBLIC;


--
-- Name: FUNCTION start_note_version(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.start_note_version() FROM PUBLIC;


--
-- Name: FUNCTION tenancy_live(p_status text, p_ends_on date, p_commune_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.tenancy_live(p_status text, p_ends_on date, p_commune_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION typed_join_code(p_code text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.typed_join_code(p_code text) FROM PUBLIC;


--
-- Name: FUNCTION uk_today(); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.uk_today() FROM PUBLIC;


--
-- Name: FUNCTION uncovered_reason(p_commune_id uuid); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.uncovered_reason(p_commune_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION unread_notice_count(p_commune_id uuid, p_user_id text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.unread_notice_count(p_commune_id uuid, p_user_id text) FROM PUBLIC;


--
-- Name: FUNCTION use_home_file(p_file_id uuid, p_kind text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.use_home_file(p_file_id uuid, p_kind text) FROM PUBLIC;


--
-- Name: FUNCTION validate_expense_split(p_commune_id uuid, p_amount bigint, p_shares jsonb); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.validate_expense_split(p_commune_id uuid, p_amount bigint, p_shares jsonb) FROM PUBLIC;


--
-- Name: FUNCTION verified_email(p_user_id text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.verified_email(p_user_id text) FROM PUBLIC;


--
-- Name: FUNCTION visit_words(p_on date, p_from smallint); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.visit_words(p_on date, p_from smallint) FROM PUBLIC;


--
-- Name: FUNCTION withdraw_member(p_commune_id uuid, p_user_id text); Type: ACL; Schema: commune_private; Owner: -
--

REVOKE ALL ON FUNCTION commune_private.withdraw_member(p_commune_id uuid, p_user_id text) FROM PUBLIC;


--
-- Name: FUNCTION accept_commune_invite(p_token text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.accept_commune_invite(p_token text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.accept_commune_invite(p_token text) TO authenticated;


--
-- Name: FUNCTION accept_my_invite(p_invite_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.accept_my_invite(p_invite_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.accept_my_invite(p_invite_id uuid) TO authenticated;


--
-- Name: FUNCTION acknowledge_announcement(p_announcement_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.acknowledge_announcement(p_announcement_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.acknowledge_announcement(p_announcement_id uuid) TO authenticated;


--
-- Name: FUNCTION add_admin_work(p_title text, p_detail text, p_town text, p_holder text, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.add_admin_work(p_title text, p_detail text, p_town text, p_holder text, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.add_admin_work(p_title text, p_detail text, p_town text, p_holder text, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION add_home_certificate(p_home_id uuid, p_kind text, p_checked_on date, p_due_on date, p_file_id uuid, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.add_home_certificate(p_home_id uuid, p_kind text, p_checked_on date, p_due_on date, p_file_id uuid, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.add_home_certificate(p_home_id uuid, p_kind text, p_checked_on date, p_due_on date, p_file_id uuid, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION add_operator_homes(p_homes jsonb, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.add_operator_homes(p_homes jsonb, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.add_operator_homes(p_homes jsonb, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION admin_allow_mail(p_user_id text, p_reason text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_allow_mail(p_user_id text, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_allow_mail(p_user_id text, p_reason text) TO authenticated;


--
-- Name: FUNCTION admin_board(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_board() FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_board() TO authenticated;


--
-- Name: FUNCTION admin_find_people(p_query text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_find_people(p_query text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_find_people(p_query text) TO authenticated;


--
-- Name: FUNCTION admin_health(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_health() FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_health() TO authenticated;


--
-- Name: FUNCTION admin_local(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_local() FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_local() TO authenticated;


--
-- Name: FUNCTION admin_me(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_me() FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_me() TO authenticated;


--
-- Name: FUNCTION admin_money(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_money() FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_money() TO authenticated;


--
-- Name: FUNCTION admin_overview(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_overview() FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_overview() TO authenticated;


--
-- Name: FUNCTION admin_people(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_people() FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_people() TO authenticated;


--
-- Name: FUNCTION admin_person(p_user_id text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_person(p_user_id text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_person(p_user_id text) TO authenticated;


--
-- Name: FUNCTION admin_switches(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_switches() FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_switches() TO authenticated;


--
-- Name: FUNCTION admin_watch(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_watch() FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_watch() TO authenticated;


--
-- Name: FUNCTION answer_home_invite(p_invite_id uuid, p_accept boolean, p_commune_id uuid, p_name text, p_elsewhere text[], p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.answer_home_invite(p_invite_id uuid, p_accept boolean, p_commune_id uuid, p_name text, p_elsewhere text[], p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.answer_home_invite(p_invite_id uuid, p_accept boolean, p_commune_id uuid, p_name text, p_elsewhere text[], p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION answer_home_repair(p_repair_id uuid, p_expected_version integer, p_fixed boolean, p_on date, p_from smallint, p_message text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.answer_home_repair(p_repair_id uuid, p_expected_version integer, p_fixed boolean, p_on date, p_from smallint, p_message text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.answer_home_repair(p_repair_id uuid, p_expected_version integer, p_fixed boolean, p_on date, p_from smallint, p_message text) TO authenticated;


--
-- Name: FUNCTION answer_home_visit(p_visit_id uuid, p_on date, p_from smallint, p_expected_version integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.answer_home_visit(p_visit_id uuid, p_on date, p_from smallint, p_expected_version integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.answer_home_visit(p_visit_id uuid, p_on date, p_from smallint, p_expected_version integer) TO authenticated;


--
-- Name: FUNCTION answer_operator_staff_invite(p_invite_id uuid, p_accept boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.answer_operator_staff_invite(p_invite_id uuid, p_accept boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.answer_operator_staff_invite(p_invite_id uuid, p_accept boolean) TO authenticated;


--
-- Name: FUNCTION archive_announcement(p_announcement_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.archive_announcement(p_announcement_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.archive_announcement(p_announcement_id uuid) TO authenticated;


--
-- Name: FUNCTION armor(bytea); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.armor(bytea) FROM PUBLIC;


--
-- Name: FUNCTION armor(bytea, text[], text[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.armor(bytea, text[], text[]) FROM PUBLIC;


--
-- Name: FUNCTION ask_home_visit(p_home_id uuid, p_why text, p_on date, p_from smallint, p_visit_id uuid, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.ask_home_visit(p_home_id uuid, p_why text, p_on date, p_from smallint, p_visit_id uuid, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.ask_home_visit(p_home_id uuid, p_why text, p_on date, p_from smallint, p_visit_id uuid, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION cancel_join_request(p_join_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.cancel_join_request(p_join_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.cancel_join_request(p_join_request_id uuid) TO authenticated;


--
-- Name: FUNCTION change_admin(p_user_id text, p_role text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.change_admin(p_user_id text, p_role text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.change_admin(p_user_id text, p_role text) TO authenticated;


--
-- Name: FUNCTION change_home_repair(p_repair_id uuid, p_action text, p_expected_version integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.change_home_repair(p_repair_id uuid, p_action text, p_expected_version integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.change_home_repair(p_repair_id uuid, p_action text, p_expected_version integer) TO authenticated;


--
-- Name: FUNCTION change_home_visit(p_visit_id uuid, p_action text, p_expected_version integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.change_home_visit(p_visit_id uuid, p_action text, p_expected_version integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.change_home_visit(p_visit_id uuid, p_action text, p_expected_version integer) TO authenticated;


--
-- Name: FUNCTION change_operator_home(p_home_id uuid, p_action text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.change_operator_home(p_home_id uuid, p_action text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.change_operator_home(p_home_id uuid, p_action text) TO authenticated;


--
-- Name: FUNCTION change_operator_staff(p_user_id text, p_role text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.change_operator_staff(p_user_id text, p_role text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.change_operator_staff(p_user_id text, p_role text) TO authenticated;


--
-- Name: FUNCTION commune_expense_page(p_commune_id uuid, p_before date, p_months integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.commune_expense_page(p_commune_id uuid, p_before date, p_months integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.commune_expense_page(p_commune_id uuid, p_before date, p_months integer) TO authenticated;


--
-- Name: FUNCTION commune_expense_records(p_commune_id uuid, p_ids uuid[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.commune_expense_records(p_commune_id uuid, p_ids uuid[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.commune_expense_records(p_commune_id uuid, p_ids uuid[]) TO authenticated;


--
-- Name: FUNCTION commune_join_state(p_commune_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.commune_join_state(p_commune_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.commune_join_state(p_commune_id uuid) TO authenticated;


--
-- Name: FUNCTION commune_plan(p_commune_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.commune_plan(p_commune_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.commune_plan(p_commune_id uuid) TO authenticated;


--
-- Name: FUNCTION commune_snapshot(p_commune_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.commune_snapshot(p_commune_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.commune_snapshot(p_commune_id uuid) TO authenticated;


--
-- Name: FUNCTION commune_summary(p_commune_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.commune_summary(p_commune_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.commune_summary(p_commune_id uuid) TO authenticated;


--
-- Name: FUNCTION confirm_expense_share(p_share_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.confirm_expense_share(p_share_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.confirm_expense_share(p_share_id uuid) TO authenticated;


--
-- Name: FUNCTION correct_expense(p_expense_id uuid, p_expected_version integer, p_title text, p_amount_minor bigint, p_shares jsonb, p_due_on date, p_paid_by text, p_category text, p_reason text, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.correct_expense(p_expense_id uuid, p_expected_version integer, p_title text, p_amount_minor bigint, p_shares jsonb, p_due_on date, p_paid_by text, p_category text, p_reason text, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.correct_expense(p_expense_id uuid, p_expected_version integer, p_title text, p_amount_minor bigint, p_shares jsonb, p_due_on date, p_paid_by text, p_category text, p_reason text, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION create_commune(p_name text, p_kind text, p_currency text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.create_commune(p_name text, p_kind text, p_currency text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_commune(p_name text, p_kind text, p_currency text) TO authenticated;


--
-- Name: FUNCTION create_commune_invite(p_commune_id uuid, p_email text, p_role text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.create_commune_invite(p_commune_id uuid, p_email text, p_role text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_commune_invite(p_commune_id uuid, p_email text, p_role text) TO authenticated;


--
-- Name: FUNCTION create_commune_with_location(p_name text, p_kind text, p_currency text, p_address text, p_destination text, p_stay_name text, p_stay_address text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.create_commune_with_location(p_name text, p_kind text, p_currency text, p_address text, p_destination text, p_stay_name text, p_stay_address text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_commune_with_location(p_name text, p_kind text, p_currency text, p_address text, p_destination text, p_stay_name text, p_stay_address text) TO authenticated;


--
-- Name: FUNCTION create_expense(p_commune_id uuid, p_title text, p_amount_minor bigint, p_shares jsonb, p_due_on date); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.create_expense(p_commune_id uuid, p_title text, p_amount_minor bigint, p_shares jsonb, p_due_on date) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_expense(p_commune_id uuid, p_title text, p_amount_minor bigint, p_shares jsonb, p_due_on date) TO authenticated;


--
-- Name: FUNCTION create_expense_command(p_commune_id uuid, p_title text, p_amount_minor bigint, p_shares jsonb, p_due_on date, p_paid_by text, p_category text, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.create_expense_command(p_commune_id uuid, p_title text, p_amount_minor bigint, p_shares jsonb, p_due_on date, p_paid_by text, p_category text, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_expense_command(p_commune_id uuid, p_title text, p_amount_minor bigint, p_shares jsonb, p_due_on date, p_paid_by text, p_category text, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION create_expense_for(p_commune_id uuid, p_title text, p_amount_minor bigint, p_shares jsonb, p_due_on date, p_paid_by text, p_category text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.create_expense_for(p_commune_id uuid, p_title text, p_amount_minor bigint, p_shares jsonb, p_due_on date, p_paid_by text, p_category text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_expense_for(p_commune_id uuid, p_title text, p_amount_minor bigint, p_shares jsonb, p_due_on date, p_paid_by text, p_category text) TO authenticated;


--
-- Name: FUNCTION create_fund(p_commune_id uuid, p_name text, p_target_minor bigint); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.create_fund(p_commune_id uuid, p_name text, p_target_minor bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_fund(p_commune_id uuid, p_name text, p_target_minor bigint) TO authenticated;


--
-- Name: FUNCTION create_fund_command(p_commune_id uuid, p_name text, p_target_minor bigint, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.create_fund_command(p_commune_id uuid, p_name text, p_target_minor bigint, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_fund_command(p_commune_id uuid, p_name text, p_target_minor bigint, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION create_join_code(p_commune_id uuid, p_kind text, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.create_join_code(p_commune_id uuid, p_kind text, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_join_code(p_commune_id uuid, p_kind text, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION create_note(p_commune_id uuid, p_title text, p_pill text, p_kicker text, p_lede text, p_body text, p_facts jsonb, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.create_note(p_commune_id uuid, p_title text, p_pill text, p_kicker text, p_lede text, p_body text, p_facts jsonb, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_note(p_commune_id uuid, p_title text, p_pill text, p_kicker text, p_lede text, p_body text, p_facts jsonb, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION create_operation(p_commune_id uuid, p_kind text, p_category text, p_title text, p_date date, p_time time without time zone, p_all_day boolean, p_assignee_id text, p_rotation_ids jsonb, p_repeat text, p_notes text, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.create_operation(p_commune_id uuid, p_kind text, p_category text, p_title text, p_date date, p_time time without time zone, p_all_day boolean, p_assignee_id text, p_rotation_ids jsonb, p_repeat text, p_notes text, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_operation(p_commune_id uuid, p_kind text, p_category text, p_title text, p_date date, p_time time without time zone, p_all_day boolean, p_assignee_id text, p_rotation_ids jsonb, p_repeat text, p_notes text, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION create_personal_invite(p_commune_id uuid, p_name text, p_sent_via text, p_phone text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.create_personal_invite(p_commune_id uuid, p_name text, p_sent_via text, p_phone text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_personal_invite(p_commune_id uuid, p_name text, p_sent_via text, p_phone text) TO authenticated;


--
-- Name: FUNCTION crypt(text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.crypt(text, text) FROM PUBLIC;


--
-- Name: FUNCTION dearmor(text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.dearmor(text) FROM PUBLIC;


--
-- Name: FUNCTION decide_join_request(p_join_request_id uuid, p_decision text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.decide_join_request(p_join_request_id uuid, p_decision text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.decide_join_request(p_join_request_id uuid, p_decision text) TO authenticated;


--
-- Name: FUNCTION decide_operator(p_operator_id uuid, p_decision text, p_note text, p_expected_version integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.decide_operator(p_operator_id uuid, p_decision text, p_note text, p_expected_version integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.decide_operator(p_operator_id uuid, p_decision text, p_note text, p_expected_version integer) TO authenticated;


--
-- Name: FUNCTION decline_my_invite(p_invite_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.decline_my_invite(p_invite_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.decline_my_invite(p_invite_id uuid) TO authenticated;


--
-- Name: FUNCTION decrypt(bytea, bytea, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.decrypt(bytea, bytea, text) FROM PUBLIC;


--
-- Name: FUNCTION decrypt_iv(bytea, bytea, bytea, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.decrypt_iv(bytea, bytea, bytea, text) FROM PUBLIC;


--
-- Name: FUNCTION delete_my_account(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.delete_my_account() FROM PUBLIC;
GRANT ALL ON FUNCTION public.delete_my_account() TO authenticated;


--
-- Name: FUNCTION digest(bytea, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.digest(bytea, text) FROM PUBLIC;


--
-- Name: FUNCTION digest(text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.digest(text, text) FROM PUBLIC;


--
-- Name: FUNCTION encrypt(bytea, bytea, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.encrypt(bytea, bytea, text) FROM PUBLIC;


--
-- Name: FUNCTION encrypt_iv(bytea, bytea, bytea, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.encrypt_iv(bytea, bytea, bytea, text) FROM PUBLIC;


--
-- Name: FUNCTION end_repair_job(p_job_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.end_repair_job(p_job_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.end_repair_job(p_job_id uuid) TO authenticated;


--
-- Name: FUNCTION find_join_code(p_code text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.find_join_code(p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.find_join_code(p_code text) TO authenticated;


--
-- Name: FUNCTION forget_phone(p_token text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.forget_phone(p_token text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.forget_phone(p_token text) TO authenticated;


--
-- Name: FUNCTION gen_random_bytes(integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.gen_random_bytes(integer) FROM PUBLIC;


--
-- Name: FUNCTION gen_random_uuid(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.gen_random_uuid() FROM PUBLIC;


--
-- Name: FUNCTION gen_salt(text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.gen_salt(text) FROM PUBLIC;


--
-- Name: FUNCTION gen_salt(text, integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.gen_salt(text, integer) FROM PUBLIC;


--
-- Name: FUNCTION gin_extract_query_trgm(text, internal, smallint, internal, internal, internal, internal); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.gin_extract_query_trgm(text, internal, smallint, internal, internal, internal, internal) FROM PUBLIC;


--
-- Name: FUNCTION gin_extract_value_trgm(text, internal); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.gin_extract_value_trgm(text, internal) FROM PUBLIC;


--
-- Name: FUNCTION gin_trgm_consistent(internal, smallint, text, integer, internal, internal, internal, internal); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.gin_trgm_consistent(internal, smallint, text, integer, internal, internal, internal, internal) FROM PUBLIC;


--
-- Name: FUNCTION gin_trgm_triconsistent(internal, smallint, text, integer, internal, internal, internal); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.gin_trgm_triconsistent(internal, smallint, text, integer, internal, internal, internal) FROM PUBLIC;


--
-- Name: FUNCTION gtrgm_compress(internal); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.gtrgm_compress(internal) FROM PUBLIC;


--
-- Name: FUNCTION gtrgm_consistent(internal, text, smallint, oid, internal); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.gtrgm_consistent(internal, text, smallint, oid, internal) FROM PUBLIC;


--
-- Name: FUNCTION gtrgm_decompress(internal); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.gtrgm_decompress(internal) FROM PUBLIC;


--
-- Name: FUNCTION gtrgm_distance(internal, text, smallint, oid, internal); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.gtrgm_distance(internal, text, smallint, oid, internal) FROM PUBLIC;


--
-- Name: FUNCTION gtrgm_options(internal); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.gtrgm_options(internal) FROM PUBLIC;


--
-- Name: FUNCTION gtrgm_penalty(internal, internal, internal); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.gtrgm_penalty(internal, internal, internal) FROM PUBLIC;


--
-- Name: FUNCTION gtrgm_picksplit(internal, internal); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.gtrgm_picksplit(internal, internal) FROM PUBLIC;


--
-- Name: FUNCTION gtrgm_same(public.gtrgm, public.gtrgm, internal); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.gtrgm_same(public.gtrgm, public.gtrgm, internal) FROM PUBLIC;


--
-- Name: FUNCTION gtrgm_union(internal, internal); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.gtrgm_union(internal, internal) FROM PUBLIC;


--
-- Name: FUNCTION hand_over_operation(p_operation_id uuid, p_to_member_id text, p_expected_date date, p_expected_assignee_id text, p_today date, p_reason text, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hand_over_operation(p_operation_id uuid, p_to_member_id text, p_expected_date date, p_expected_assignee_id text, p_today date, p_reason text, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.hand_over_operation(p_operation_id uuid, p_to_member_id text, p_expected_date date, p_expected_assignee_id text, p_today date, p_reason text, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION hmac(bytea, bytea, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hmac(bytea, bytea, text) FROM PUBLIC;


--
-- Name: FUNCTION hmac(text, text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hmac(text, text, text) FROM PUBLIC;


--
-- Name: FUNCTION invite_address_hint(p_token text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.invite_address_hint(p_token text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.invite_address_hint(p_token text) TO authenticated;


--
-- Name: FUNCTION invite_admin(p_email text, p_role text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.invite_admin(p_email text, p_role text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.invite_admin(p_email text, p_role text) TO authenticated;


--
-- Name: FUNCTION invite_operator_staff(p_email text, p_role text, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.invite_operator_staff(p_email text, p_role text, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.invite_operator_staff(p_email text, p_role text, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION invite_people(p_token text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.invite_people(p_token text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.invite_people(p_token text) TO authenticated;


--
-- Name: FUNCTION invite_to_homes(p_invites jsonb, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.invite_to_homes(p_invites jsonb, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.invite_to_homes(p_invites jsonb, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION is_commune_admin(p_commune_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.is_commune_admin(p_commune_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_commune_admin(p_commune_id uuid) TO authenticated;


--
-- Name: FUNCTION is_commune_member(p_commune_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.is_commune_member(p_commune_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_commune_member(p_commune_id uuid) TO authenticated;


--
-- Name: FUNCTION join_admin_team(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.join_admin_team() FROM PUBLIC;
GRANT ALL ON FUNCTION public.join_admin_team() TO authenticated;


--
-- Name: FUNCTION keep_phone(p_token text, p_platform text, p_kinds text[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.keep_phone(p_token text, p_platform text, p_kinds text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.keep_phone(p_token text, p_platform text, p_kinds text[]) TO authenticated;


--
-- Name: FUNCTION landlord_of_link(p_token text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.landlord_of_link(p_token text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.landlord_of_link(p_token text) TO authenticated;


--
-- Name: FUNCTION leave_landlord(p_commune_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.leave_landlord(p_commune_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.leave_landlord(p_commune_id uuid) TO authenticated;


--
-- Name: FUNCTION list_commune_invites(p_commune_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.list_commune_invites(p_commune_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_commune_invites(p_commune_id uuid) TO authenticated;


--
-- Name: FUNCTION list_reminder_targets(p_commune_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.list_reminder_targets(p_commune_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_reminder_targets(p_commune_id uuid) TO authenticated;


--
-- Name: FUNCTION manage_commune_member(p_commune_id uuid, p_user_id text, p_action text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.manage_commune_member(p_commune_id uuid, p_user_id text, p_action text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.manage_commune_member(p_commune_id uuid, p_user_id text, p_action text) TO authenticated;


--
-- Name: FUNCTION mark_notification_read(p_notification_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.mark_notification_read(p_notification_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.mark_notification_read(p_notification_id uuid) TO authenticated;


--
-- Name: FUNCTION mark_operator_seen(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.mark_operator_seen() FROM PUBLIC;
GRANT ALL ON FUNCTION public.mark_operator_seen() TO authenticated;


--
-- Name: FUNCTION member_profiles(p_commune_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.member_profiles(p_commune_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.member_profiles(p_commune_id uuid) TO authenticated;


--
-- Name: FUNCTION member_profiles_with_status(p_commune_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.member_profiles_with_status(p_commune_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.member_profiles_with_status(p_commune_id uuid) TO authenticated;


--
-- Name: FUNCTION move_admin_work(p_work_id uuid, p_state text, p_holder text, p_expected_version integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.move_admin_work(p_work_id uuid, p_state text, p_holder text, p_expected_version integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.move_admin_work(p_work_id uuid, p_state text, p_holder text, p_expected_version integer) TO authenticated;


--
-- Name: FUNCTION move_operator_home(p_home_id uuid, p_moving_on date, p_email text, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.move_operator_home(p_home_id uuid, p_moving_on date, p_email text, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.move_operator_home(p_home_id uuid, p_moving_on date, p_email text, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION my_communes(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_communes() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_communes() TO authenticated;


--
-- Name: FUNCTION my_declined_invites(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_declined_invites() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_declined_invites() TO authenticated;


--
-- Name: FUNCTION my_home(p_commune_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_home(p_commune_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_home(p_commune_id uuid) TO authenticated;


--
-- Name: FUNCTION my_home_invites(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_home_invites() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_home_invites() TO authenticated;


--
-- Name: FUNCTION my_home_work(p_commune_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_home_work(p_commune_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_home_work(p_commune_id uuid) TO authenticated;


--
-- Name: FUNCTION my_invites(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_invites() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_invites() TO authenticated;


--
-- Name: FUNCTION my_join_requests(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_join_requests() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_join_requests() TO authenticated;


--
-- Name: FUNCTION my_pay_links(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_pay_links() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_pay_links() TO authenticated;


--
-- Name: FUNCTION my_plan(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_plan() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_plan() TO authenticated;


--
-- Name: FUNCTION my_unread_notices(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_unread_notices() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_unread_notices() TO authenticated;


--
-- Name: FUNCTION new_home_file(p_kind text, p_content_type text, p_size_bytes integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.new_home_file(p_kind text, p_content_type text, p_size_bytes integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.new_home_file(p_kind text, p_content_type text, p_size_bytes integer) TO authenticated;


--
-- Name: FUNCTION note_admin_work(p_work_id uuid, p_body text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.note_admin_work(p_work_id uuid, p_body text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.note_admin_work(p_work_id uuid, p_body text) TO authenticated;


--
-- Name: FUNCTION operator_account(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.operator_account() FROM PUBLIC;
GRANT ALL ON FUNCTION public.operator_account() TO authenticated;


--
-- Name: FUNCTION operator_billing(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.operator_billing() FROM PUBLIC;
GRANT ALL ON FUNCTION public.operator_billing() TO authenticated;


--
-- Name: FUNCTION operator_checks(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.operator_checks() FROM PUBLIC;
GRANT ALL ON FUNCTION public.operator_checks() TO authenticated;


--
-- Name: FUNCTION operator_work(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.operator_work() FROM PUBLIC;
GRANT ALL ON FUNCTION public.operator_work() TO authenticated;


--
-- Name: FUNCTION pass_home_repair(p_repair_id uuid, p_to text, p_note text, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pass_home_repair(p_repair_id uuid, p_to text, p_note text, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pass_home_repair(p_repair_id uuid, p_to text, p_note text, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION pgp_armor_headers(text, OUT key text, OUT value text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_armor_headers(text, OUT key text, OUT value text) FROM PUBLIC;


--
-- Name: FUNCTION pgp_key_id(bytea); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_key_id(bytea) FROM PUBLIC;


--
-- Name: FUNCTION pgp_pub_decrypt(bytea, bytea); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_pub_decrypt(bytea, bytea) FROM PUBLIC;


--
-- Name: FUNCTION pgp_pub_decrypt(bytea, bytea, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_pub_decrypt(bytea, bytea, text) FROM PUBLIC;


--
-- Name: FUNCTION pgp_pub_decrypt(bytea, bytea, text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_pub_decrypt(bytea, bytea, text, text) FROM PUBLIC;


--
-- Name: FUNCTION pgp_pub_decrypt_bytea(bytea, bytea); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_pub_decrypt_bytea(bytea, bytea) FROM PUBLIC;


--
-- Name: FUNCTION pgp_pub_decrypt_bytea(bytea, bytea, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_pub_decrypt_bytea(bytea, bytea, text) FROM PUBLIC;


--
-- Name: FUNCTION pgp_pub_decrypt_bytea(bytea, bytea, text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_pub_decrypt_bytea(bytea, bytea, text, text) FROM PUBLIC;


--
-- Name: FUNCTION pgp_pub_encrypt(text, bytea); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_pub_encrypt(text, bytea) FROM PUBLIC;


--
-- Name: FUNCTION pgp_pub_encrypt(text, bytea, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_pub_encrypt(text, bytea, text) FROM PUBLIC;


--
-- Name: FUNCTION pgp_pub_encrypt_bytea(bytea, bytea); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_pub_encrypt_bytea(bytea, bytea) FROM PUBLIC;


--
-- Name: FUNCTION pgp_pub_encrypt_bytea(bytea, bytea, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_pub_encrypt_bytea(bytea, bytea, text) FROM PUBLIC;


--
-- Name: FUNCTION pgp_sym_decrypt(bytea, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_sym_decrypt(bytea, text) FROM PUBLIC;


--
-- Name: FUNCTION pgp_sym_decrypt(bytea, text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_sym_decrypt(bytea, text, text) FROM PUBLIC;


--
-- Name: FUNCTION pgp_sym_decrypt_bytea(bytea, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_sym_decrypt_bytea(bytea, text) FROM PUBLIC;


--
-- Name: FUNCTION pgp_sym_decrypt_bytea(bytea, text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_sym_decrypt_bytea(bytea, text, text) FROM PUBLIC;


--
-- Name: FUNCTION pgp_sym_encrypt(text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_sym_encrypt(text, text) FROM PUBLIC;


--
-- Name: FUNCTION pgp_sym_encrypt(text, text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_sym_encrypt(text, text, text) FROM PUBLIC;


--
-- Name: FUNCTION pgp_sym_encrypt_bytea(bytea, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_sym_encrypt_bytea(bytea, text) FROM PUBLIC;


--
-- Name: FUNCTION pgp_sym_encrypt_bytea(bytea, text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_sym_encrypt_bytea(bytea, text, text) FROM PUBLIC;


--
-- Name: FUNCTION pledge_fund(p_fund_id uuid, p_amount_minor bigint, p_due_on date); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pledge_fund(p_fund_id uuid, p_amount_minor bigint, p_due_on date) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pledge_fund(p_fund_id uuid, p_amount_minor bigint, p_due_on date) TO authenticated;


--
-- Name: FUNCTION pledge_fund_command(p_fund_id uuid, p_amount_minor bigint, p_due_on date, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pledge_fund_command(p_fund_id uuid, p_amount_minor bigint, p_due_on date, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pledge_fund_command(p_fund_id uuid, p_amount_minor bigint, p_due_on date, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION post_announcement(p_commune_id uuid, p_title text, p_body text, p_needs_acknowledgement boolean, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.post_announcement(p_commune_id uuid, p_title text, p_body text, p_needs_acknowledgement boolean, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.post_announcement(p_commune_id uuid, p_title text, p_body text, p_needs_acknowledgement boolean, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION preview_commune_invite(p_token text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.preview_commune_invite(p_token text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.preview_commune_invite(p_token text) TO authenticated;


--
-- Name: FUNCTION preview_join_code(p_token text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.preview_join_code(p_token text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.preview_join_code(p_token text) TO authenticated;


--
-- Name: FUNCTION record_fund_contribution(p_commitment_id uuid, p_amount_minor bigint); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_fund_contribution(p_commitment_id uuid, p_amount_minor bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_fund_contribution(p_commitment_id uuid, p_amount_minor bigint) TO authenticated;


--
-- Name: FUNCTION record_fund_contribution_command(p_commitment_id uuid, p_amount_minor bigint, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_fund_contribution_command(p_commitment_id uuid, p_amount_minor bigint, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_fund_contribution_command(p_commitment_id uuid, p_amount_minor bigint, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION record_operation_occurrence(p_operation_id uuid, p_action text, p_expected_date date, p_today date, p_request_id uuid, p_reason text, p_done_by text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_operation_occurrence(p_operation_id uuid, p_action text, p_expected_date date, p_today date, p_request_id uuid, p_reason text, p_done_by text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_operation_occurrence(p_operation_id uuid, p_action text, p_expected_date date, p_today date, p_request_id uuid, p_reason text, p_done_by text) TO authenticated;


--
-- Name: FUNCTION record_recurring_bill(p_id uuid, p_expected_due_on date); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_recurring_bill(p_id uuid, p_expected_due_on date) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_recurring_bill(p_id uuid, p_expected_due_on date) TO authenticated;


--
-- Name: FUNCTION record_recurring_period(p_id uuid, p_expected_due_on date, p_amount_minor bigint); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_recurring_period(p_id uuid, p_expected_due_on date, p_amount_minor bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_recurring_period(p_id uuid, p_expected_due_on date, p_amount_minor bigint) TO authenticated;


--
-- Name: FUNCTION record_share_receipt(p_share_id uuid, p_amount_minor bigint, p_received_on date, p_reference text, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_share_receipt(p_share_id uuid, p_amount_minor bigint, p_received_on date, p_reference text, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_share_receipt(p_share_id uuid, p_amount_minor bigint, p_received_on date, p_reference text, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION reminder_usage(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.reminder_usage() FROM PUBLIC;
GRANT ALL ON FUNCTION public.reminder_usage() TO authenticated;


--
-- Name: FUNCTION remove_note(p_note_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.remove_note(p_note_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.remove_note(p_note_id uuid) TO authenticated;


--
-- Name: FUNCTION remove_operation(p_operation_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.remove_operation(p_operation_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.remove_operation(p_operation_id uuid) TO authenticated;


--
-- Name: FUNCTION remove_operator_home(p_home_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.remove_operator_home(p_home_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.remove_operator_home(p_home_id uuid) TO authenticated;


--
-- Name: FUNCTION remove_pay_link(p_provider text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.remove_pay_link(p_provider text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.remove_pay_link(p_provider text) TO authenticated;


--
-- Name: FUNCTION report_client_event(p_kind text, p_release text, p_route text, p_browser text, p_message text, p_stack text, p_lcp_ms integer, p_inp_ms integer, p_cls numeric); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.report_client_event(p_kind text, p_release text, p_route text, p_browser text, p_message text, p_stack text, p_lcp_ms integer, p_inp_ms integer, p_cls numeric) FROM PUBLIC;
GRANT ALL ON FUNCTION public.report_client_event(p_kind text, p_release text, p_route text, p_browser text, p_message text, p_stack text, p_lcp_ms integer, p_inp_ms integer, p_cls numeric) TO authenticated;


--
-- Name: FUNCTION report_share_payment(p_share_id uuid, p_amount_minor bigint, p_sent_on date, p_reference text, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.report_share_payment(p_share_id uuid, p_amount_minor bigint, p_sent_on date, p_reference text, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.report_share_payment(p_share_id uuid, p_amount_minor bigint, p_sent_on date, p_reference text, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION request_to_join(p_token text, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.request_to_join(p_token text, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.request_to_join(p_token text, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION resolve_share_payment_report(p_report_id uuid, p_decision text, p_note text, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.resolve_share_payment_report(p_report_id uuid, p_decision text, p_note text, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.resolve_share_payment_report(p_report_id uuid, p_decision text, p_note text, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION restore_my_invite(p_invite_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.restore_my_invite(p_invite_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.restore_my_invite(p_invite_id uuid) TO authenticated;


--
-- Name: FUNCTION reverse_share_receipt(p_receipt_id uuid, p_reason text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.reverse_share_receipt(p_receipt_id uuid, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.reverse_share_receipt(p_receipt_id uuid, p_reason text) TO authenticated;


--
-- Name: FUNCTION revoke_commune_invite(p_invite_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.revoke_commune_invite(p_invite_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.revoke_commune_invite(p_invite_id uuid) TO authenticated;


--
-- Name: FUNCTION revoke_join_code(p_code_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.revoke_join_code(p_code_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.revoke_join_code(p_code_id uuid) TO authenticated;


--
-- Name: FUNCTION save_home_pack(p_building text, p_sections jsonb, p_expected_version integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.save_home_pack(p_building text, p_sections jsonb, p_expected_version integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.save_home_pack(p_building text, p_sections jsonb, p_expected_version integer) TO authenticated;


--
-- Name: FUNCTION save_recurring_bill(p_commune_id uuid, p_title text, p_amount_minor bigint, p_paid_by text, p_shares jsonb, p_frequency text, p_next_due_on date, p_id uuid, p_expected_version integer, p_request_id uuid, p_paused boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.save_recurring_bill(p_commune_id uuid, p_title text, p_amount_minor bigint, p_paid_by text, p_shares jsonb, p_frequency text, p_next_due_on date, p_id uuid, p_expected_version integer, p_request_id uuid, p_paused boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.save_recurring_bill(p_commune_id uuid, p_title text, p_amount_minor bigint, p_paid_by text, p_shares jsonb, p_frequency text, p_next_due_on date, p_id uuid, p_expected_version integer, p_request_id uuid, p_paused boolean) TO authenticated;


--
-- Name: FUNCTION save_split_template(p_commune_id uuid, p_name text, p_method text, p_participants jsonb, p_id uuid, p_archived boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.save_split_template(p_commune_id uuid, p_name text, p_method text, p_participants jsonb, p_id uuid, p_archived boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.save_split_template(p_commune_id uuid, p_name text, p_method text, p_participants jsonb, p_id uuid, p_archived boolean) TO authenticated;


--
-- Name: FUNCTION search_commune_records(p_query text, p_commune_id uuid, p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.search_commune_records(p_query text, p_commune_id uuid, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.search_commune_records(p_query text, p_commune_id uuid, p_limit integer) TO authenticated;


--
-- Name: FUNCTION send_home_notice(p_building text, p_title text, p_body text, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.send_home_notice(p_building text, p_title text, p_body text, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.send_home_notice(p_building text, p_title text, p_body text, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION send_home_repair(p_commune_id uuid, p_title text, p_detail text, p_urgent boolean, p_file_id uuid, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.send_home_repair(p_commune_id uuid, p_title text, p_detail text, p_urgent boolean, p_file_id uuid, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.send_home_repair(p_commune_id uuid, p_title text, p_detail text, p_urgent boolean, p_file_id uuid, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION send_reminder(p_kind text, p_source_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.send_reminder(p_kind text, p_source_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.send_reminder(p_kind text, p_source_id uuid) TO authenticated;


--
-- Name: FUNCTION send_reminder_command(p_kind text, p_source_id uuid, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.send_reminder_command(p_kind text, p_source_id uuid, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.send_reminder_command(p_kind text, p_source_id uuid, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION set_admin_switch(p_switch text, p_on boolean, p_reason text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_admin_switch(p_switch text, p_on boolean, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_admin_switch(p_switch text, p_on boolean, p_reason text) TO authenticated;


--
-- Name: FUNCTION set_commune_chat_link(p_commune_id uuid, p_link text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_commune_chat_link(p_commune_id uuid, p_link text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_commune_chat_link(p_commune_id uuid, p_link text) TO authenticated;


--
-- Name: FUNCTION set_commune_join_mode(p_commune_id uuid, p_mode text, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_commune_join_mode(p_commune_id uuid, p_mode text, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_commune_join_mode(p_commune_id uuid, p_mode text, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION set_email_reminders(p_enabled boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_email_reminders(p_enabled boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_email_reminders(p_enabled boolean) TO authenticated;


--
-- Name: FUNCTION set_fund_archived(p_fund_id uuid, p_archived boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_fund_archived(p_fund_id uuid, p_archived boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_fund_archived(p_fund_id uuid, p_archived boolean) TO authenticated;


--
-- Name: FUNCTION set_limit(real); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_limit(real) FROM PUBLIC;


--
-- Name: FUNCTION set_lives_here(p_commune_id uuid, p_user_id text, p_lives_here boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_lives_here(p_commune_id uuid, p_user_id text, p_lives_here boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_lives_here(p_commune_id uuid, p_user_id text, p_lives_here boolean) TO authenticated;


--
-- Name: FUNCTION set_local_area(p_district text, p_state text, p_note text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_local_area(p_district text, p_state text, p_note text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_local_area(p_district text, p_state text, p_note text) TO authenticated;


--
-- Name: FUNCTION set_pay_link(p_provider text, p_handle text, p_account_name text, p_sort_code text, p_account_number text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_pay_link(p_provider text, p_handle text, p_account_name text, p_sort_code text, p_account_number text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_pay_link(p_provider text, p_handle text, p_account_name text, p_sort_code text, p_account_number text) TO authenticated;


--
-- Name: FUNCTION set_preferred_pay_link(p_provider text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_preferred_pay_link(p_provider text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_preferred_pay_link(p_provider text) TO authenticated;


--
-- Name: FUNCTION set_recurring_bill_archived(p_id uuid, p_archived boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_recurring_bill_archived(p_id uuid, p_archived boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_recurring_bill_archived(p_id uuid, p_archived boolean) TO authenticated;


--
-- Name: FUNCTION set_recurring_bill_paused(p_id uuid, p_paused boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_recurring_bill_paused(p_id uuid, p_paused boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_recurring_bill_paused(p_id uuid, p_paused boolean) TO authenticated;


--
-- Name: FUNCTION show_limit(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.show_limit() FROM PUBLIC;


--
-- Name: FUNCTION show_trgm(text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.show_trgm(text) FROM PUBLIC;


--
-- Name: FUNCTION similarity(text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.similarity(text, text) FROM PUBLIC;


--
-- Name: FUNCTION similarity_dist(text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.similarity_dist(text, text) FROM PUBLIC;


--
-- Name: FUNCTION similarity_op(text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.similarity_op(text, text) FROM PUBLIC;


--
-- Name: FUNCTION skip_recurring_period(p_id uuid, p_expected_due_on date, p_reason text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.skip_recurring_period(p_id uuid, p_expected_due_on date, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.skip_recurring_period(p_id uuid, p_expected_due_on date, p_reason text) TO authenticated;


--
-- Name: FUNCTION start_operator(p_name text, p_kind text, p_company_number text, p_redress_scheme text, p_redress_number text, p_document_id uuid, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.start_operator(p_name text, p_kind text, p_company_number text, p_redress_scheme text, p_redress_number text, p_document_id uuid, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.start_operator(p_name text, p_kind text, p_company_number text, p_redress_scheme text, p_redress_number text, p_document_id uuid, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION strict_word_similarity(text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.strict_word_similarity(text, text) FROM PUBLIC;


--
-- Name: FUNCTION strict_word_similarity_commutator_op(text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.strict_word_similarity_commutator_op(text, text) FROM PUBLIC;


--
-- Name: FUNCTION strict_word_similarity_dist_commutator_op(text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.strict_word_similarity_dist_commutator_op(text, text) FROM PUBLIC;


--
-- Name: FUNCTION strict_word_similarity_dist_op(text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.strict_word_similarity_dist_op(text, text) FROM PUBLIC;


--
-- Name: FUNCTION strict_word_similarity_op(text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.strict_word_similarity_op(text, text) FROM PUBLIC;


--
-- Name: FUNCTION undo_operation_occurrence(p_occurrence_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.undo_operation_occurrence(p_occurrence_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.undo_operation_occurrence(p_occurrence_id uuid) TO authenticated;


--
-- Name: FUNCTION update_commune_details(p_commune_id uuid, p_name text, p_kind text, p_currency text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.update_commune_details(p_commune_id uuid, p_name text, p_kind text, p_currency text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_commune_details(p_commune_id uuid, p_name text, p_kind text, p_currency text) TO authenticated;


--
-- Name: FUNCTION update_commune_location(p_commune_id uuid, p_address text, p_destination text, p_stay_name text, p_stay_address text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.update_commune_location(p_commune_id uuid, p_address text, p_destination text, p_stay_name text, p_stay_address text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_commune_location(p_commune_id uuid, p_address text, p_destination text, p_stay_name text, p_stay_address text) TO authenticated;


--
-- Name: FUNCTION update_commune_with_location(p_commune_id uuid, p_name text, p_kind text, p_currency text, p_address text, p_destination text, p_stay_name text, p_stay_address text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.update_commune_with_location(p_commune_id uuid, p_name text, p_kind text, p_currency text, p_address text, p_destination text, p_stay_name text, p_stay_address text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_commune_with_location(p_commune_id uuid, p_name text, p_kind text, p_currency text, p_address text, p_destination text, p_stay_name text, p_stay_address text) TO authenticated;


--
-- Name: FUNCTION update_fund(p_fund_id uuid, p_name text, p_target_minor bigint); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.update_fund(p_fund_id uuid, p_name text, p_target_minor bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_fund(p_fund_id uuid, p_name text, p_target_minor bigint) TO authenticated;


--
-- Name: FUNCTION update_fund_pledge(p_commitment_id uuid, p_amount_minor bigint, p_due_on date, p_cancel boolean, p_expected_amount_minor bigint, p_expected_due_on date); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.update_fund_pledge(p_commitment_id uuid, p_amount_minor bigint, p_due_on date, p_cancel boolean, p_expected_amount_minor bigint, p_expected_due_on date) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_fund_pledge(p_commitment_id uuid, p_amount_minor bigint, p_due_on date, p_cancel boolean, p_expected_amount_minor bigint, p_expected_due_on date) TO authenticated;


--
-- Name: FUNCTION update_note(p_note_id uuid, p_expected_version integer, p_title text, p_pill text, p_kicker text, p_lede text, p_body text, p_facts jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.update_note(p_note_id uuid, p_expected_version integer, p_title text, p_pill text, p_kicker text, p_lede text, p_body text, p_facts jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_note(p_note_id uuid, p_expected_version integer, p_title text, p_pill text, p_kicker text, p_lede text, p_body text, p_facts jsonb) TO authenticated;


--
-- Name: FUNCTION update_operation(p_operation_id uuid, p_expected_version integer, p_kind text, p_category text, p_title text, p_date date, p_time time without time zone, p_all_day boolean, p_assignee_id text, p_rotation_ids jsonb, p_repeat text, p_notes text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.update_operation(p_operation_id uuid, p_expected_version integer, p_kind text, p_category text, p_title text, p_date date, p_time time without time zone, p_all_day boolean, p_assignee_id text, p_rotation_ids jsonb, p_repeat text, p_notes text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_operation(p_operation_id uuid, p_expected_version integer, p_kind text, p_category text, p_title text, p_date date, p_time time without time zone, p_all_day boolean, p_assignee_id text, p_rotation_ids jsonb, p_repeat text, p_notes text) TO authenticated;


--
-- Name: FUNCTION valid_note_facts(p_facts jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.valid_note_facts(p_facts jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.valid_note_facts(p_facts jsonb) TO authenticated;


--
-- Name: FUNCTION valid_operation_last_done(p_last_done jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.valid_operation_last_done(p_last_done jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.valid_operation_last_done(p_last_done jsonb) TO authenticated;


--
-- Name: FUNCTION valid_operation_member_ids(p_ids jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.valid_operation_member_ids(p_ids jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.valid_operation_member_ids(p_ids jsonb) TO authenticated;


--
-- Name: FUNCTION valid_operation_rotation(p_rotation jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.valid_operation_rotation(p_rotation jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.valid_operation_rotation(p_rotation jsonb) TO authenticated;


--
-- Name: FUNCTION void_expense(p_expense_id uuid, p_expected_version integer, p_reason text, p_request_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.void_expense(p_expense_id uuid, p_expected_version integer, p_reason text, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.void_expense(p_expense_id uuid, p_expected_version integer, p_reason text, p_request_id uuid) TO authenticated;


--
-- Name: FUNCTION void_fund_contribution(p_contribution_id uuid, p_reason text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.void_fund_contribution(p_contribution_id uuid, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.void_fund_contribution(p_contribution_id uuid, p_reason text) TO authenticated;


--
-- Name: FUNCTION withdraw_admin_invite(p_invite_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.withdraw_admin_invite(p_invite_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.withdraw_admin_invite(p_invite_id uuid) TO authenticated;


--
-- Name: FUNCTION withdraw_operator_staff_invite(p_invite_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.withdraw_operator_staff_invite(p_invite_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.withdraw_operator_staff_invite(p_invite_id uuid) TO authenticated;


--
-- Name: FUNCTION withdraw_share_payment_report(p_report_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.withdraw_share_payment_report(p_report_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.withdraw_share_payment_report(p_report_id uuid) TO authenticated;


--
-- Name: FUNCTION word_similarity(text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.word_similarity(text, text) FROM PUBLIC;


--
-- Name: FUNCTION word_similarity_commutator_op(text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.word_similarity_commutator_op(text, text) FROM PUBLIC;


--
-- Name: FUNCTION word_similarity_dist_commutator_op(text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.word_similarity_dist_commutator_op(text, text) FROM PUBLIC;


--
-- Name: FUNCTION word_similarity_dist_op(text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.word_similarity_dist_op(text, text) FROM PUBLIC;


--
-- Name: FUNCTION word_similarity_op(text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.word_similarity_op(text, text) FROM PUBLIC;


--
-- Name: TABLE announcement_acknowledgements; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.announcement_acknowledgements TO authenticated;


--
-- Name: TABLE commune_announcements; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.commune_announcements TO authenticated;


--
-- Name: TABLE commune_events; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.commune_events TO authenticated;


--
-- Name: TABLE commune_members; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.commune_members TO authenticated;


--
-- Name: TABLE commune_notes; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.commune_notes TO authenticated;


--
-- Name: TABLE commune_operations; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.commune_operations TO authenticated;


--
-- Name: TABLE communes; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.communes TO authenticated;


--
-- Name: TABLE expense_revisions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.expense_revisions TO authenticated;


--
-- Name: TABLE expense_share_payment_reports; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.expense_share_payment_reports TO authenticated;


--
-- Name: TABLE expense_share_receipts; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.expense_share_receipts TO authenticated;


--
-- Name: TABLE expense_shares; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.expense_shares TO authenticated;


--
-- Name: TABLE expenses; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.expenses TO authenticated;


--
-- Name: TABLE fund_commitments; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.fund_commitments TO authenticated;


--
-- Name: TABLE fund_contributions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.fund_contributions TO authenticated;


--
-- Name: TABLE funds; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.funds TO authenticated;


--
-- Name: TABLE note_revisions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.note_revisions TO authenticated;


--
-- Name: TABLE notification_preferences; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.notification_preferences TO authenticated;


--
-- Name: COLUMN notification_preferences.user_id; Type: ACL; Schema: public; Owner: -
--

GRANT INSERT(user_id) ON TABLE public.notification_preferences TO authenticated;


--
-- Name: COLUMN notification_preferences.email_reminders; Type: ACL; Schema: public; Owner: -
--

GRANT INSERT(email_reminders),UPDATE(email_reminders) ON TABLE public.notification_preferences TO authenticated;


--
-- Name: TABLE notifications; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.notifications TO authenticated;


--
-- Name: TABLE operation_occurrences; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.operation_occurrences TO authenticated;


--
-- Name: TABLE recurring_bill_occurrences; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.recurring_bill_occurrences TO authenticated;


--
-- Name: TABLE recurring_bills; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.recurring_bills TO authenticated;


--
-- Name: TABLE reminders; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.reminders TO authenticated;


--
-- Name: TABLE split_templates; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.split_templates TO authenticated;


--
-- PostgreSQL database dump complete
--

