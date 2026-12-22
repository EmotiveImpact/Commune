-- Join codes people can type. A join code (0044) is a QR code carrying a
-- 32-character link, which nobody can read out or type. Each code now also
-- has a short code, such as PARK-7Q4M2: up to four letters from the commune's
-- name, then five characters chosen at random from letters and digits that
-- cannot be mistaken for one another (no 0, 1, I, L or O).
--
-- Someone who has just signed up types it to find their commune. The short
-- code only finds the join code: everything after that (the preview, asking
-- to join, an admin approving) is 0044, unchanged, so a short code lets
-- nobody in by itself.
--
-- Guessing is limited: an account may type ten codes that find nothing in an
-- hour, and then must wait. A code that finds something does not count.
--
-- Numbered 0048 because 0045, 0046 and 0047 are taken by work on other
-- branches (WhatsApp links, invitations from contacts, who lives there).
-- Depends on 0044. Local only, like 0015 onwards.
BEGIN;

ALTER TABLE public.commune_join_codes ADD COLUMN short_code text;

-- The letters and digits a short code's random part is made from.
CREATE FUNCTION commune_private.new_join_short_code(p_commune_name text)
RETURNS text LANGUAGE plpgsql VOLATILE SET search_path = public, pg_temp AS $$
DECLARE
  v_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_word text;
  v_code text;
  v_bytes bytea;
BEGIN
  -- The first word of three letters or more, as the app's own preview has it.
  SELECT upper(left(w, 4)) INTO v_word
    FROM regexp_split_to_table(regexp_replace(coalesce(p_commune_name, ''), '[^A-Za-z ]', '', 'g'), ' +') WITH ORDINALITY AS t(w, n)
    WHERE length(w) >= 3 ORDER BY n LIMIT 1;
  v_word := coalesce(v_word, 'HOME');
  LOOP
    v_bytes := gen_random_bytes(5);
    v_code := v_word;
    FOR i IN 0..4 LOOP
      -- 248 is the largest multiple of 31 a byte can hold; above it, draw again so no character is favoured.
      WHILE get_byte(v_bytes, i) >= 248 LOOP
        v_bytes := set_byte(v_bytes, i, get_byte(gen_random_bytes(1), 0));
      END LOOP;
      v_code := v_code || substr(v_alphabet, get_byte(v_bytes, i) % 31 + 1, 1);
    END LOOP;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.commune_join_codes WHERE short_code = v_code);
  END LOOP;
  RETURN v_code;
END;
$$;
REVOKE ALL ON FUNCTION commune_private.new_join_short_code(text) FROM PUBLIC;

UPDATE public.commune_join_codes j
  SET short_code = commune_private.new_join_short_code((SELECT c.name FROM public.communes c WHERE c.id = j.commune_id));

ALTER TABLE public.commune_join_codes
  ALTER COLUMN short_code SET NOT NULL,
  ADD CONSTRAINT commune_join_codes_short_code_key UNIQUE (short_code),
  ADD CONSTRAINT commune_join_codes_short_code_check CHECK (short_code ~ '^[A-Z]{3,4}[A-HJKMNP-Z2-9]{5}$');

