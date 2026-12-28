-- Paying for the homes (0059): what a home costs, which homes a bill is for,
-- what a failed payment does, and who can see any of it. Runs on the stub
-- database (local_auth_stub.sql and every migration).
BEGIN;

CREATE FUNCTION pg_temp.act(p_user text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true) $$;
CREATE FUNCTION pg_temp.refused(p_sql text, p_state text, p_what text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_message text;
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE <> p_state THEN RAISE EXCEPTION '%: expected %, got % (%)', p_what, p_state, SQLSTATE, SQLERRM; END IF;
    RETURN SQLERRM;
  END;
  RAISE EXCEPTION '% was allowed', p_what;
END;
$$;
CREATE FUNCTION pg_temp.is(p_ok boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'Failed: %', p_what; END IF; END; $$;
CREATE FUNCTION pg_temp.month(p_add integer DEFAULT 0) RETURNS date LANGUAGE sql AS $$
  SELECT (date_trunc('month', commune_private.uk_today()::timestamp) + make_interval(months => p_add))::date $$;
-- A home, with residents who said yes at a given time.
CREATE FUNCTION pg_temp.home(p_operator uuid, p_reference text, p_yes timestamptz) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_home uuid; v_commune uuid;
BEGIN
  INSERT INTO commune_private.operator_homes (operator_id, reference, building) VALUES (p_operator, p_reference, 'Block') RETURNING id INTO v_home;
  PERFORM pg_temp.act('maya');
  v_commune := public.create_commune('At ' || p_reference, 'household', 'GBP');
  INSERT INTO commune_private.home_tenancies (home_id, status, email, invited_by, answered_at, answered_by, commune_id) VALUES (v_home, 'yes', 'maya@example.test', 'alex', p_yes, 'maya', v_commune);
  RETURN v_home;
END;
$$;
CREATE FUNCTION pg_temp.bill(p_operator uuid) RETURNS commune_private.operator_bills LANGUAGE sql AS $$
  SELECT * FROM commune_private.operator_bills WHERE operator_id = p_operator ORDER BY month DESC LIMIT 1 $$;
CREATE FUNCTION pg_temp.mails(p_kind text) RETURNS integer LANGUAGE sql AS $$ SELECT count(*)::integer FROM commune_private.operator_emails WHERE kind = p_kind $$;

INSERT INTO neon_auth."user" (id, name, email, "emailVerified") VALUES
  ('alex', 'Alex Reed', 'alex@maple.test', true), ('sam', 'Sam Okoro', 'sam@maple.test', true), ('ben', 'Ben Shaw', 'ben@maple.test', true),
  ('rival', 'Rival Agent', 'rival@other.test', true), ('maya', 'Maya Reyes', 'maya@example.test', true);

DO $$
DECLARE
  v_maple uuid; v_rival uuid; v_bill commune_private.operator_bills; v_claim jsonb; v_a jsonb; v_id uuid; v_commune uuid;
  v_bands jsonb := '[{"upTo":2,"eachMinor":500},{"upTo":4,"eachMinor":400},{"upTo":null,"eachMinor":300}]';
  v_midnight timestamptz := pg_temp.month()::timestamp AT TIME ZONE 'Europe/London';
BEGIN
  INSERT INTO commune_private.operators (name, kind, status, created_by) VALUES ('Maple Housing', 'agent', 'approved', 'alex') RETURNING id INTO v_maple;
  INSERT INTO commune_private.operators (name, kind, status, created_by) VALUES ('Rival', 'company', 'approved', 'rival') RETURNING id INTO v_rival;
  INSERT INTO commune_private.operator_staff (operator_id, user_id, role) VALUES (v_maple, 'alex', 'owner'), (v_maple, 'sam', 'billing'), (v_maple, 'ben', 'repairs'), (v_rival, 'rival', 'owner');

  -- Switched off: no price, so nothing to see, make or pay.
  PERFORM pg_temp.home(v_maple, 'P-1', v_midnight - interval '40 days');
  PERFORM pg_temp.act('alex');
  v_a := public.operator_billing();
  PERFORM pg_temp.is(v_a -> 'next' = 'null' AND NOT (v_a ->> 'started')::boolean AND v_a -> 'card' = 'null' AND v_a -> 'bills' = '[]', 'no price, no bills');
  PERFORM pg_temp.is(commune_private.make_operator_bills() = 0 AND commune_private.operator_payer('alex') IS NULL, 'nothing is made or paid without a price');

  -- Setting one is for the database's owner, and gives everyone two weeks.
  PERFORM pg_temp.is(NOT has_function_privilege('authenticated', 'commune_private.set_operator_prices(jsonb, date)', 'EXECUTE'), 'nobody signed in can set a price');
  PERFORM pg_temp.is(NOT has_table_privilege('authenticated', 'commune_private.operator_bills', 'SELECT,INSERT,UPDATE,DELETE'), 'bills are out of reach');
  PERFORM pg_temp.is(NOT has_function_privilege('authenticated', 'commune_private.record_operator_payment(text, text, boolean, text)', 'EXECUTE'), 'nobody can say a bill is paid');
  PERFORM pg_temp.refused(format('SELECT commune_private.set_operator_prices(%L, %L)', v_bands, pg_temp.month()), '22023', 'a price with no notice');
  PERFORM pg_temp.refused(format('SELECT commune_private.set_operator_prices(%L, %L)', v_bands, pg_temp.month(2) + 1), '22023', 'a price starting on the 2nd');
  PERFORM pg_temp.refused(format('SELECT commune_private.set_operator_prices(''[{"upTo":10,"eachMinor":499}]'', %L)', pg_temp.month(2)), '22023', 'bands that stop');
  PERFORM pg_temp.refused(format('SELECT commune_private.set_operator_prices(''[{"upTo":10,"eachMinor":499},{"upTo":5,"eachMinor":399},{"upTo":null,"eachMinor":299}]'', %L)', pg_temp.month(2)), '22023', 'bands out of order');
  PERFORM pg_temp.refused(format('SELECT commune_private.set_operator_prices(''[{"upTo":null,"eachMinor":0}]'', %L)', pg_temp.month(2)), '22023', 'a price of nothing');
  PERFORM commune_private.set_operator_prices(v_bands, pg_temp.month(2));
  PERFORM pg_temp.is(pg_temp.mails('billing_opens') = 3, 'both owners and the billing role are told, and nobody else');
  SELECT id INTO v_id FROM commune_private.operator_emails WHERE kind = 'billing_opens' AND user_id = 'sam';
  v_a := commune_private.operator_email_details(v_id);
  PERFORM pg_temp.is(v_a ->> 'email' = 'sam@maple.test' AND (v_a ->> 'opensOn')::date = pg_temp.month(2) AND v_a -> 'bands' = v_bands, 'the email gives the price and the day');
  PERFORM pg_temp.act('alex');
  PERFORM pg_temp.is(NOT (public.operator_billing() ->> 'started')::boolean, 'announced, not started');
  v_a := public.operator_billing() -> 'next';
  PERFORM pg_temp.is((v_a ->> 'on')::date = pg_temp.month(2) AND (v_a ->> 'totalMinor')::integer = 500, 'the first bill is shown before it comes');
  PERFORM pg_temp.is(commune_private.make_operator_bills() = 0, 'no bill before the price starts');

  -- What a number of homes costs: each band's price is for the homes inside it.
  DELETE FROM commune_private.operator_prices;
  DELETE FROM commune_private.operator_emails;
  INSERT INTO commune_private.operator_prices (from_on, bands) VALUES (pg_temp.month(), v_bands);
  PERFORM pg_temp.is((SELECT array_agg((commune_private.operator_quote(n, pg_temp.month()) ->> 'totalMinor')::integer ORDER BY n) FROM unnest(ARRAY[0, 1, 2, 3, 4, 5, 7]) n) = ARRAY[0, 500, 1000, 1400, 1800, 2100, 2700], 'the bands add up');
  PERFORM pg_temp.is(commune_private.operator_quote(3, pg_temp.month(-1)) IS NULL, 'no price before the first');

  -- Which homes: those that had said yes before the 1st and were still going then.
  PERFORM pg_temp.home(v_maple, 'P-2', v_midnight - interval '1 second');
  PERFORM pg_temp.home(v_maple, 'P-3', v_midnight);
  v_id := pg_temp.home(v_maple, 'P-4', v_midnight - interval '50 days');
  UPDATE commune_private.home_tenancies SET ends_on = pg_temp.month() - 1 WHERE home_id = v_id;
  v_id := pg_temp.home(v_maple, 'P-5', v_midnight - interval '50 days');
  UPDATE commune_private.home_tenancies SET ends_on = pg_temp.month(1) - 1 WHERE home_id = v_id;
  v_id := pg_temp.home(v_maple, 'P-6', v_midnight - interval '3 days');
  UPDATE commune_private.home_tenancies SET starts_on = pg_temp.month() + 5 WHERE home_id = v_id;
  v_id := pg_temp.home(v_maple, 'P-7', v_midnight - interval '50 days');
  UPDATE commune_private.home_tenancies SET status = 'ended', ended_at = v_midnight - interval '1 day', ends_on = pg_temp.month() - 1 WHERE home_id = v_id;
  v_id := pg_temp.home(v_maple, 'P-8', v_midnight - interval '50 days');
  UPDATE commune_private.home_tenancies SET commune_id = NULL WHERE home_id = v_id;
  PERFORM pg_temp.is((SELECT array_agg(reference ORDER BY reference) FROM commune_private.operator_billable_homes(v_maple, pg_temp.month())) = ARRAY['P-1', 'P-2', 'P-5'],
    'said yes after the 1st, stopped, not moved in, ended or gone are all free');

  -- One bill a month, however often it is asked for. With no card it hasn't been paid.
  PERFORM pg_temp.is(commune_private.make_operator_bills() = 1 AND commune_private.make_operator_bills() = 0, 'one bill, once, and none for an operator with no homes');
  v_bill := pg_temp.bill(v_maple);
  PERFORM pg_temp.is(v_bill.total_minor = 1400 AND v_bill.homes = 3 AND v_bill.lines = '[{"homes":2,"eachMinor":500},{"homes":1,"eachMinor":400}]' AND v_bill.failed_at IS NOT NULL, 'the bill adds up');
  PERFORM pg_temp.is(pg_temp.mails('payment_failed') = 2 AND commune_private.claim_operator_bill() IS NULL, 'the owner and billing are asked for a card, and nothing goes to Stripe');
  PERFORM pg_temp.refused(format('UPDATE commune_private.operator_bills SET total_minor = 1 WHERE id = %L', v_bill.id), 'P0001', 'changing a bill');
  PERFORM pg_temp.refused(format('DELETE FROM commune_private.operator_bills WHERE id = %L', v_bill.id), 'P0001', 'removing a bill');
  PERFORM pg_temp.refused(format('DELETE FROM commune_private.operator_bill_homes WHERE bill_id = %L', v_bill.id), 'P0001', 'removing what a bill was for');

  -- Who sees it.
  PERFORM pg_temp.act('sam');
  v_a := public.operator_billing();
  PERFORM pg_temp.is((v_a #>> '{failed,owedMinor}')::integer = 1400 AND NOT (v_a #>> '{failed,paused}')::boolean AND v_a #>> '{bills,0,state}' = 'failed', 'billing sees what is owed');
  PERFORM pg_temp.act('ben');
  PERFORM pg_temp.is(public.operator_billing() IS NULL AND commune_private.operator_payer('ben') IS NULL, 'the repairs role sees and pays nothing');
  PERFORM pg_temp.act('rival');
  PERFORM pg_temp.is(public.operator_billing() -> 'bills' = '[]', 'another operator sees only its own');
  PERFORM pg_temp.act('maya');
  PERFORM pg_temp.is(public.operator_billing() IS NULL, 'a resident sees nothing');

  -- A card: the first customer is kept, an event counts once, and the bill goes out once at a time.
  PERFORM pg_temp.is(commune_private.operator_payer('sam') ->> 'operatorId' = v_maple::text AND commune_private.operator_payer('maya') IS NULL, 'who can add a card');
  PERFORM pg_temp.is(commune_private.save_operator_customer(v_maple, 'cus_1') = 'cus_1' AND commune_private.save_operator_customer(v_maple, 'cus_2') = 'cus_1', 'one customer each');
  PERFORM pg_temp.is(NOT commune_private.record_operator_card('evt_x', 'cus_unknown', 'Visa', '4242', 'sam'), 'an unknown customer');
  PERFORM pg_temp.is(commune_private.record_operator_card('evt_1', 'cus_1', 'Visa', '4242', 'sam') AND NOT commune_private.record_operator_card('evt_1', 'cus_1', 'Visa', '4242', 'sam'), 'a card, once');
  v_claim := commune_private.claim_operator_bill(v_maple);
  PERFORM pg_temp.is(v_claim ->> 'customerId' = 'cus_1' AND (v_claim ->> 'totalMinor')::integer = 1400 AND commune_private.claim_operator_bill() IS NULL, 'a bill is held by one run');
  PERFORM commune_private.operator_bill_progress(v_bill.id, 'in_1', NULL, false, NULL);
  PERFORM commune_private.operator_bill_progress(v_bill.id, 'in_1', 'https://pay.example.test/1', true, NULL);
  UPDATE commune_private.operator_bills SET next_attempt_at = now() WHERE id = v_bill.id;
  PERFORM pg_temp.is(commune_private.claim_operator_bill() IS NULL, 'a bill that has gone out is left to Stripe');
  PERFORM pg_temp.refused(format('UPDATE commune_private.operator_bills SET invoice_id = ''in_2'' WHERE id = %L', v_bill.id), 'P0001', 'a second invoice for one bill');

  -- A week later there is one more email. After two the homes pause, and no bill is added.
  SELECT commune_id INTO v_commune FROM commune_private.home_tenancies t JOIN commune_private.operator_homes h ON h.id = t.home_id WHERE h.reference = 'P-1';
  PERFORM pg_temp.is(commune_private.queue_payment_reminders() = 0, 'nothing more in the first week');
  UPDATE commune_private.operators SET payment_failed_at = now() - interval '8 days' WHERE id = v_maple;
  PERFORM pg_temp.is(commune_private.queue_payment_reminders() = 1 AND commune_private.queue_payment_reminders() = 0 AND pg_temp.mails('payment_last_week') = 2, 'one reminder, once');
  SELECT id INTO v_id FROM commune_private.operator_emails WHERE kind = 'payment_last_week' AND user_id = 'alex';
  v_a := commune_private.operator_email_details(v_id);
  PERFORM pg_temp.is((v_a ->> 'totalMinor')::integer = 1400 AND v_a ->> 'card' = 'Visa ending 4242', 'it says what is owed and on which card');
  PERFORM pg_temp.is(commune_private.uncovered_reason(v_commune) IS NULL, 'the homes still work in the second week');
  UPDATE commune_private.operators SET payment_failed_at = now() - interval '15 days' WHERE id = v_maple;
  PERFORM pg_temp.act('alex');
  PERFORM pg_temp.is((public.operator_billing() #>> '{failed,paused}')::boolean, 'the page says they have paused');

  -- Paid. The order Stripe's messages arrive in makes no difference.
  PERFORM pg_temp.is(NOT commune_private.record_operator_payment('evt_2', 'in_unknown', true, NULL), 'an invoice that is not ours');
  PERFORM pg_temp.is(commune_private.record_operator_payment('evt_3', 'in_1', true, 'https://pay.example.test/1') AND NOT commune_private.record_operator_payment('evt_3', 'in_1', true, NULL), 'paid, once');
  PERFORM pg_temp.is(NOT commune_private.record_operator_payment('evt_4', 'in_1', false, NULL), 'a late failure changes nothing');
  PERFORM pg_temp.is((pg_temp.bill(v_maple)).status = 'paid' AND (SELECT payment_failed_at IS NULL FROM commune_private.operators WHERE id = v_maple), 'the homes are open again');
  PERFORM pg_temp.refused(format('UPDATE commune_private.operator_bills SET status = ''open'', paid_at = NULL WHERE id = %L', v_bill.id), 'P0001', 'taking a payment back');
  PERFORM pg_temp.is(commune_private.operator_email_details(v_id) IS NULL, 'an email that is no longer true is not sent');

  -- A failure at Stripe, with an older one still owed: the clock runs from the first.
  INSERT INTO commune_private.operator_bills (operator_id, month, homes, lines, total_minor, invoice_id, sent_at) VALUES (v_maple, pg_temp.month(-2), 1, '[]', 500, 'in_a', now()), (v_maple, pg_temp.month(-1), 1, '[]', 500, 'in_b', now());
  PERFORM pg_temp.is(commune_private.record_operator_payment('evt_5', 'in_a', false, NULL) AND commune_private.record_operator_payment('evt_6', 'in_b', false, NULL), 'two failures');
  PERFORM commune_private.record_operator_payment('evt_7', 'in_a', true, NULL);
  PERFORM pg_temp.is((SELECT payment_failed_at IS NOT NULL FROM commune_private.operators WHERE id = v_maple), 'paying one of two leaves the other owed');
  PERFORM commune_private.record_operator_payment('evt_8', 'in_b', true, NULL);
  PERFORM pg_temp.is((SELECT payment_failed_at IS NULL FROM commune_private.operators WHERE id = v_maple), 'paying both clears it');

  -- Stopping and asking again each month is not a way to pay nothing.
  UPDATE commune_private.home_tenancies t SET ends_on = pg_temp.month(1) - 1 FROM commune_private.operator_homes h WHERE h.id = t.home_id AND h.reference = 'P-3';
  PERFORM pg_temp.is((SELECT array_agg(reference ORDER BY reference) FROM commune_private.operator_billable_homes(v_maple, pg_temp.month(1))) = ARRAY['P-1', 'P-2', 'P-3', 'P-6'],
    'a home stopped before its first bill is on the next one, and one already paid for is not');
  UPDATE commune_private.home_tenancies t SET status = 'ended', ended_at = now() FROM commune_private.operator_homes h WHERE h.id = t.home_id AND h.reference = 'P-3';
  PERFORM pg_temp.is((SELECT count(*) FROM commune_private.operator_billable_homes(v_maple, pg_temp.month(1)) WHERE reference = 'P-3') = 0, 'residents who end it cost nothing');

  -- An operator whose homes have paused gets no more bills.
  PERFORM pg_temp.home(v_rival, 'R-1', v_midnight - interval '9 days');
  UPDATE commune_private.operators SET payment_failed_at = now() - interval '20 days' WHERE id = v_rival;
  PERFORM pg_temp.is(commune_private.make_operator_bills() = 0, 'no bill for homes that are paused');
END;
$$;

ROLLBACK;
