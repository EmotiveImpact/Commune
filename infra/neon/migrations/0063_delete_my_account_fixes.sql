-- Four gaps in deleting an account (0056), found in review.
--
--   A payment already reported to the person who deletes is recorded, on the
--     word of whoever sent it. It was closed, which asked them to pay again.
--   Whoever recorded a payment to someone who has left can reverse it, with a
--     reason. Only the bill's payer could, and that person is gone.
--   A deleted account cannot join a commune by its code with an access token
--     that has not run out yet (15 minutes at most). Accepting an invitation
--     already checked this. It can still start an empty one of its own.
--   A name comes off the chores the person did even when somebody else in the
--     commune has the same one, wherever the record says whose it is.
--
-- Needs 0056. Existing functions only: no new grants.
BEGIN;

CREATE OR REPLACE FUNCTION commune_private.withdraw_member(p_commune_id uuid, p_user_id text) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_bill record; v_pledge record; v_sent record; v_receipt uuid;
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

  -- Nobody is left to confirm a payment to them, so one already reported is
  -- recorded on the word of whoever sent it, as report_share_payment does from
  -- now on. Closing it would ask them to pay again. One that no longer fits
  -- what is owed is closed. One they sent to somebody else still waits for
  -- that person.
  FOR v_sent IN SELECT r.id, r.share_id, r.amount_minor, r.sent_on, r.reference, r.reported_by, r.request_id,
        r.amount_minor <= s.amount_minor - s.settled_minor AND NOT commune_private.expense_is_voided(e.id) AS fits
      FROM public.expense_share_payment_reports r JOIN public.expense_shares s ON s.id = r.share_id JOIN public.expenses e ON e.id = s.expense_id
      WHERE e.commune_id = p_commune_id AND e.paid_by_user_id = p_user_id AND r.status = 'pending'
      ORDER BY r.id FOR UPDATE OF s, r LOOP
    IF v_sent.fits THEN
      INSERT INTO public.expense_share_receipts (share_id, amount_minor, received_on, reference, recorded_by, request_id)
        VALUES (v_sent.share_id, v_sent.amount_minor, v_sent.sent_on, v_sent.reference, v_sent.reported_by, v_sent.request_id) RETURNING id INTO v_receipt;
      PERFORM commune_private.project_share_settlement(v_sent.share_id);
      UPDATE public.expense_share_payment_reports SET status = 'confirmed', resolved_at = now(), resolved_by = v_sent.reported_by,
          receipt_id = v_receipt, resolution_note = NULL
        WHERE id = v_sent.id;
    ELSE
      UPDATE public.expense_share_payment_reports SET status = 'closed', resolved_at = now(),
          resolution_note = 'The person who paid this bill has left'
        WHERE id = v_sent.id;
    END IF;
  END LOOP;

  -- Their chores pass on through the same trigger as for anyone who leaves.
  UPDATE public.commune_members SET active = false, left_at = now() WHERE commune_id = p_commune_id AND user_id = p_user_id;
  PERFORM commune_private.revoke_orphaned_invites(p_commune_id);
END;
$$;

CREATE OR REPLACE FUNCTION commune_private.erase_member_name(p_commune_id uuid, p_user_id text) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE v_names text[]; v_name text; v_done record;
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

  -- What the record ties to them by account loses their name even when somebody
  -- else here has the same one. Later entries for the chore, and the chore
  -- itself, carry a copy that changes with it, so what could be undone still
  -- can. A copy comes from the last completion that stood at the time, so one
  -- the namesake made the same day, which reads alike, is never taken for theirs.
  PERFORM set_config('commune.occurrence_event', 'on', true);
  FOR v_done IN SELECT o.id, o.operation_id, o.acted_at, o.undone_at, o.next_last_done AS was, o.next_last_done
        || CASE WHEN o.done_by_id = p_user_id THEN '{"by": "Former member"}'::jsonb ELSE '{}'::jsonb END
        || CASE WHEN o.actor_id = p_user_id AND o.next_last_done ? 'markedBy' THEN '{"markedBy": "Former member"}'::jsonb ELSE '{}'::jsonb END
        || CASE WHEN o.assignee_id = p_user_id AND o.next_last_done ? 'covering' THEN '{"covering": "Former member"}'::jsonb ELSE '{}'::jsonb END AS becomes
      FROM public.operation_occurrences o
      WHERE o.commune_id = p_commune_id AND o.action = 'completed' AND jsonb_typeof(o.next_last_done) = 'object'
        AND p_user_id IN (o.done_by_id, o.actor_id, o.assignee_id)
      ORDER BY o.acted_at, o.id LOOP
    CONTINUE WHEN v_done.becomes = v_done.was;
    UPDATE public.operation_occurrences SET next_last_done = v_done.becomes WHERE id = v_done.id;
    UPDATE public.operation_occurrences l SET
        prev_last_done = CASE WHEN l.prev_last_done = v_done.was THEN v_done.becomes ELSE l.prev_last_done END,
        next_last_done = CASE WHEN l.action <> 'completed' AND l.next_last_done = v_done.was THEN v_done.becomes ELSE l.next_last_done END
      WHERE l.operation_id = v_done.operation_id AND l.acted_at > v_done.acted_at
        AND (v_done.undone_at IS NULL OR v_done.undone_at > l.acted_at)
        AND NOT EXISTS (SELECT 1 FROM public.operation_occurrences k WHERE k.operation_id = l.operation_id AND k.action = 'completed'
          AND k.acted_at > v_done.acted_at AND k.acted_at < l.acted_at AND (k.undone_at IS NULL OR k.undone_at > l.acted_at));
    UPDATE public.commune_operations c SET last_done = v_done.becomes
      WHERE c.id = v_done.operation_id AND c.last_done = v_done.was AND v_done.undone_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.operation_occurrences k WHERE k.operation_id = c.id AND k.action = 'completed'
          AND k.acted_at > v_done.acted_at AND k.undone_at IS NULL);
  END LOOP;
  PERFORM set_config('commune.occurrence_event', 'off', true);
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

CREATE OR REPLACE FUNCTION public.reverse_share_receipt(p_receipt_id uuid, p_reason text) RETURNS jsonb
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
     -- Once the payer has left, whoever recorded their own payment may take it back.
     OR (v_actor IS DISTINCT FROM v_expense.paid_by_user_id AND (v_actor IS DISTINCT FROM v_share.user_id
       OR v_actor IS DISTINCT FROM v_receipt.recorded_by OR EXISTS (SELECT 1 FROM public.commune_members m
         WHERE m.commune_id = v_expense.commune_id AND m.user_id = v_expense.paid_by_user_id AND m.active))) THEN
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

CREATE OR REPLACE FUNCTION public.request_to_join(p_token text, p_request_id uuid) RETURNS jsonb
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
  -- An access token outlives a deleted account by some minutes. The lock is the
  -- one deleting takes, before any commune's, so the two never overlap.
  PERFORM pg_advisory_xact_lock(hashtextextended('commune-create:' || v_actor, 0));
  IF NOT EXISTS (SELECT 1 FROM commune_private.accounts(ARRAY[v_actor])) THEN
    RAISE EXCEPTION 'Sign in to ask to join' USING ERRCODE = '42501';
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

NOTIFY pgrst, 'reload schema';
COMMIT;
