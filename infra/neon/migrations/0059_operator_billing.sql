-- 0059: paying for the homes
--
-- What an operator (0057) pays, and how it is taken. SWITCHED OFF: nothing is
-- worked out, shown or charged until a price is set with
-- commune_private.set_operator_prices, which only the database's owner can
-- call, and no card can be added until the email worker has Stripe's keys.
--
-- The rules:
--   * One bill on the 1st of each month, for each home whose residents had said
--     yes before that day. The rest of the month a home says yes in is free.
--   * A home the operator stops paying for before it was ever on a bill is on
--     the next one, once. Otherwise stopping and asking again each month would
--     never cost anything. A home whose residents ended it is never charged so.
--   * A payment that fails leaves every home working for two weeks, then they
--     pause as any unpaid commune does (0055, 0057). No bills are added while
--     they are paused. Paying opens them again at once.
--   * A price is announced at least two weeks before the first bill at it.
--
-- Commune never holds a card: Stripe does. We keep its last four digits.
-- A bill is never changed or removed once made; only whether it is paid.

BEGIN;

CREATE TABLE commune_private.operator_prices (
  -- The first bill at this price. Always the 1st of a month.
  from_on date PRIMARY KEY CHECK (extract(day FROM from_on) = 1),
  -- [{"upTo": 10, "eachMinor": 499}, ..., {"upTo": null, "eachMinor": 299}], pence a home a month.
  bands jsonb NOT NULL,
  set_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE commune_private.operator_payers (
  operator_id uuid PRIMARY KEY REFERENCES commune_private.operators (id),
  customer_id text NOT NULL UNIQUE CHECK (length(customer_id) BETWEEN 4 AND 255),
  card_brand text CHECK (length(card_brand) BETWEEN 1 AND 30),
  card_last4 text CHECK (card_last4 ~ '^[0-9]{4}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  card_at timestamptz,
  CHECK ((card_brand IS NULL) = (card_last4 IS NULL))
);

CREATE TABLE commune_private.operator_bills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id uuid NOT NULL REFERENCES commune_private.operators (id),
  month date NOT NULL CHECK (extract(day FROM month) = 1),
  homes integer NOT NULL CHECK (homes > 0),
  lines jsonb NOT NULL,
  total_minor integer NOT NULL CHECK (total_minor > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid')),
  -- Stripe's invoice for it, once made and once it has gone out.
  invoice_id text UNIQUE CHECK (length(invoice_id) BETWEEN 4 AND 255),
  invoice_url text CHECK (invoice_url ~ '^https://' AND length(invoice_url) <= 2000),
  sent_at timestamptz,
  failed_at timestamptz,
  paid_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  UNIQUE (operator_id, month),
  CHECK ((status = 'paid') = (paid_at IS NOT NULL))
);
CREATE INDEX operator_bills_to_send ON commune_private.operator_bills (next_attempt_at) WHERE status = 'open' AND sent_at IS NULL;

-- Which homes a bill was for, by the reference they had that day.
CREATE TABLE commune_private.operator_bill_homes (
  bill_id uuid NOT NULL REFERENCES commune_private.operator_bills (id),
  home_id uuid NOT NULL REFERENCES commune_private.operator_homes (id),
  reference text NOT NULL,
  PRIMARY KEY (bill_id, home_id)
);
CREATE INDEX operator_bill_homes_home ON commune_private.operator_bill_homes (home_id);

-- Stripe sends an event again until it hears back. Each counts once.
CREATE TABLE commune_private.operator_payment_events (
  id text PRIMARY KEY CHECK (length(id) BETWEEN 4 AND 255),
  kind text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON commune_private.operator_prices, commune_private.operator_payers, commune_private.operator_bills, commune_private.operator_bill_homes,
  commune_private.operator_payment_events FROM PUBLIC;

CREATE FUNCTION commune_private.keep_operator_bills() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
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
CREATE TRIGGER operator_bills_keep BEFORE UPDATE OR DELETE ON commune_private.operator_bills FOR EACH ROW EXECUTE FUNCTION commune_private.keep_operator_bills();
CREATE TRIGGER operator_bill_homes_keep BEFORE UPDATE OR DELETE ON commune_private.operator_bill_homes FOR EACH ROW EXECUTE FUNCTION commune_private.keep_operator_bills();

-- The people on a team who deal with money.
CREATE FUNCTION commune_private.pays_for_operator(p_operator_id uuid, p_user_id text) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'public', 'pg_temp' AS $$
  SELECT EXISTS (SELECT 1 FROM commune_private.operator_staff s WHERE s.operator_id = p_operator_id AND s.user_id = p_user_id AND s.active AND s.role IN ('owner', 'billing')) $$;

CREATE FUNCTION commune_private.mail_operator_payers(p_operator_id uuid, p_kind text, p_queued_by text DEFAULT NULL) RETURNS void
LANGUAGE sql SET search_path TO 'public', 'pg_temp' AS $$
  INSERT INTO commune_private.operator_emails (kind, operator_id, user_id, queued_by)
    SELECT p_kind, p_operator_id, s.user_id, p_queued_by FROM commune_private.operator_staff s WHERE s.operator_id = p_operator_id AND s.active AND s.role IN ('owner', 'billing') $$;

-- Sets the price of a home from the bill on p_from_on, and tells every operator.
-- A price not yet due can be corrected until two weeks before it starts.
CREATE FUNCTION commune_private.set_operator_prices(p_bands jsonb, p_from_on date) RETURNS void
LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $$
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

-- What a number of homes costs for the month starting p_month. NULL with no price then.
-- Each band's price is for the homes inside it, so one more home never costs less.
CREATE FUNCTION commune_private.operator_quote(p_homes integer, p_month date) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO 'public', 'pg_temp' AS $$
  WITH price AS (SELECT bands FROM commune_private.operator_prices WHERE from_on <= p_month ORDER BY from_on DESC LIMIT 1),
  band AS (
    SELECT b.ordinality AS place, (b.value ->> 'eachMinor')::integer AS each_minor, coalesce((b.value ->> 'upTo')::integer, p_homes) AS up_to,
      coalesce(lag((b.value ->> 'upTo')::integer) OVER (ORDER BY b.ordinality), 0) AS after
    FROM price, jsonb_array_elements(price.bands) WITH ORDINALITY b),
  part AS (SELECT place, each_minor, least(p_homes, up_to) - after AS homes FROM band WHERE least(p_homes, up_to) > after)
  SELECT CASE WHEN EXISTS (SELECT 1 FROM price) THEN jsonb_build_object('homes', p_homes, 'totalMinor', coalesce(sum(homes * each_minor), 0),
    'lines', coalesce(jsonb_agg(jsonb_build_object('homes', homes, 'eachMinor', each_minor) ORDER BY place), '[]'::jsonb)) END FROM part $$;

-- The homes on the bill for the month starting p_month. Asked during the month
-- before, it is the bill as things stand.
CREATE FUNCTION commune_private.operator_billable_homes(p_operator_id uuid, p_month date) RETURNS SETOF commune_private.operator_homes
LANGUAGE sql STABLE SET search_path TO 'public', 'pg_temp' AS $$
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

-- This month's bills, for every operator without one. Run by the email worker's
-- timer; it can run as often as it likes. An operator with no card is asked for one.
CREATE FUNCTION commune_private.make_operator_bills() RETURNS integer
LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $$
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

CREATE FUNCTION commune_private.operator_payment_failed(p_bill_id uuid) RETURNS void
LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $$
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

-- A week before their homes pause, once for each time a payment fails.
CREATE FUNCTION commune_private.queue_payment_reminders() RETURNS integer
LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $$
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

-- What the email worker needs to talk to Stripe -----------------------------------------

-- Who somebody pays for, or NULL when their role doesn't cover it or no price is set.
CREATE FUNCTION commune_private.operator_payer(p_user_id text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO 'public', 'pg_temp' AS $$
  SELECT jsonb_build_object('operatorId', o.id, 'name', o.name, 'email', commune_private.verified_email(p_user_id), 'customerId', p.customer_id)
  FROM commune_private.operators o LEFT JOIN commune_private.operator_payers p ON p.operator_id = o.id
  WHERE commune_private.pays_for_operator(o.id, p_user_id) AND EXISTS (SELECT 1 FROM commune_private.operator_prices)
    -- An account that closed still owes what it owes.
    AND (o.status = 'approved' OR EXISTS (SELECT 1 FROM commune_private.operator_bills b WHERE b.operator_id = o.id AND b.status = 'open')) $$;

-- Keeps the first customer made for an operator and answers with it.
CREATE FUNCTION commune_private.save_operator_customer(p_operator_id uuid, p_customer_id text) RETURNS text
LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $$
BEGIN
  INSERT INTO commune_private.operator_payers (operator_id, customer_id) VALUES (p_operator_id, p_customer_id) ON CONFLICT (operator_id) DO NOTHING;
  RETURN (SELECT customer_id FROM commune_private.operator_payers WHERE operator_id = p_operator_id);
END;
$$;

-- A new card. Whatever is owed is tried on it straight away. False for a repeat or an unknown customer.
CREATE FUNCTION commune_private.record_operator_card(p_event_id text, p_customer_id text, p_brand text, p_last4 text, p_user_id text) RETURNS boolean
LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $$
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

-- The next bill to put to Stripe, held for a quarter of an hour (longer after
-- each try) so two runs never take the same one. p_operator_id for one operator.
CREATE FUNCTION commune_private.claim_operator_bill(p_operator_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $$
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

CREATE FUNCTION commune_private.operator_bill_progress(p_bill_id uuid, p_invoice_id text, p_invoice_url text, p_sent boolean, p_error text) RETURNS void
LANGUAGE sql SET search_path TO 'public', 'pg_temp' AS $$
  UPDATE commune_private.operator_bills SET invoice_id = coalesce(invoice_id, p_invoice_id), invoice_url = coalesce(p_invoice_url, invoice_url),
    sent_at = CASE WHEN p_sent THEN coalesce(sent_at, now()) ELSE sent_at END, last_error = left(p_error, 500) WHERE id = p_bill_id $$;

-- What Stripe says became of an invoice. Events can arrive twice and in any order: paid is final.
CREATE FUNCTION commune_private.record_operator_payment(p_event_id text, p_invoice_id text, p_paid boolean, p_invoice_url text) RETURNS boolean
LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $$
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

-- The billing page ----------------------------------------------------------------------

-- For an owner or the billing role; NULL for anyone else. `next` stays NULL until a price is set.
CREATE FUNCTION public.operator_billing() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

-- As in 0058, with the three emails about paying.
CREATE OR REPLACE FUNCTION commune_private.operator_email_details(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path TO 'public', 'pg_temp' AS $$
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

DO $$
DECLARE v_name text;
BEGIN
  FOR v_name IN SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE (n.nspname = 'commune_private' AND p.proname IN ('keep_operator_bills', 'pays_for_operator', 'mail_operator_payers', 'set_operator_prices', 'operator_quote', 'operator_billable_homes',
        'make_operator_bills', 'operator_payment_failed', 'queue_payment_reminders', 'operator_payer', 'save_operator_customer', 'record_operator_card', 'claim_operator_bill',
        'operator_bill_progress', 'record_operator_payment', 'operator_email_details'))
      OR (n.nspname = 'public' AND p.proname = 'operator_billing') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', v_name);
    IF v_name NOT LIKE 'commune_private.%' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', v_name); END IF;
  END LOOP;
END;
$$;

COMMIT;
