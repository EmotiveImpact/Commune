-- Deleting your own account, from the app, with no one to ask first. The App
-- Store requires it of every app people can sign up in.
--
-- Everything happens in one transaction: either the account is gone, or
-- nothing changed. What it does:
--
--   Communes with nobody else in them are deleted with all they hold.
--   Every other commune the person is in carries on without them. If they were
--     its only admin, the member who has been there longest becomes one.
--     Repeating bills that include them are paused, their chores pass on as
--     they do for anyone who leaves, and what they had not yet put into a fund
--     is no longer promised.
--   Bills, repayments and what they added for everyone stay, because they are
--     other people's records too. Their name comes off: the account it is read
--     from is gone, and the copies kept in chores and activity are changed to
--     "Former member".
--   Money still owed does not stop it. An unpaid share stays on the bill, and
--     an admin can already void or correct a bill whose payer has left.
--     What somebody pays towards such a bill is recorded on their word, as
--     nobody is left to confirm it (report_share_payment, at the end).
--   Everything that is only about them is deleted: pay links, notices,
--     settings, confirmed number, invitations with their address, requests to
--     join, problem reports, the plan record, and the sign-in itself with its
--     sessions.
--
-- Two things outlive an account. trial_claims holds a fingerprint of the
-- address of someone who has used the free week, so that it is used once.
-- email_suppressions holds addresses that must not be written to again.
--
-- An access token issued before the deletion stays valid until it runs out
-- (15 minutes at most). With it the function can be asked again, which is how
-- an app that lost the first answer finds out that it worked.
BEGIN;

-- A person's name, as copied into who did a chore last.
CREATE FUNCTION commune_private.done_without_names(p_done jsonb, p_names text[]) RETURNS jsonb
LANGUAGE sql IMMUTABLE
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT CASE WHEN jsonb_typeof(p_done) IS DISTINCT FROM 'object' THEN p_done ELSE
    (SELECT coalesce(jsonb_object_agg(e.key, CASE WHEN e.key IN ('by', 'markedBy', 'covering') AND e.value #>> '{}' = ANY (p_names)
      THEN to_jsonb('Former member'::text) ELSE e.value END), '{}'::jsonb) FROM jsonb_each(p_done) e) END;
$$;

-- Deletes a commune with everything in it. The caller holds its lock and has
-- decided that nobody else is in it.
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

-- Takes a person who is leaving for good out of a commune that others are
-- still in. The caller holds the commune's lock.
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

-- Takes the copies of a person's name out of a commune's chores and activity.
-- Chores and activity hold names as text, so a name that another member shares
-- is left where the record does not say whose it is.
CREATE FUNCTION commune_private.erase_member_name(p_commune_id uuid, p_user_id text) RETURNS void
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $$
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
$$;

-- Deletes the sign-in itself. Its sessions, passwords and linked Google or
-- Apple sign-ins go with it; codes and links waiting for the address are kept
-- separately. The only function that writes to neon_auth: everything else
-- reads accounts through commune_private.accounts. A local database keeps text
-- ids and may have no verification table, so each statement runs only where it
-- fits.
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

CREATE FUNCTION public.delete_my_account() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_email text; v_known boolean; v_commune uuid;
  v_erased integer := 0; v_left integer := 0;
BEGIN
  -- The same lock as creating a commune, so neither runs in the middle of the other.
  PERFORM pg_advisory_xact_lock(hashtextextended('commune-create:' || v_actor, 0));
  SELECT lower(a.email) INTO v_email FROM commune_private.accounts(ARRAY[v_actor]) a;
  v_known := FOUND;

  -- Communes first, in id order, as every other command locks them.
  FOR v_commune IN SELECT co.id FROM public.communes co
      WHERE EXISTS (SELECT 1 FROM public.commune_members m WHERE m.commune_id = co.id AND m.user_id = v_actor)
      ORDER BY co.id FOR UPDATE LOOP
    IF EXISTS (SELECT 1 FROM public.commune_members WHERE commune_id = v_commune AND user_id = v_actor AND active) THEN
      IF NOT EXISTS (SELECT 1 FROM public.commune_members WHERE commune_id = v_commune AND user_id <> v_actor AND active) THEN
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
  DELETE FROM commune_private.store_events WHERE app_user_id = v_actor;

  IF v_known THEN
    PERFORM commune_private.erase_sign_in(v_actor, v_email);
  END IF;
  RETURN jsonb_build_object('alreadyDeleted', NOT v_known, 'communesDeleted', v_erased, 'communesLeft', v_left);
END;
$$;

-- "I've paid" for a bill whose payer has gone. Until now
-- nobody could leave while they were still owed, so this could not come up.
CREATE OR REPLACE FUNCTION public.report_share_payment(p_share_id uuid, p_amount_minor bigint, p_sent_on date, p_reference text, p_request_id uuid) RETURNS jsonb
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

REVOKE ALL ON FUNCTION commune_private.done_without_names(jsonb, text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION commune_private.erase_commune(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION commune_private.withdraw_member(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION commune_private.erase_member_name(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION commune_private.erase_sign_in(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.delete_my_account() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_my_account() TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
