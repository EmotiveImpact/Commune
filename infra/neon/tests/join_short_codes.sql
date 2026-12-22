-- Run only in an empty disposable local DB after local_auth_stub.sql and
-- every migration through 0048. Real Neon verification must use signed JWTs.
BEGIN;

DO $$
DECLARE
  v_home uuid;
BEGIN
  INSERT INTO neon_auth."user" (id, name, email, "emailVerified")
    VALUES ('sc-admin', 'Ada Admin', 'ada@short.test', true),
           ('sc-priya', 'Priya Shah', 'priya@short.test', true),
           ('sc-guess', 'Gus Guesser', 'gus@short.test', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'sc-admin', 'role', 'authenticated')::text, true);
  v_home := public.create_commune('14 Park Street', 'household', 'GBP');
  PERFORM set_config('test.home', v_home::text, true);
  PERFORM set_config('test.other', public.create_commune('7B', 'household', 'GBP')::text, true);
END;
$$;

SET ROLE authenticated;

-- A new code carries a short code made from the commune's name, the same one
-- on a replay and in the join state, and never a character easily misread.
SELECT set_config('request.jwt.claims', json_build_object('sub', 'sc-admin', 'role', 'authenticated')::text, true);
DO $$
DECLARE
  v_home uuid := current_setting('test.home')::uuid;
  v_request uuid := gen_random_uuid();
  v_sticker jsonb; v_again jsonb; v_now jsonb; v_other jsonb; v_state jsonb;
BEGIN
  v_sticker := public.create_join_code(v_home, 'sticker', v_request);
  v_again := public.create_join_code(v_home, 'sticker', v_request);
  IF v_sticker->>'code' !~ '^PARK-[A-HJKMNP-Z2-9]{5}$' THEN
    RAISE EXCEPTION 'Unexpected short code: %', v_sticker;
  END IF;
  IF v_again->>'code' <> v_sticker->>'code' THEN RAISE EXCEPTION 'A replay changed the short code'; END IF;
  v_now := public.create_join_code(v_home, 'now', gen_random_uuid());
  IF v_now->>'code' = v_sticker->>'code' THEN RAISE EXCEPTION 'Two codes share a short code'; END IF;
  -- A name with no word of three letters falls back to HOME.
  v_other := public.create_join_code(current_setting('test.other')::uuid, 'sticker', gen_random_uuid());
  IF v_other->>'code' !~ '^HOME-[A-HJKMNP-Z2-9]{5}$' THEN RAISE EXCEPTION 'Unexpected fallback code: %', v_other; END IF;
  v_state := public.commune_join_state(v_home);
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_state->'codes') c WHERE c->>'code' = v_sticker->>'code' AND c->>'token' = v_sticker->>'token') THEN
    RAISE EXCEPTION 'The join state does not carry the short code: %', v_state;
  END IF;
  PERFORM set_config('test.code', v_sticker->>'code', true);
  PERFORM set_config('test.token', v_sticker->>'token', true);
  PERFORM set_config('test.now_code', v_now->>'code', true);
  PERFORM set_config('test.sticker_id', v_sticker->>'id', true);
END;
$$;

-- Someone new types it, in any of the ways people type: the answer is the
-- join code's own token, which previews as a scanned code does. Finding it
-- joins nothing.
SELECT set_config('request.jwt.claims', json_build_object('sub', 'sc-priya', 'role', 'authenticated')::text, true);
DO $$
DECLARE
  v_code text := current_setting('test.code');
  v_row record;
BEGIN
  IF public.find_join_code(v_code) <> current_setting('test.token')
    OR public.find_join_code(lower(replace(v_code, '-', ' '))) <> current_setting('test.token')
    OR public.find_join_code('  ' || replace(v_code, '-', '') || ' ') <> current_setting('test.token') THEN
    RAISE EXCEPTION 'A typed short code did not find its join code';
  END IF;
  SELECT * INTO v_row FROM public.preview_join_code(public.find_join_code(v_code));
  IF v_row.commune_name <> '14 Park Street' OR v_row.already_member OR v_row.waiting THEN
    RAISE EXCEPTION 'Unexpected preview: %', row_to_json(v_row);
  END IF;
  IF public.is_commune_member(current_setting('test.home')::uuid) THEN
    RAISE EXCEPTION 'Finding a code made Priya a member';
  END IF;
END;
$$;
DO $$
BEGIN
  IF jsonb_array_length(public.my_join_requests()) <> 0 THEN RAISE EXCEPTION 'Finding a code asked to join'; END IF;
  -- Clients cannot read the codes or the tries.
  BEGIN PERFORM 1 FROM public.commune_join_codes; RAISE EXCEPTION 'A client read the join codes';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM 1 FROM public.commune_join_code_tries; RAISE EXCEPTION 'A client read the tries';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$$;

-- A code turned off finds nothing.
SELECT set_config('request.jwt.claims', json_build_object('sub', 'sc-admin', 'role', 'authenticated')::text, true);
SELECT public.revoke_join_code(current_setting('test.sticker_id')::uuid);
SELECT set_config('request.jwt.claims', json_build_object('sub', 'sc-priya', 'role', 'authenticated')::text, true);
DO $$
BEGIN
  IF public.find_join_code(current_setting('test.code')) IS NOT NULL THEN
    RAISE EXCEPTION 'A code that was turned off still finds its commune';
  END IF;
END;
$$;

-- Ten wrong codes in an hour, then a wait, even for a right one. Finding a
-- code does not count towards the ten.
SELECT set_config('request.jwt.claims', json_build_object('sub', 'sc-guess', 'role', 'authenticated')::text, true);
DO $$
BEGIN
  FOR i IN 1..3 LOOP
    IF public.find_join_code(current_setting('test.now_code')) IS NULL THEN RAISE EXCEPTION 'The working code was not found'; END IF;
  END LOOP;
  FOR i IN 1..10 LOOP
    IF public.find_join_code('PARK-ZZZZ' || (i % 8 + 2)::text) IS NOT NULL THEN RAISE EXCEPTION 'A made-up code found something'; END IF;
  END LOOP;
  BEGIN PERFORM public.find_join_code(current_setting('test.now_code'));
    RAISE EXCEPTION 'An eleventh try was allowed';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN NULL; END;
END;
$$;
-- Someone else is not held up by that.
SELECT set_config('request.jwt.claims', json_build_object('sub', 'sc-priya', 'role', 'authenticated')::text, true);
DO $$
BEGIN
  IF public.find_join_code(current_setting('test.now_code')) IS NULL THEN RAISE EXCEPTION 'Another account was held up'; END IF;
END;
$$;

-- Signed out, nothing is found.
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true);
DO $$
BEGIN
  BEGIN PERFORM public.find_join_code(current_setting('test.now_code'));
    RAISE EXCEPTION 'A signed-out caller found a code';
  EXCEPTION WHEN SQLSTATE '28000' THEN NULL; END;
END;
$$;

ROLLBACK;
