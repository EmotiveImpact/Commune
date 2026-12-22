-- Invitations that reach someone already on Commune (0051). The sender must
-- learn nothing about whether a number has an account. Runs on the stub
-- database (local_auth_stub.sql and every migration).
BEGIN;
DO $$
DECLARE
  v_commune uuid;
  v_token text;
  v_id uuid;
  v_count integer;
  v_a jsonb;
  v_b jsonb;
BEGIN
  INSERT INTO neon_auth."user" (id, name, email, "emailVerified")
    VALUES ('ia-admin', 'Jean Phil', 'jp@example.test', true),
           ('ia-maya', 'Maya', 'maya@example.test', true),
           ('ia-theo', 'Theo', 'theo@example.test', true);
  PERFORM commune_private.confirm_phone('ia-maya', '+447700900412', 'whatsapp');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'ia-admin', 'role', 'authenticated')::text, true);
  v_commune := public.create_commune('Elm Road', 'household', 'GBP');

  -- A known number and an unknown one look the same to the sender.
  v_token := public.create_personal_invite(v_commune, 'Maya', 'whatsapp', '07700 900412');
  PERFORM public.create_personal_invite(v_commune, 'Nobody', 'whatsapp', '07700 900999');
  SELECT to_jsonb(l) - 'id' - 'invitee_name' INTO v_a FROM public.list_commune_invites(v_commune) l WHERE l.invitee_name = 'Maya';
  SELECT to_jsonb(l) - 'id' - 'invitee_name' INTO v_b FROM public.list_commune_invites(v_commune) l WHERE l.invitee_name = 'Nobody';
  IF v_a IS DISTINCT FROM v_b THEN RAISE EXCEPTION 'The list gives a match away: % / %', v_a, v_b; END IF;
  IF has_table_privilege('authenticated', 'commune_private.invite_addressees', 'SELECT') THEN
    RAISE EXCEPTION 'Clients can read who an invitation reached';
  END IF;

  -- Someone else sees nothing and cannot use it.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'ia-theo', 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.my_invites();
  IF v_count <> 0 THEN RAISE EXCEPTION 'Invitation shown to the wrong account'; END IF;
  SELECT a.invite_id INTO v_id FROM commune_private.invite_addressees a WHERE a.user_id = 'ia-maya';
  BEGIN
    PERFORM public.accept_my_invite(v_id);
    RAISE EXCEPTION 'Wrong account accepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;

  -- Saying no hides it, and a resend from the same admin, without telling them.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'ia-maya', 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.my_invites() WHERE commune_name = 'Elm Road' AND invited_by_name = 'Jean Phil';
  IF v_count <> 1 THEN RAISE EXCEPTION 'Invitation not shown to its person'; END IF;
  PERFORM public.decline_my_invite(v_id);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'ia-admin', 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.list_commune_invites(v_commune) WHERE invitee_name = 'Maya' AND revoked_at IS NULL AND accepted_at IS NULL;
  IF v_count <> 1 THEN RAISE EXCEPTION 'Declining changed what the sender sees'; END IF;
  PERFORM public.create_personal_invite(v_commune, 'Maya', 'whatsapp', '+447700900412');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'ia-maya', 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.my_invites();
  IF v_count <> 0 THEN RAISE EXCEPTION 'A declined invitation came straight back'; END IF;

  -- After 30 days a new one shows, and joining from the app works once.
  UPDATE commune_private.invite_addressees SET declined_at = now() - interval '31 days' WHERE declined_at IS NOT NULL;
  SELECT m.id INTO v_id FROM public.my_invites() m;
  IF public.accept_my_invite(v_id) <> v_commune THEN RAISE EXCEPTION 'Joined the wrong commune'; END IF;
  SELECT count(*) INTO v_count FROM public.commune_members WHERE commune_id = v_commune AND user_id = 'ia-maya' AND active AND role = 'member';
  IF v_count <> 1 THEN RAISE EXCEPTION 'Did not join'; END IF;
  SELECT count(*) INTO v_count FROM public.my_invites();
  IF v_count <> 0 THEN RAISE EXCEPTION 'Still invited after joining'; END IF;
END $$;
ROLLBACK;
