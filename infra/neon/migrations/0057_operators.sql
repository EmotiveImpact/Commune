-- Operators: landlords, letting agents and companies that pay for communes they
-- don't live in. This is their own area of the database, joined to a commune by
-- one row (commune_private.home_tenancies) and nothing else.
--
-- An operator has homes, each known by the operator's own reference. For each
-- home they invite one resident by email. When that resident says yes, their
-- commune (a new one or one they already run) is paid for by the operator. The
-- residents run it: the operator is never a member, and no function here gives
-- them the commune's id, or its bills, balances, chores, notes or messages.
--
-- What an operator is told about a home, and nothing more:
--   * whether its invitation was accepted, and since when;
--   * the names of the people who live there, and so how many. Residents are
--     told this before they say yes and before anyone joins later. A member who
--     doesn't live there (a partner, an old housemate still settling up) is
--     marked so by the residents and is not listed;
--   * what residents choose to send (0058).
-- An invitation that was turned down looks the same as one nobody answered in
-- time. Nothing says whether an address has a Commune account.
--
-- Someone who works for an operator can't join, or accept for, a home it pays
-- for: they would see the residents' bills. They can use Commune with everyone
-- else as they like.
--
-- Commune checks every operator by hand before their invitations go out. The
-- people who may do that are listed in commune_private.approvers, which starts
-- empty; the owner adds one:
--
--   INSERT INTO commune_private.approvers (user_id) VALUES ('<their account id>');
--
-- Until somebody signs up as an operator, nothing changes for anyone. Depends
-- on 0055. Number 0056 is the account deletion work, which is independent.
-- Local only until it is released.
BEGIN;

CREATE TABLE commune_private.approvers (
  user_id text PRIMARY KEY,
  added_at timestamptz NOT NULL DEFAULT now()
);

-- Files people send: proof of who a landlord is, repair photos, certificates.
-- The bytes live in object storage under the id; the email worker serves them
-- and asks home_file_access (0058) every time.
CREATE TABLE commune_private.home_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('document', 'repair', 'certificate')),
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 8388608),
  uploaded_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  stored_at timestamptz,
  -- Set once the file is part of something, so it can't be used twice.
  used_at timestamptz,
  CHECK (kind <> 'repair' OR content_type <> 'application/pdf')
);
CREATE INDEX home_files_uploader ON commune_private.home_files (uploaded_by, created_at);

CREATE TABLE commune_private.operators (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
  kind text NOT NULL CHECK (kind IN ('agent', 'landlord', 'company')),
  status text NOT NULL DEFAULT 'checking' CHECK (status IN ('checking', 'approved', 'refused', 'closed')),
  company_number text CHECK (company_number ~ '^[A-Z0-9]{8}$'),
  redress_scheme text CHECK (redress_scheme IN ('tpo', 'prs')),
  redress_number text CHECK (length(redress_number) BETWEEN 3 AND 20),
  -- What a landlord sends to show who they are.
  document_id uuid REFERENCES commune_private.home_files (id),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_by text,
  decided_at timestamptz,
  decision_note text CHECK (length(decision_note) <= 300),
  -- Set when a payment fails, cleared when it is paid (0059).
  payment_failed_at timestamptz,
  version integer NOT NULL DEFAULT 1
);

-- One account works for one operator at a time.
CREATE TABLE commune_private.operator_staff (
  operator_id uuid NOT NULL REFERENCES commune_private.operators (id),
  user_id text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'billing', 'homes', 'repairs')),
  active boolean NOT NULL DEFAULT true,
  joined_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (operator_id, user_id)
);
CREATE UNIQUE INDEX operator_staff_one_place ON commune_private.operator_staff (user_id) WHERE active;

CREATE TABLE commune_private.operator_staff_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id uuid NOT NULL REFERENCES commune_private.operators (id),
  email text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'billing', 'homes', 'repairs')),
  invited_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '7 days',
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'declined', 'withdrawn'))
);
CREATE UNIQUE INDEX operator_staff_invites_open ON commune_private.operator_staff_invites (operator_id, email) WHERE status = 'open';

