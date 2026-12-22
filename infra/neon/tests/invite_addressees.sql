-- Invitations that reach someone already on Commune (0051). The sender must
-- learn nothing about whether a number has an account. Runs on the stub
-- database (local_auth_stub.sql and every migration).
BEGIN;
DO $$
DECLARE
  v_commune uuid;
  v_token text;
  v_id uuid;
  v_new uuid;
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

  -- The no is kept for them, as one row, and can be undone. Nobody else can.
  SELECT count(*), max(d.id::text)::uuid INTO v_count, v_new FROM public.my_declined_invites() d WHERE d.commune_name = 'Elm Road' AND d.invited_by_name = 'Jean Phil' AND d.keep_until = d.declined_at + interval '30 days';
  IF v_count <> 1 THEN RAISE EXCEPTION 'The declined invitation was not kept'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'ia-theo', 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.my_declined_invites();
  IF v_count <> 0 THEN RAISE EXCEPTION 'Someone else sees the no'; END IF;
  PERFORM public.restore_my_invite(v_id);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'ia-maya', 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.my_invites();
  IF v_count <> 0 THEN RAISE EXCEPTION 'Someone else took the no back'; END IF;
  PERFORM public.restore_my_invite(v_id);
  SELECT count(*) INTO v_count FROM public.my_invites();
  IF v_count <> 1 OR EXISTS (SELECT 1 FROM public.my_declined_invites()) THEN RAISE EXCEPTION 'Undo did not bring it back'; END IF;
  PERFORM public.decline_my_invite(v_id);

  -- They can still join after the link's seven days, until the 30 days are up
  -- or the admin withdraws it. Tried in a block that is rolled back.
  UPDATE public.commune_invites SET created_at = now() - interval '20 days', expires_at = now() - interval '13 days' WHERE commune_id = v_commune;
  SELECT d.id INTO v_new FROM public.my_declined_invites() d;
  IF v_new IS DISTINCT FROM v_id THEN RAISE EXCEPTION 'The kept invitation went with its link'; END IF;
  BEGIN
    PERFORM public.accept_my_invite(v_id);
    IF NOT EXISTS (SELECT 1 FROM public.commune_members WHERE commune_id = v_commune AND user_id = 'ia-maya' AND active) THEN RAISE EXCEPTION 'Did not join after a no'; END IF;
    IF EXISTS (SELECT 1 FROM commune_private.invite_addressees WHERE user_id = 'ia-maya' AND declined_at IS NOT NULL) THEN RAISE EXCEPTION 'The no outlived joining'; END IF;
    RAISE EXCEPTION 'undo' USING ERRCODE = 'ZZ001';
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN NULL;
  END;
  BEGIN
    UPDATE public.commune_invites SET revoked_at = now() WHERE id = v_id;
    IF EXISTS (SELECT 1 FROM public.my_declined_invites()) THEN RAISE EXCEPTION 'A withdrawn invitation was kept'; END IF;
    BEGIN
      PERFORM public.accept_my_invite(v_id);
      RAISE EXCEPTION 'Joined from a withdrawn invitation';
    EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
    END;
    RAISE EXCEPTION 'undo' USING ERRCODE = 'ZZ001';
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN NULL;
  END;
  BEGIN
    UPDATE commune_private.invite_addressees SET declined_at = now() - interval '31 days' WHERE declined_at IS NOT NULL;
    IF EXISTS (SELECT 1 FROM public.my_declined_invites()) THEN RAISE EXCEPTION 'Kept for more than 30 days'; END IF;
    BEGIN
      PERFORM public.accept_my_invite(v_id);
      RAISE EXCEPTION 'Joined after the 30 days';
    EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
    END;
    RAISE EXCEPTION 'undo' USING ERRCODE = 'ZZ001';
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN NULL;
  END;
  UPDATE public.commune_invites SET created_at = now(), expires_at = now() + interval '7 days' WHERE commune_id = v_commune;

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
