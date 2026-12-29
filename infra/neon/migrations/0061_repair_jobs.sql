-- Passing a repair to somebody outside Commune: a plumber, a joiner, an
-- electrician. The landlord's team makes a link for one repair and sends it
-- themselves. Whoever holds it sees that job alone: what is wrong, the photo,
-- which home, and what the landlord added. They can say when they are coming
-- and that it is fixed, and the home and the landlord are told.
--
-- They are never told who lives there, who sent it, or that there is anything
-- else to see, and the residents see whose hands it is in.
--
-- The link is the only key, so it is long and random, works for one repair, and
-- stops 30 days after it was made (or a week after the day booked, if that is
-- later), when the landlord ends it, or when they pass the job to someone else.
-- It is kept as it is, for the team to send again.
--
-- No signed-out role gains anything here: apps/reminder-worker reads and
-- answers a job for the page at /job/<link>, with the two functions marked
-- "worker only".
--
-- It also restates delete_my_account (0056), which was written before there
-- were landlords, so that it clears out what 0052 to 0061 keep about a person.
-- That part is at the end, with what goes and what stays.
--
-- Depends on 0056, 0058 and 0060. Local only until it is released.
BEGIN;

CREATE TABLE commune_private.repair_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  repair_id uuid NOT NULL REFERENCES commune_private.home_repairs (id),
  token text NOT NULL UNIQUE CHECK (token ~ '^[0-9a-f]{64}$'),
  -- As the landlord typed it: "Dave's Plumbing".
  passed_to text NOT NULL CHECK (length(passed_to) BETWEEN 2 AND 60),
  note text CHECK (length(note) <= 300),
  passed_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);
-- One pair of hands at a time.
CREATE UNIQUE INDEX repair_jobs_open ON commune_private.repair_jobs (repair_id) WHERE ended_at IS NULL;
REVOKE ALL ON commune_private.repair_jobs FROM PUBLIC;

CREATE FUNCTION commune_private.repair_job_ends(p_job commune_private.repair_jobs, p_repair commune_private.home_repairs) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path TO 'public', 'pg_temp' AS $$
  SELECT greatest(p_job.passed_at + interval '30 days', (p_repair.booked_on + 8)::timestamp AT TIME ZONE 'Europe/London') $$;

-- Booking a repair or marking it fixed, whoever says so, and telling the home.
-- The caller has locked the repair and checked it is theirs to answer.
CREATE FUNCTION commune_private.answer_repair(p_repair commune_private.home_repairs, p_expected_version integer, p_fixed boolean, p_on date, p_from smallint, p_message text) RETURNS void
LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $$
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

