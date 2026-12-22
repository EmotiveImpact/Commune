-- Run only in an empty disposable local DB after local_auth_stub.sql and
-- every migration through 0050. Real Neon verification must use signed JWTs.
BEGIN;

-- Numbers as people write them all become one E.164 number; nonsense is null.
DO $$
BEGIN
  ASSERT commune_private.e164_phone('07700 900123') = '+447700900123', 'UK mobile with a space';
  ASSERT commune_private.e164_phone('+44 (0)7700-900123') = '+447700900123', 'UK with (0) and a dash';
  ASSERT commune_private.e164_phone('+4407700900123') = '+447700900123', 'UK with a stray 0';
  ASSERT commune_private.e164_phone('0044 7700 900123') = '+447700900123', 'international 00';
  ASSERT commune_private.e164_phone('+1 (415) 555-0100') = '+14155550100', 'US';
  ASSERT commune_private.e164_phone('12345') IS NULL, 'too short';
  ASSERT commune_private.e164_phone('call me') IS NULL, 'not a number';
  ASSERT commune_private.e164_phone(NULL) IS NULL, 'nothing';
END;
$$;

-- A proved number belongs to its account, found however it is written.
DO $$
BEGIN
  ASSERT commune_private.confirm_phone('cp-maya', '07700 900123', 'whatsapp') = '+447700900123';
  ASSERT commune_private.account_for_phone('+44 7700 900123') = 'cp-maya';
  ASSERT commune_private.account_for_phone('07700900999') IS NULL, 'an unknown number has no account';
  -- Proving it again only refreshes it.
  ASSERT commune_private.confirm_phone('cp-maya', '+447700900123', 'text') = '+447700900123';
  ASSERT (SELECT confirmed_by FROM commune_private.confirmed_phones WHERE user_id = 'cp-maya') = 'text';
  ASSERT (SELECT count(*) FROM commune_private.confirmed_phones) = 1;
END;
$$;

-- One number, one account: another account proving it is refused.
DO $$
BEGIN
  BEGIN
    PERFORM commune_private.confirm_phone('cp-theo', '07700 900123', 'whatsapp');
    RAISE EXCEPTION 'a second account took a number';
  EXCEPTION WHEN unique_violation THEN
    ASSERT SQLERRM = 'phone_taken', SQLERRM;
  END;
  BEGIN
    PERFORM commune_private.confirm_phone('cp-theo', 'nope', 'whatsapp');
    RAISE EXCEPTION 'a bad number was kept';
  EXCEPTION WHEN invalid_parameter_value THEN
    ASSERT SQLERRM = 'invalid_phone', SQLERRM;
  END;
  -- A new number replaces the old, and frees it.
  PERFORM commune_private.confirm_phone('cp-maya', '07700 900456', 'whatsapp');
  ASSERT commune_private.account_for_phone('07700 900123') IS NULL;
  ASSERT commune_private.confirm_phone('cp-theo', '07700 900123', 'whatsapp') = '+447700900123';
END;
$$;

-- Clients can neither read the numbers nor ask whose a number is.
SET ROLE authenticated;
DO $$
BEGIN
  BEGIN
    PERFORM 1 FROM commune_private.confirmed_phones;
    RAISE EXCEPTION 'a client read the numbers';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM commune_private.account_for_phone('07700 900123');
    RAISE EXCEPTION 'a client looked up a number';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;
RESET ROLE;

ROLLBACK;
