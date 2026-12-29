-- What passes between an operator and a home it pays for (0057): repairs,
-- visits, notices, safety certificates and the home pack.
--
-- Repairs, certificates and the home pack stay with the home when residents
-- change. A repair is only ever shown to the residents who sent it and to the
-- operator, so new residents don't read what the last ones wrote.
--
-- The operator is told that "the home" asked for a repair or answered a visit,
-- never which person. They are not told who has read a notice.
--
-- Files (a repair's photo, a certificate) are kept in object storage. The
-- database holds what each one is and decides who may open it
-- (home_file_access), which the email worker asks before every read.
--
-- Depends on 0057. Local only until it is released.
BEGIN;

CREATE TABLE commune_private.home_repairs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  home_id uuid NOT NULL REFERENCES commune_private.operator_homes (id),
  tenancy_id uuid NOT NULL REFERENCES commune_private.home_tenancies (id),
  title text NOT NULL CHECK (length(title) BETWEEN 3 AND 80),
  detail text NOT NULL DEFAULT '' CHECK (length(detail) <= 600),
  urgent boolean NOT NULL DEFAULT false,
  file_id uuid REFERENCES commune_private.home_files (id),
  -- Shown to the other residents and never to the operator.
  sent_by text NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'booked', 'fixed', 'withdrawn')),
  booked_on date,
  booked_from smallint CHECK (booked_from BETWEEN 8 AND 18),
  reply text CHECK (length(reply) <= 140),
  fixed_on date,
  version integer NOT NULL DEFAULT 1,
  CHECK ((status <> 'booked' OR (booked_on IS NOT NULL AND booked_from IS NOT NULL)) AND (status = 'fixed') = (fixed_on IS NOT NULL))
);
CREATE INDEX home_repairs_home ON commune_private.home_repairs (home_id, sent_at DESC);
CREATE INDEX home_repairs_tenancy ON commune_private.home_repairs (tenancy_id);

CREATE TABLE commune_private.home_visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  home_id uuid NOT NULL REFERENCES commune_private.operator_homes (id),
  tenancy_id uuid NOT NULL REFERENCES commune_private.home_tenancies (id),
  why text NOT NULL CHECK (length(why) BETWEEN 3 AND 80),
  -- Two hours from this hour, UK time.
  visit_on date NOT NULL,
  visit_from smallint NOT NULL CHECK (visit_from BETWEEN 8 AND 18),
  status text NOT NULL DEFAULT 'asked' CHECK (status IN ('asked', 'yes', 'other', 'cancelled')),
  other_on date,
  other_from smallint CHECK (other_from BETWEEN 8 AND 18),
  asked_by text NOT NULL,
  asked_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CHECK (status <> 'other' OR (other_on IS NOT NULL AND other_from IS NOT NULL))
);
CREATE INDEX home_visits_home ON commune_private.home_visits (home_id, visit_on);

CREATE TABLE commune_private.home_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id uuid NOT NULL REFERENCES commune_private.operators (id),
  building text,
  title text NOT NULL CHECK (length(title) BETWEEN 3 AND 60),
  body text NOT NULL CHECK (length(body) BETWEEN 3 AND 600),
  sent_by text NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX home_notices_operator ON commune_private.home_notices (operator_id, sent_at DESC);
CREATE TABLE commune_private.home_notice_copies (
  notice_id uuid NOT NULL REFERENCES commune_private.home_notices (id),
  tenancy_id uuid NOT NULL REFERENCES commune_private.home_tenancies (id),
  PRIMARY KEY (notice_id, tenancy_id)
);
CREATE INDEX home_notice_copies_tenancy ON commune_private.home_notice_copies (tenancy_id);