CREATE TABLE commune_private.operator_homes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id uuid NOT NULL REFERENCES commune_private.operators (id),
  reference text NOT NULL CHECK (length(reference) BETWEEN 1 AND 24),
  building text NOT NULL CHECK (length(building) BETWEEN 1 AND 30),
  -- The day new residents take over from the ones there now.
  moving_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE UNIQUE INDEX operator_homes_reference ON commune_private.operator_homes (operator_id, lower(reference)) WHERE removed_at IS NULL;

-- One invitation, and the stay that follows if it is accepted.
CREATE TABLE commune_private.home_tenancies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  home_id uuid NOT NULL REFERENCES commune_private.operator_homes (id),
  status text NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'yes', 'no', 'withdrawn', 'expired', 'ended')),
  email text NOT NULL,
  invited_by text NOT NULL,
  invited_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '7 days',
  sends integer NOT NULL DEFAULT 1,
  -- The day they move in, when they follow other residents.
  starts_on date,
  answered_at timestamptz,
  answered_by text,
  commune_id uuid REFERENCES public.communes (id) ON DELETE SET NULL,
  -- The last day the operator pays for.
  ends_on date,
  ended_at timestamptz,
  CONSTRAINT home_tenancies_answered CHECK (status NOT IN ('yes', 'no', 'ended') OR answered_at IS NOT NULL)
);
CREATE UNIQUE INDEX home_tenancies_open ON commune_private.home_tenancies (home_id) WHERE status IN ('invited', 'yes') AND ends_on IS NULL;
CREATE UNIQUE INDEX home_tenancies_commune ON commune_private.home_tenancies (commune_id) WHERE status = 'yes' AND ends_on IS NULL;
CREATE INDEX home_tenancies_communes ON commune_private.home_tenancies (commune_id) WHERE status = 'yes';
CREATE INDEX home_tenancies_home ON commune_private.home_tenancies (home_id);
CREATE INDEX home_tenancies_email ON commune_private.home_tenancies (email) WHERE status = 'invited';

-- Members of a covered commune who don't live in the home. Everyone else does.
CREATE TABLE commune_private.home_not_residents (
  tenancy_id uuid NOT NULL REFERENCES commune_private.home_tenancies (id) ON DELETE CASCADE,
  user_id text NOT NULL,
  marked_by text NOT NULL,
  marked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenancy_id, user_id)
);

-- What happened, for the operator's own team. `actor` is one of the team, and
-- is empty for anything that came from a home: they are told what, never who.
CREATE TABLE commune_private.operator_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  operator_id uuid NOT NULL REFERENCES commune_private.operators (id),
  at timestamptz NOT NULL DEFAULT now(),
  actor text,
  kind text NOT NULL,
  home_id uuid REFERENCES commune_private.operator_homes (id),
  detail text CHECK (length(detail) <= 240)
);
CREATE INDEX operator_log_recent ON commune_private.operator_log (operator_id, id DESC);

-- A command sent twice gives its first answer again.
CREATE TABLE commune_private.operator_commands (
  actor text NOT NULL,
  request_id uuid NOT NULL,
  command text NOT NULL,
  result jsonb NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (actor, request_id)
);

-- Emails about operators and their homes, sent by apps/reminder-worker.
CREATE TABLE commune_private.operator_emails (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL,
  operator_id uuid NOT NULL REFERENCES commune_private.operators (id),
  -- The invitation, visit or certificate it is about.
  subject_id uuid,
  -- Who it goes to: an address somebody typed, or an account.
  email text,
  user_id text,
  queued_by text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'suppressed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  provider_message_id text,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((email IS NULL) <> (user_id IS NULL))
);
CREATE INDEX operator_emails_waiting ON commune_private.operator_emails (next_attempt_at) WHERE status IN ('pending', 'failed', 'sending');

REVOKE ALL ON commune_private.approvers, commune_private.home_files, commune_private.operators, commune_private.operator_staff, commune_private.operator_staff_invites,
  commune_private.operator_homes, commune_private.home_tenancies, commune_private.home_not_residents, commune_private.operator_log,
  commune_private.operator_commands, commune_private.operator_emails FROM PUBLIC;

-- Small helpers ---------------------------------------------------------------

CREATE FUNCTION commune_private.uk_today() RETURNS date
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$ SELECT (now() AT TIME ZONE 'Europe/London')::date $$;

CREATE FUNCTION commune_private.month_end(p_day date) RETURNS date
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$ SELECT (date_trunc('month', p_day::timestamp) + interval '1 month - 1 day')::date $$;

