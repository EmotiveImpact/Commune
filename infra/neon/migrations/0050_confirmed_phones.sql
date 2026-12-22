-- Confirmed phone numbers. Every new account confirms one number at sign-up,
-- by sending Commune a WhatsApp message or typing a texted code (Edem, 22 Dec
-- 2026), so each account has one real person behind it, and housemates who
-- already have someone's number can find them.
--
-- A number is kept in E.164 form (+447700900123) and belongs to one account
-- at most: the unique index is what enforces one account, and one free week,
-- per number. Clients have no grants on the table. The functions that read
-- it are not granted to clients either: the server functions for sign-up,
-- sign-in and invitations call them, so nobody can ask the database whether
-- a number has an account.
--
-- How a number gets here (the WhatsApp webhook, the texted code) needs
-- Commune's WhatsApp business number and a text service first, so this
-- migration only holds the record and its rules.
--
-- Numbered 0050 because 0045 to 0049 are taken by work on other branches.
-- Local only, like 0015 onwards.
BEGIN;

CREATE TABLE commune_private.confirmed_phones (
  user_id text PRIMARY KEY,
  phone text NOT NULL,
  confirmed_by text NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT confirmed_phones_phone_check CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
  CONSTRAINT confirmed_phones_by_check CHECK (confirmed_by IN ('whatsapp', 'text'))
);
CREATE UNIQUE INDEX confirmed_phones_phone_key ON commune_private.confirmed_phones (phone);
REVOKE ALL ON commune_private.confirmed_phones FROM PUBLIC;

-- A number as people write it, in E.164, or null when it cannot be one.
-- "07700 900123" and "+44 (0)7700-900123" are both +447700900123; a number
-- starting 00 is international. A number with no country is taken as UK, the
-- only country Commune serves for now.
CREATE FUNCTION commune_private.e164_phone(p_phone text)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = public, pg_temp AS $$
DECLARE
  v text := regexp_replace(coalesce(p_phone, ''), '[\s().-]', '', 'g');
BEGIN
  v := replace(v, '+44(0)', '+44');
  v := regexp_replace(v, '^\+440', '+44');
  IF v LIKE '00%' THEN v := '+' || substr(v, 3);
  ELSIF v ~ '^0[1-9][0-9]{8,9}$' THEN v := '+44' || substr(v, 2);
  END IF;
  RETURN CASE WHEN v ~ '^\+[1-9][0-9]{7,14}$' THEN v END;
END;
$$;
REVOKE ALL ON FUNCTION commune_private.e164_phone(text) FROM PUBLIC;

-- The account a number belongs to, or null.
CREATE FUNCTION commune_private.account_for_phone(p_phone text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.user_id FROM commune_private.confirmed_phones p WHERE p.phone = commune_private.e164_phone(p_phone);
$$;
REVOKE ALL ON FUNCTION commune_private.account_for_phone(text) FROM PUBLIC;

-- Records a number an account has just proved. Proving the same number again
-- only refreshes the time; proving a new one replaces the old. A number that
-- belongs to another account is refused with phone_taken: that person signs
-- in to that account instead.
CREATE FUNCTION commune_private.confirm_phone(p_user_id text, p_phone text, p_by text)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_phone text := commune_private.e164_phone(p_phone);
  v_owner text;
BEGIN
  IF p_user_id IS NULL OR p_user_id = '' THEN
    RAISE EXCEPTION 'confirm_phone needs an account' USING ERRCODE = '22023';
  END IF;
  IF v_phone IS NULL THEN
    RAISE EXCEPTION 'invalid_phone' USING ERRCODE = '22023';
  END IF;
  IF p_by NOT IN ('whatsapp', 'text') THEN
    RAISE EXCEPTION 'invalid_confirmation' USING ERRCODE = '22023';
  END IF;
  -- Two sign-ups proving one number at once: the second waits, then sees the first.
  PERFORM pg_advisory_xact_lock(hashtext('confirmed_phone:' || v_phone));
  SELECT user_id INTO v_owner FROM commune_private.confirmed_phones WHERE phone = v_phone;
  IF v_owner IS NOT NULL AND v_owner <> p_user_id THEN
    RAISE EXCEPTION 'phone_taken' USING ERRCODE = '23505';
  END IF;
  INSERT INTO commune_private.confirmed_phones (user_id, phone, confirmed_by)
    VALUES (p_user_id, v_phone, p_by)
    ON CONFLICT (user_id) DO UPDATE SET phone = EXCLUDED.phone, confirmed_by = EXCLUDED.confirmed_by, confirmed_at = now();
  RETURN v_phone;
END;
$$;
REVOKE ALL ON FUNCTION commune_private.confirm_phone(text, text, text) FROM PUBLIC;

COMMIT;