-- The newest of each kind is the one in force; earlier ones are kept.
CREATE TABLE commune_private.home_certificates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  home_id uuid NOT NULL REFERENCES commune_private.operator_homes (id),
  kind text NOT NULL CHECK (kind IN ('gas', 'electrics')),
  checked_on date NOT NULL,
  due_on date NOT NULL,
  file_id uuid NOT NULL REFERENCES commune_private.home_files (id),
  added_by text NOT NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  replaced_at timestamptz,
  CHECK (due_on > checked_on)
);
CREATE UNIQUE INDEX home_certificates_current ON commune_private.home_certificates (home_id, kind) WHERE replaced_at IS NULL;
CREATE TABLE commune_private.home_certificate_reminders (
  certificate_id uuid NOT NULL REFERENCES commune_private.home_certificates (id),
  days integer NOT NULL CHECK (days IN (60, 30, 7)),
  queued_on date NOT NULL,
  PRIMARY KEY (certificate_id, days)
);

CREATE TABLE commune_private.home_packs (
  operator_id uuid NOT NULL REFERENCES commune_private.operators (id),
  building text NOT NULL,
  -- [{"title", "body"}]
  sections jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  changed_by text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (operator_id, building)
);

REVOKE ALL ON commune_private.home_repairs, commune_private.home_visits, commune_private.home_notices, commune_private.home_notice_copies,
  commune_private.home_certificates, commune_private.home_certificate_reminders, commune_private.home_packs FROM PUBLIC;

-- Helpers -----------------------------------------------------------------------

-- "Tuesday 6 January, 10am to 12pm", as both sides read it.
CREATE FUNCTION commune_private.visit_words(p_on date, p_from smallint) RETURNS text
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  SELECT to_char(p_on, 'FMDay FMDD FMMonth') || ', ' || CASE WHEN p_from > 12 THEN p_from - 12 ELSE p_from END || CASE WHEN p_from < 12 THEN 'am' ELSE 'pm' END
    || ' to ' || CASE WHEN p_from + 2 > 12 THEN p_from - 10 ELSE p_from + 2 END || CASE WHEN p_from + 2 < 12 THEN 'am' ELSE 'pm' END $$;

-- At least 24 hours away, and not absurdly far.
CREATE FUNCTION commune_private.enough_notice(p_on date, p_from smallint) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'public', 'pg_temp' AS $$
  SELECT coalesce(p_from BETWEEN 8 AND 18 AND (p_on + make_interval(hours => p_from)) AT TIME ZONE 'Europe/London' >= now() + interval '24 hours'
    AND p_on <= commune_private.uk_today() + 366, false) $$;

-- The stay an operator may write to: said yes, and in the home today.
CREATE FUNCTION commune_private.home_tenancy_now(p_home_id uuid) RETURNS commune_private.home_tenancies
LANGUAGE sql STABLE SET search_path TO 'public', 'pg_temp' AS $$
  SELECT t.* FROM commune_private.home_tenancies t JOIN commune_private.operator_homes h ON h.id = t.home_id
  WHERE t.home_id = p_home_id AND commune_private.tenancy_live(t.status, t.ends_on, t.commune_id)
    AND NOT (coalesce(h.moving_on >= commune_private.uk_today(), false) AND t.ends_on IS NULL)
  ORDER BY t.ends_on DESC NULLS FIRST LIMIT 1 $$;

-- The caller's own home, for a member of the commune in it. Locks it.
CREATE FUNCTION commune_private.resident_tenancy(p_commune_id uuid) RETURNS commune_private.home_tenancies
LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_tenancy commune_private.home_tenancies;
BEGIN
  IF NOT public.is_commune_member(p_commune_id) THEN RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_tenancy FROM commune_private.home_tenancies WHERE id = commune_private.commune_tenancy(p_commune_id) FOR SHARE;
  IF v_tenancy.id IS NULL THEN RAISE EXCEPTION 'No landlord pays for this commune any more' USING ERRCODE = 'P0001'; END IF;
  RETURN v_tenancy;
END;
$$;