-- As in 0058, by way of answer_repair.
CREATE OR REPLACE FUNCTION public.answer_home_repair(p_repair_id uuid, p_expected_version integer, p_fixed boolean, p_on date, p_from smallint, p_message text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_operator commune_private.operators := commune_private.operator_for(ARRAY['repairs'], true); v_repair commune_private.home_repairs;
BEGIN
  SELECT r.* INTO v_repair FROM commune_private.home_repairs r JOIN commune_private.operator_homes h ON h.id = r.home_id WHERE r.id = p_repair_id AND h.operator_id = v_operator.id FOR UPDATE OF r;
  IF v_repair.id IS NULL THEN RAISE EXCEPTION 'That repair isn''t in your list' USING ERRCODE = '42501'; END IF;
  PERFORM commune_private.answer_repair(v_repair, p_expected_version, p_fixed, p_on, p_from, p_message);
  PERFORM commune_private.operator_note(v_operator.id, commune_private.data_api_user_id(), CASE WHEN p_fixed THEN 'repair_fixed' ELSE 'repair_booked' END, v_repair.home_id, v_repair.title);
END;
$$;

-- The landlord's side -------------------------------------------------------------------------

-- Passes a repair on, and answers with the link's own part. Passing it again
-- ends the last link.
CREATE FUNCTION public.pass_home_repair(p_repair_id uuid, p_to text, p_note text, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

CREATE FUNCTION public.end_repair_job(p_job_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_operator commune_private.operators := commune_private.operator_for(ARRAY['repairs']); v_row record;
BEGIN
  UPDATE commune_private.repair_jobs j SET ended_at = now() FROM commune_private.home_repairs r JOIN commune_private.operator_homes h ON h.id = r.home_id
    WHERE j.id = p_job_id AND r.id = j.repair_id AND h.operator_id = v_operator.id AND j.ended_at IS NULL RETURNING r.home_id, r.title, j.passed_to INTO v_row;
  IF v_row.home_id IS NULL THEN RAISE EXCEPTION 'That link has already ended' USING ERRCODE = 'P0001'; END IF;
  PERFORM commune_private.operator_note(v_operator.id, commune_private.data_api_user_id(), 'job_ended', v_row.home_id, v_row.passed_to || ': ' || v_row.title);
END;
$$;

-- The side of whoever holds the link: worker only ------------------------------------------------

-- The job behind a link, or NULL once it has ended, however it ended. A job
-- that is done says so, and no longer where the home is or what was sent.
CREATE FUNCTION commune_private.repair_job(p_token text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO 'public', 'pg_temp' AS $$
  SELECT jsonb_build_object('operator', o.name, 'to', j.passed_to, 'title', r.title, 'status', r.status, 'version', r.version, 'today', commune_private.uk_today())
    || CASE WHEN r.status = 'fixed' THEN jsonb_build_object('fixedOn', r.fixed_on)
      ELSE jsonb_build_object('reference', h.reference, 'building', h.building, 'detail', r.detail, 'urgent', r.urgent, 'note', j.note, 'sentAt', r.sent_at, 'bookedOn', r.booked_on, 'bookedFrom', r.booked_from,
        'photo', (SELECT jsonb_build_object('id', f.id, 'contentType', f.content_type) FROM commune_private.home_files f WHERE f.id = r.file_id AND f.stored_at IS NOT NULL)) END
  FROM commune_private.repair_jobs j JOIN commune_private.home_repairs r ON r.id = j.repair_id
    JOIN commune_private.operator_homes h ON h.id = r.home_id JOIN commune_private.operators o ON o.id = h.operator_id
  WHERE j.token = p_token AND j.ended_at IS NULL AND commune_private.repair_job_ends(j, r) > now() AND r.status <> 'withdrawn' AND h.removed_at IS NULL AND o.status = 'approved' $$;

-- They are coming (a day and a time) or it is fixed (neither).
CREATE FUNCTION commune_private.answer_repair_job(p_token text, p_expected_version integer, p_fixed boolean, p_on date, p_from smallint) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $$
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

-- As in 0060, and an alert when whoever has a job books it or fixes it.
CREATE OR REPLACE FUNCTION commune_private.operator_note(p_operator_id uuid, p_actor text, p_kind text, p_home_id uuid DEFAULT NULL, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $$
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

-- As in 0058, with who has each repair.
CREATE OR REPLACE FUNCTION public.operator_work() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

CREATE OR REPLACE FUNCTION public.my_home_work(p_commune_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

-- Deleting an account ---------------------------------------------------------

-- What a landlord's side holds about somebody who deletes their account:
--
--   On a landlord's team, they leave it. If they were its only owner, whoever
--     has been there longest becomes one, as in a commune. With nobody left the
--     landlord's account closes as decide_operator closes one: homes stay
--     covered to the end of the month, and their residents are told. Bills are
--     kept, with the name they were made out to. Without any, the name and
--     company details go too.
--   Papers they sent to show who they are, and anything uploaded and never
--     used, are erased.
--   In a home, their place goes with their place in the commune. A commune
--     deleted with them stops being paid for that day.
--   Invitations to their address go, and so do their phones, unsent emails,
--     requests and the name or address kept in a team's activity.
--   What others rely on stays, with an id that leads to nobody: repairs sent,
--     visits asked for, notices, certificates and homes invited.

-- Files whose bytes still have to be erased. apps/reminder-worker does that,
-- then takes them off here. Nothing says whose they were.
CREATE TABLE commune_private.home_files_to_erase (
  id uuid PRIMARY KEY,
  since timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON commune_private.home_files_to_erase FROM PUBLIC;

-- The caller has locked no commune yet: homes come first, as in every command
-- about one.
CREATE FUNCTION commune_private.erase_from_operators(p_user_id text, p_email text) RETURNS void
LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $$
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

-- As in 0056, with the landlord's side first, and any stay in a commune that
-- is deleted ended with it.
CREATE OR REPLACE FUNCTION public.delete_my_account() RETURNS jsonb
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

-- The bytes are gone from storage. Worker only.
CREATE FUNCTION commune_private.home_file_erased(p_file_id uuid) RETURNS void
LANGUAGE sql SET search_path TO 'public', 'pg_temp' AS $$ DELETE FROM commune_private.home_files_to_erase WHERE id = p_file_id $$;

DO $$
DECLARE v_name text;
BEGIN
  FOR v_name IN SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE (n.nspname = 'commune_private' AND p.proname IN ('repair_job_ends', 'answer_repair', 'repair_job', 'answer_repair_job', 'operator_note', 'erase_from_operators', 'home_file_erased'))
      OR (n.nspname = 'public' AND p.proname IN ('answer_home_repair', 'pass_home_repair', 'end_repair_job', 'operator_work', 'my_home_work', 'delete_my_account')) LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', v_name);
    IF v_name NOT LIKE 'commune_private.%' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', v_name); END IF;
  END LOOP;
END;
$$;

COMMIT;