-- Typed codes that found nothing, kept for an hour's count.
CREATE TABLE public.commune_join_code_tries (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id text NOT NULL,
  tried_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX commune_join_code_tries_user_idx ON public.commune_join_code_tries (user_id, tried_at DESC);
ALTER TABLE public.commune_join_code_tries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.commune_join_code_tries FROM PUBLIC, authenticated;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anonymous') THEN
    REVOKE ALL ON public.commune_join_code_tries FROM anonymous;
  END IF;
END $$;

-- "park-7q4m2", "PARK 7Q4M2" and "PARK7Q4M2" are the same code. A typed 0 or
-- 1 can only have been meant as O or I, which the random part never uses.
CREATE FUNCTION commune_private.typed_join_code(p_code text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT translate(upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')), '01', 'OI');
$$;
REVOKE ALL ON FUNCTION commune_private.typed_join_code(text) FROM PUBLIC;

-- The join code a typed short code stands for, or null when it finds nothing
-- that still works. The answer is the 0044 token, which previews and asks to
-- join as a scanned QR code does.
CREATE FUNCTION public.find_join_code(p_code text)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_typed text := commune_private.typed_join_code(p_code);
  v_token text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Sign in required' USING ERRCODE = '28000';
  END IF;
  IF (SELECT count(*) FROM public.commune_join_code_tries WHERE user_id = v_actor
      AND tried_at > now() - interval '1 hour') >= 10 THEN
    RAISE EXCEPTION 'Too many codes tried. Wait an hour, or ask for the link or QR code instead.' USING ERRCODE = 'P0001';
  END IF;
  IF v_typed ~ '^[A-Z]{3,4}[A-HJKMNP-Z2-9]{5}$' THEN
    SELECT j.token INTO v_token FROM public.commune_join_codes j
      WHERE j.short_code = v_typed AND (commune_private.live_join_code(j.token)).id IS NOT NULL;
  END IF;
  IF v_token IS NULL THEN
    DELETE FROM public.commune_join_code_tries WHERE user_id = v_actor AND tried_at < now() - interval '1 day';
    INSERT INTO public.commune_join_code_tries (user_id) VALUES (v_actor);
  END IF;
  RETURN v_token;
END;
$$;
REVOKE ALL ON FUNCTION public.find_join_code(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.find_join_code(text) TO authenticated;

-- As 0044, and a new code gets its short code, returned as "code" with the
-- dash people read it out with.
CREATE OR REPLACE FUNCTION public.create_join_code(p_commune_id uuid, p_kind text, p_request_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_kind text := lower(btrim(coalesce(p_kind, '')));
  v_code public.commune_join_codes%ROWTYPE;
  v_mode text;
  v_name text;
BEGIN
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'A request id is required' USING ERRCODE = '22023';
  END IF;
  IF v_kind NOT IN ('sticker', 'now') THEN
    RAISE EXCEPTION 'Choose a sticker or a code to show now' USING ERRCODE = '22023';
  END IF;
  SELECT join_mode, name INTO v_mode, v_name FROM public.communes WHERE id = p_commune_id FOR UPDATE;
  IF NOT public.is_commune_admin(p_commune_id) THEN
    RAISE EXCEPTION 'Only an admin can make a join code' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_code FROM public.commune_join_codes WHERE created_by = v_actor AND request_id = p_request_id;
  IF FOUND THEN
    IF v_code.commune_id <> p_commune_id OR v_code.kind <> v_kind THEN
      RAISE EXCEPTION 'This request was already used for a different code' USING ERRCODE = '22023';
    END IF;
  ELSE
    IF v_mode = 'off' THEN
      RAISE EXCEPTION 'Joining by code is turned off for this commune' USING ERRCODE = 'P0001';
    END IF;
    IF (SELECT count(*) FROM public.commune_join_codes WHERE commune_id = p_commune_id
        AND created_at > now() - interval '1 hour') >= 30 THEN
      RAISE EXCEPTION 'Too many codes made in the last hour. Try again later.' USING ERRCODE = 'P0001';
    END IF;
    IF v_kind = 'sticker' THEN
      UPDATE public.commune_join_codes SET revoked_at = now(), revoked_by = v_actor
        WHERE commune_id = p_commune_id AND kind = 'sticker' AND revoked_at IS NULL;
    END IF;
    INSERT INTO public.commune_join_codes (commune_id, kind, token, short_code, created_by, expires_at, request_id)
      VALUES (p_commune_id, v_kind, encode(gen_random_bytes(16), 'hex'), commune_private.new_join_short_code(v_name), v_actor,
        CASE WHEN v_kind = 'now' THEN now() + interval '1 hour' END, p_request_id)
      RETURNING * INTO v_code;
  END IF;
  RETURN jsonb_build_object('id', v_code.id, 'kind', v_code.kind, 'token', v_code.token,
    'code', left(v_code.short_code, -5) || '-' || right(v_code.short_code, 5),
    'createdAt', v_code.created_at, 'expiresAt', v_code.expires_at, 'revokedAt', v_code.revoked_at);
END;
$$;

-- As 0044, and each working code carries its short code.
CREATE OR REPLACE FUNCTION public.commune_join_state(p_commune_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_mode text;
BEGIN
  IF NOT public.is_commune_member(p_commune_id) THEN
    RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501';
  END IF;
  SELECT join_mode INTO v_mode FROM public.communes WHERE id = p_commune_id;
  IF NOT public.is_commune_admin(p_commune_id) THEN
    RETURN jsonb_build_object('joinMode', v_mode, 'codes', '[]'::jsonb, 'requests', '[]'::jsonb);
  END IF;
  RETURN jsonb_build_object('joinMode', v_mode,
    'codes', coalesce((SELECT jsonb_agg(jsonb_build_object('id', j.id, 'kind', j.kind, 'token', j.token,
        'code', left(j.short_code, -5) || '-' || right(j.short_code, 5),
        'createdAt', j.created_at, 'expiresAt', j.expires_at) ORDER BY j.created_at DESC)
      FROM public.commune_join_codes j WHERE j.commune_id = p_commune_id AND j.revoked_at IS NULL
        AND (j.expires_at IS NULL OR j.expires_at > now())), '[]'::jsonb),
    'requests', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'userId', r.user_id,
        'name', coalesce(nullif(btrim(a.name), ''), 'Someone'), 'email', a.email, 'createdAt', r.created_at,
        'codeKind', j.kind) ORDER BY r.created_at)
      FROM public.commune_join_requests r JOIN public.commune_join_codes j ON j.id = r.code_id
      LEFT JOIN commune_private.accounts(ARRAY(SELECT x.user_id FROM public.commune_join_requests x
        WHERE x.commune_id = p_commune_id AND x.status = 'pending')) a ON a.id = r.user_id
      WHERE r.commune_id = p_commune_id AND r.status = 'pending'), '[]'::jsonb));
END;
$$;

COMMIT;