CREATE FUNCTION commune_private.home_operator(p_home_id uuid) RETURNS commune_private.operators
LANGUAGE sql STABLE SET search_path TO 'public', 'pg_temp' AS $$
  SELECT o.* FROM commune_private.operator_homes h JOIN commune_private.operators o ON o.id = h.operator_id WHERE h.id = p_home_id $$;

-- Files -------------------------------------------------------------------------------

CREATE FUNCTION public.new_home_file(p_kind text, p_content_type text, p_size_bytes integer) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

-- For the file server only. What a person may do with a file, or NULL: only its
-- sender may store it, once, within the hour; and only the people it was sent
-- to may open it.
CREATE FUNCTION commune_private.home_file_access(p_file_id uuid, p_user_id text, p_store boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path TO 'public', 'pg_temp' AS $$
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

CREATE FUNCTION commune_private.home_file_stored(p_file_id uuid) RETURNS void
LANGUAGE sql SET search_path TO 'public', 'pg_temp' AS $$ UPDATE commune_private.home_files SET stored_at = now() WHERE id = p_file_id AND stored_at IS NULL $$;

-- Repairs ---------------------------------------------------------------------------------

CREATE FUNCTION public.send_home_repair(p_commune_id uuid, p_title text, p_detail text, p_urgent boolean, p_file_id uuid, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

-- p_action: 'withdraw' one nobody has answered, or say it's 'still_broken' after being marked fixed.
CREATE FUNCTION public.change_home_repair(p_repair_id uuid, p_action text, p_expected_version integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

-- The operator books it (with a day) or marks it fixed (without one).
CREATE FUNCTION public.answer_home_repair(p_repair_id uuid, p_expected_version integer, p_fixed boolean, p_on date, p_from smallint, p_message text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_operator commune_private.operators := commune_private.operator_for(ARRAY['repairs'], true); v_repair commune_private.home_repairs; v_tenancy commune_private.home_tenancies;
  v_message text := nullif(btrim(coalesce(p_message, '')), '');
BEGIN
  SELECT r.* INTO v_repair FROM commune_private.home_repairs r JOIN commune_private.operator_homes h ON h.id = r.home_id WHERE r.id = p_repair_id AND h.operator_id = v_operator.id FOR UPDATE OF r;
  IF v_repair.id IS NULL THEN RAISE EXCEPTION 'That repair isn''t in your list' USING ERRCODE = '42501'; END IF;
  IF v_repair.version IS DISTINCT FROM p_expected_version OR v_repair.status NOT IN ('new', 'booked') THEN
    RAISE EXCEPTION 'That repair has changed. Look again.' USING ERRCODE = 'P0001';
  END IF;
  IF length(v_message) > 140 THEN RAISE EXCEPTION 'Keep the message to 140 characters' USING ERRCODE = '22023'; END IF;
  IF p_fixed THEN
    UPDATE commune_private.home_repairs SET status = 'fixed', fixed_on = commune_private.uk_today(), reply = coalesce(v_message, reply), version = version + 1 WHERE id = p_repair_id;
  ELSE
    IF p_on IS NULL OR p_on < commune_private.uk_today() OR p_on > commune_private.uk_today() + 366 OR p_from IS NULL OR p_from NOT BETWEEN 8 AND 18 THEN
      RAISE EXCEPTION 'Choose today or later' USING ERRCODE = '22023';
    END IF;
    UPDATE commune_private.home_repairs SET status = 'booked', booked_on = p_on, booked_from = p_from, reply = v_message, version = version + 1 WHERE id = p_repair_id;
  END IF;
  SELECT * INTO v_tenancy FROM commune_private.home_tenancies WHERE id = v_repair.tenancy_id;
  IF commune_private.tenancy_live(v_tenancy.status, v_tenancy.ends_on, v_tenancy.commune_id) THEN
    PERFORM commune_private.notify_home(v_tenancy.commune_id, 'home_repair', CASE WHEN p_fixed THEN v_repair.title || ': marked as fixed.'
      ELSE v_repair.title || ': ' || commune_private.visit_words(p_on, p_from) || '.' END);
  END IF;
  PERFORM commune_private.operator_note(v_operator.id, commune_private.data_api_user_id(), CASE WHEN p_fixed THEN 'repair_fixed' ELSE 'repair_booked' END, v_repair.home_id, v_repair.title);
END;
$$;

-- Visits --------------------------------------------------------------------------------------

-- A new visit, or another time for one the residents haven't agreed (p_visit_id).
CREATE FUNCTION public.ask_home_visit(p_home_id uuid, p_why text, p_on date, p_from smallint, p_visit_id uuid, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

-- The operator takes the time the residents suggested, or calls a visit off.
CREATE FUNCTION public.change_home_visit(p_visit_id uuid, p_action text, p_expected_version integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

-- The residents say yes (no day), or suggest another time.
CREATE FUNCTION public.answer_home_visit(p_visit_id uuid, p_on date, p_from smallint, p_expected_version integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

-- Notices -----------------------------------------------------------------------------------------

CREATE FUNCTION public.send_home_notice(p_building text, p_title text, p_body text, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

-- Certificates ------------------------------------------------------------------------------------------

-- Gas is due every year, electrics every five at most: a report can ask for
-- sooner (p_due_on). A gas check done in the two months before it was due keeps
-- its date.
CREATE FUNCTION public.add_home_certificate(p_home_id uuid, p_kind text, p_checked_on date, p_due_on date, p_file_id uuid, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

-- For the email sweep: one email a day to each person who looks after them,
-- however many homes it covers. Returns how many emails were queued.
CREATE FUNCTION commune_private.queue_certificate_reminders() RETURNS integer
LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $$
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

-- Home packs --------------------------------------------------------------------------------------------------

CREATE FUNCTION public.save_home_pack(p_building text, p_sections jsonb, p_expected_version integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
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

-- Reading ------------------------------------------------------------------------------------------------------------

-- The operator's side. Billing sees none of it.
CREATE FUNCTION public.operator_work() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_operator commune_private.operators := commune_private.operator_for(ARRAY['homes', 'repairs']); v_today date := commune_private.uk_today();
BEGIN
  RETURN jsonb_build_object(
    'repairs', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'homeId', r.home_id, 'title', r.title, 'detail', r.detail, 'urgent', r.urgent, 'fileId', r.file_id, 'sentAt', r.sent_at,
        'status', r.status, 'bookedOn', r.booked_on, 'bookedFrom', r.booked_from, 'reply', r.reply, 'fixedOn', r.fixed_on, 'version', r.version) ORDER BY r.sent_at DESC), '[]'::jsonb)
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

-- The residents' side: their own repairs, visits and notices, and the home's
-- certificates and pack. NULL when no landlord pays for this commune.
CREATE FUNCTION public.my_home_work(p_commune_id uuid) RETURNS jsonb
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
        'status', r.status, 'bookedOn', r.booked_on, 'bookedFrom', r.booked_from, 'reply', r.reply, 'fixedOn', r.fixed_on, 'version', r.version) ORDER BY r.sent_at DESC), '[]'::jsonb)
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

-- As in 0057, with the emails this migration adds.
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
    WHERE (n.nspname = 'commune_private' AND p.proname IN ('visit_words', 'enough_notice', 'home_tenancy_now', 'resident_tenancy', 'home_operator', 'home_file_access', 'home_file_stored',
        'queue_certificate_reminders', 'operator_email_details'))
      OR (n.nspname = 'public' AND p.proname IN ('new_home_file', 'send_home_repair', 'change_home_repair', 'answer_home_repair', 'ask_home_visit', 'change_home_visit', 'answer_home_visit',
        'send_home_notice', 'add_home_certificate', 'save_home_pack', 'operator_work', 'my_home_work')) LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', v_name);
    IF v_name NOT LIKE 'commune_private.%' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', v_name); END IF;
  END LOOP;
END;
$$;

COMMIT;