CREATE FUNCTION commune_private.is_email(p_text text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
  SELECT coalesce(length(p_text) <= 254 AND p_text ~ '^[^@\s<>",;]+@[^@\s<>",;]+\.[^@\s<>",;.]{2,}$', false) $$;

-- A reference is the operator's own code for a home. An address would travel in
-- emails and lists, so one is turned away.
CREATE FUNCTION commune_private.looks_like_address(p_text text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
  SELECT coalesce(p_text ~* '\m[a-z]{1,2}\d[a-z\d]?\s*\d[a-z]{2}\M'
    OR p_text ~* '\d+\s*[a-z]?\s+\S+.*\m(road|street|lane|avenue|close|drive|way|rd|st|ave)\M', false) $$;

CREATE FUNCTION commune_private.verified_email(p_user_id text) RETURNS text
LANGUAGE sql STABLE SET search_path TO 'public', 'pg_temp' AS $$
  SELECT lower(a.email) FROM commune_private.accounts(ARRAY[p_user_id]) a WHERE a."emailVerified" IS TRUE $$;

-- Whether a stay is one the operator pays for today.
CREATE FUNCTION commune_private.tenancy_live(p_status text, p_ends_on date, p_commune_id uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'public', 'pg_temp' AS $$
  SELECT p_status = 'yes' AND p_commune_id IS NOT NULL AND (p_ends_on IS NULL OR p_ends_on >= commune_private.uk_today()) $$;

-- The stay that covers a commune today, if an operator pays for it.
CREATE FUNCTION commune_private.commune_tenancy(p_commune_id uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path TO 'public', 'pg_temp' AS $$
  SELECT t.id FROM commune_private.home_tenancies t
  WHERE t.commune_id = p_commune_id AND t.status = 'yes' AND commune_private.tenancy_live(t.status, t.ends_on, t.commune_id)
  ORDER BY t.ends_on DESC NULLS FIRST LIMIT 1 $$;

CREATE FUNCTION commune_private.commune_operator(p_commune_id uuid) RETURNS commune_private.operators
LANGUAGE sql STABLE SET search_path TO 'public', 'pg_temp' AS $$
  SELECT o.* FROM commune_private.home_tenancies t JOIN commune_private.operator_homes h ON h.id = t.home_id
    JOIN commune_private.operators o ON o.id = h.operator_id
  WHERE t.id = commune_private.commune_tenancy(p_commune_id) $$;

-- A failed payment leaves the homes working for two weeks.
CREATE FUNCTION commune_private.operator_in_grace(p_failed_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$ SELECT p_failed_at IS NULL OR p_failed_at > now() - interval '14 days' $$;

-- The most people a home covers.
CREATE FUNCTION commune_private.home_people_limit() RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$ SELECT 8 $$;

-- Takes a file its sender has just stored, for one use.
CREATE FUNCTION commune_private.use_home_file(p_file_id uuid, p_kind text) RETURNS uuid
LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $$
BEGIN
  IF p_file_id IS NULL THEN RETURN NULL; END IF;
  UPDATE commune_private.home_files SET used_at = now() WHERE id = p_file_id AND kind = p_kind AND uploaded_by = commune_private.data_api_user_id()
    AND stored_at IS NOT NULL AND used_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'That file didn''t arrive. Add it again.' USING ERRCODE = '22023'; END IF;
  RETURN p_file_id;
END;
$$;

CREATE FUNCTION commune_private.operator_command(p_request_id uuid, p_command text) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_actor text := commune_private.data_api_user_id(); v_row commune_private.operator_commands;
BEGIN
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'Request id required' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('operator-command:' || v_actor || ':' || p_request_id, 0));
  SELECT * INTO v_row FROM commune_private.operator_commands WHERE actor = v_actor AND request_id = p_request_id;
  IF v_row.command <> p_command THEN RAISE EXCEPTION 'That request was already used for something else' USING ERRCODE = '22023'; END IF;
  RETURN v_row.result;
END;
$$;

CREATE FUNCTION commune_private.operator_answer(p_request_id uuid, p_command text, p_result jsonb) RETURNS jsonb
LANGUAGE sql SET search_path TO 'public', 'pg_temp' AS $$
  INSERT INTO commune_private.operator_commands (actor, request_id, command, result)
    VALUES (commune_private.data_api_user_id(), p_request_id, p_command, p_result) RETURNING result $$;

-- The operator the caller works for, if their role allows what they are doing.
-- An owner can do everything. An operator still being checked can add homes and
-- write home packs, and nothing that reaches a resident.
CREATE FUNCTION commune_private.operator_for(p_roles text[], p_approved boolean DEFAULT false) RETURNS commune_private.operators
LANGUAGE plpgsql STABLE SET search_path TO 'public', 'pg_temp' AS $$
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

-- One of the operator's own homes, locked. Order: home, then commune.
CREATE FUNCTION commune_private.operator_home(p_operator_id uuid, p_home_id uuid) RETURNS commune_private.operator_homes
LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_home commune_private.operator_homes;
BEGIN
  SELECT * INTO v_home FROM commune_private.operator_homes WHERE id = p_home_id AND operator_id = p_operator_id AND removed_at IS NULL FOR UPDATE;
  IF v_home.id IS NULL THEN RAISE EXCEPTION 'That home isn''t in your list' USING ERRCODE = '42501'; END IF;
  RETURN v_home;
END;
$$;

CREATE FUNCTION commune_private.operator_note(p_operator_id uuid, p_actor text, p_kind text, p_home_id uuid DEFAULT NULL, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE sql SET search_path TO 'public', 'pg_temp' AS $$
  INSERT INTO commune_private.operator_log (operator_id, actor, kind, home_id, detail) VALUES (p_operator_id, p_actor, p_kind, p_home_id, left(p_detail, 240)) $$;

-- The people a home's operator is told live there: members of its commune, less
-- any the residents have marked as living elsewhere.
CREATE FUNCTION commune_private.home_people(p_tenancy_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO 'public', 'pg_temp' AS $$
  SELECT coalesce(jsonb_agg(commune_private.member_name(m.user_id) ORDER BY lower(commune_private.member_name(m.user_id)), m.user_id), '[]'::jsonb)
  FROM commune_private.home_tenancies t JOIN public.commune_members m ON m.commune_id = t.commune_id AND m.active
  WHERE t.id = p_tenancy_id
    AND NOT EXISTS (SELECT 1 FROM commune_private.home_not_residents n WHERE n.tenancy_id = t.id AND n.user_id = m.user_id) $$;

-- Notices under the bell --------------------------------------------------------

-- Seven more kinds, all about the home the reader lives in. As with a plan
-- notice the actor is the reader, so no name from the operator's team appears.
ALTER TABLE public.notifications DROP CONSTRAINT notifications_source_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_source_check CHECK (
  (reminder_id IS NOT NULL AND notice_kind IS NULL)
  OR (reminder_id IS NULL AND expense_id IS NOT NULL AND actor_user_id IS NOT NULL AND notice_kind IN
    ('receipt_reversed', 'expense_corrected', 'expense_voided', 'payment_reported', 'payment_confirmed', 'payment_declined'))
  OR (reminder_id IS NULL AND expense_id IS NULL AND commitment_id IS NOT NULL AND actor_user_id IS NOT NULL
    AND notice_kind IN ('pledge_changed', 'pledge_cancelled'))
  OR (reminder_id IS NULL AND expense_id IS NULL AND commitment_id IS NULL AND actor_user_id = recipient_user_id AND detail IS NOT NULL
    AND notice_kind IN ('trial_ending', 'commune_pausing', 'home_covered', 'home_ending', 'home_notice', 'home_visit', 'home_repair',
      'home_certificate', 'home_pack')));

-- As before, with titles for those seven.
CREATE OR REPLACE FUNCTION commune_private.snapshot_notifications(p_commune_id uuid, p_actor text) RETURNS jsonb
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

CREATE FUNCTION commune_private.notify_home(p_commune_id uuid, p_kind text, p_detail text) RETURNS void
LANGUAGE sql SET search_path TO 'public', 'pg_temp' AS $$
  INSERT INTO public.notifications (commune_id, recipient_user_id, actor_user_id, notice_kind, detail)
    SELECT m.commune_id, m.user_id, m.user_id, p_kind, left(p_detail, 240) FROM public.commune_members m WHERE m.commune_id = p_commune_id AND m.active $$;

-- Who pays ----------------------------------------------------------------------

-- As in 0053, and a commune an operator pays for takes no place in its host's plan.
CREATE OR REPLACE FUNCTION commune_private.host_communes(p_host text) RETURNS TABLE(commune_id uuid, place bigint)
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT c.id, row_number() OVER (ORDER BY c.created_by = p_host DESC, c.created_at, c.id)
  FROM public.commune_members m JOIN public.communes c ON c.id = m.commune_id
  WHERE m.user_id = p_host AND m.active AND commune_private.commune_host(c.id) = p_host
    AND commune_private.commune_tenancy(c.id) IS NULL;
$$;

-- As in 0054, and 'sponsor' when an operator pays for it but hasn't for two weeks.
CREATE OR REPLACE FUNCTION commune_private.uncovered_reason(p_commune_id uuid) RETURNS text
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

-- As in 0054, with words for a commune whose operator hasn't paid.
CREATE OR REPLACE FUNCTION commune_private.refuse_while_paused() RETURNS trigger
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

-- As in 0053, and a home an operator pays for has room for eight whatever its
-- host's own plan is.
CREATE OR REPLACE FUNCTION commune_private.check_plan_limits() RETURNS trigger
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

-- As in 0054, with who pays when it isn't the host. `plan`, `status` and
-- `endsAt` stay the host's own, so a client that knows nothing of operators
-- still reads `covered` and `paused` correctly.
CREATE OR REPLACE FUNCTION public.commune_plan(p_commune_id uuid) RETURNS jsonb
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

-- Keeping the two sides apart -----------------------------------------------------

-- Nobody who works for an operator is a member of a commune it pays for.
CREATE FUNCTION commune_private.keep_operators_out() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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
CREATE TRIGGER keep_operators_out BEFORE INSERT OR UPDATE OF active ON public.commune_members
  FOR EACH ROW EXECUTE FUNCTION commune_private.keep_operators_out();

-- Signing up, and being checked ----------------------------------------------------

CREATE FUNCTION public.start_operator(p_name text, p_kind text, p_company_number text, p_redress_scheme text, p_redress_number text,
  p_document_id uuid, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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
$$;

-- For Commune's own approvers: who is waiting, and everyone already decided.
CREATE FUNCTION public.operator_checks() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

CREATE FUNCTION public.decide_operator(p_operator_id uuid, p_decision text, p_note text, p_expected_version integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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
  INSERT INTO commune_private.operator_emails (kind, operator_id, user_id, queued_by)
    SELECT 'decided', p_operator_id, s.user_id, v_actor FROM commune_private.operator_staff s WHERE s.operator_id = p_operator_id AND s.active AND s.role = 'owner';
END;
$$;

-- The team ------------------------------------------------------------------------

CREATE FUNCTION public.invite_operator_staff(p_email text, p_role text, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

CREATE FUNCTION public.withdraw_operator_staff_invite(p_invite_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_operator commune_private.operators := commune_private.operator_for(ARRAY['owner']);
BEGIN
  UPDATE commune_private.operator_staff_invites SET status = 'withdrawn' WHERE id = p_invite_id AND operator_id = v_operator.id AND status = 'open';
  IF NOT FOUND THEN RAISE EXCEPTION 'That invitation is no longer open' USING ERRCODE = 'P0001'; END IF;
END;
$$;

CREATE FUNCTION public.answer_operator_staff_invite(p_invite_id uuid, p_accept boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

-- p_role NULL removes them. Anyone can leave; there is always an owner.
CREATE FUNCTION public.change_operator_staff(p_user_id text, p_role text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

CREATE FUNCTION public.mark_operator_seen() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
  UPDATE commune_private.operator_staff SET seen_at = now() WHERE user_id = commune_private.data_api_user_id() AND active $$;

-- Homes ----------------------------------------------------------------------------

-- Sends one invitation, or the same one again. The caller holds the home.
CREATE FUNCTION commune_private.send_home_invite(p_operator_id uuid, p_home commune_private.operator_homes, p_email text) RETURNS void
LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $$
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

-- p_homes: [{"reference", "building", "email"?}]. All of them or none.
CREATE FUNCTION public.add_operator_homes(p_homes jsonb, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

CREATE FUNCTION public.remove_operator_home(p_home_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

-- p_invites: [{"homeId", "email"}]. All of them or none.
CREATE FUNCTION public.invite_to_homes(p_invites jsonb, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

-- p_action: 'cancel_invite', 'stop' (at the end of the month), 'keep' (undo
-- stop), 'cancel_move'.
CREATE FUNCTION public.change_operator_home(p_home_id uuid, p_action text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

-- New residents take a home over on a day. The ones there keep their commune
-- and everything in it, and the operator stops paying for it that day; the new
-- ones start their own and never see the old one.
CREATE FUNCTION public.move_operator_home(p_home_id uuid, p_moving_on date, p_email text, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

-- Everything the caller's team can see, less their homes' work (0058) and bills
-- (0059). NULL for an account that works for nobody.
CREATE FUNCTION public.operator_account() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

-- The residents' side ------------------------------------------------------------------

-- Invitations to lead a home and to join a team, for the caller's own confirmed
-- address. Also says whether they are one of Commune's approvers.
CREATE FUNCTION public.my_home_invites() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

-- Yes or no. For a yes, p_commune_id is a commune they already run, or NULL to
-- start one called p_name. p_elsewhere lists members who don't live there.
CREATE FUNCTION public.answer_home_invite(p_invite_id uuid, p_accept boolean, p_commune_id uuid, p_name text, p_elsewhere text[], p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

-- What members see about who pays, and who the landlord is told lives there.
CREATE FUNCTION public.my_home(p_commune_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

-- An admin says who lives there; anyone can say it for themselves.
CREATE FUNCTION public.set_lives_here(p_commune_id uuid, p_user_id text, p_lives_here boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

-- The residents stop being paid for, today. Their commune stays as it is.
CREATE FUNCTION public.leave_landlord(p_commune_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

-- As in 0045, with the name of the landlord who pays for each commune, so the
-- app can show "Your home" there and leave every other commune as it is.
CREATE OR REPLACE FUNCTION public.my_communes() RETURNS jsonb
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

-- For the page where somebody joins: the landlord who will see their name, if
-- there is one. Takes an invitation link's token or a join code's, as the
-- previews of each do.
CREATE FUNCTION public.landlord_of_link(p_token text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
  SELECT (commune_private.commune_operator(coalesce(
    (SELECT i.commune_id FROM public.commune_invites i WHERE p_token ~ '^[0-9a-f]{64}$' AND i.token_hash = digest(p_token, 'sha256')
      AND i.expires_at > now() AND i.accepted_at IS NULL AND i.revoked_at IS NULL),
    (SELECT (commune_private.live_join_code(p_token)).commune_id)))).name $$;

-- What an email says, read again just before each try; NULL when it should no longer go.
CREATE FUNCTION commune_private.operator_email_details(p_id uuid) RETURNS jsonb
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
  ELSE
    RETURN NULL;
  END IF;
  IF v_more IS NULL THEN RETURN NULL; END IF;
  RETURN v_more || jsonb_build_object('kind', v_mail.kind, 'email', v_to, 'operator', v_operator.name);
END;
$$;

-- Grants ---------------------------------------------------------------------------------

DO $$
DECLARE v_name text;
BEGIN
  FOR v_name IN SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE (n.nspname = 'commune_private' AND p.proname IN ('uk_today', 'month_end', 'is_email', 'looks_like_address', 'verified_email', 'tenancy_live', 'commune_tenancy',
        'commune_operator', 'operator_in_grace', 'home_people_limit', 'use_home_file', 'operator_command', 'operator_answer', 'operator_for', 'operator_home', 'operator_note', 'home_people',
        'notify_home', 'keep_operators_out', 'send_home_invite', 'operator_email_details', 'snapshot_notifications', 'host_communes', 'uncovered_reason',
        'refuse_while_paused', 'check_plan_limits'))
      OR (n.nspname = 'public' AND p.proname IN ('commune_plan', 'start_operator', 'operator_checks', 'decide_operator', 'invite_operator_staff', 'withdraw_operator_staff_invite',
        'answer_operator_staff_invite', 'change_operator_staff', 'mark_operator_seen', 'add_operator_homes', 'remove_operator_home', 'invite_to_homes', 'change_operator_home',
        'move_operator_home', 'operator_account', 'my_home_invites', 'answer_home_invite', 'my_home', 'set_lives_here', 'leave_landlord', 'landlord_of_link')) LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', v_name);
    IF v_name NOT LIKE 'commune_private.%' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', v_name); END IF;
  END LOOP;
END;
$$;

COMMIT;
