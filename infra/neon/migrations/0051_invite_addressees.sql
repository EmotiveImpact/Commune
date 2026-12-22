-- An invitation for someone who is already on Commune. When an admin picks a
-- person from their contacts, the phone passes that one number with the
-- invitation. If an account has confirmed the number (0050), the invitation
-- also appears inside that person's app, where they can join or say no.
--
-- The sender learns nothing from this: the function returns the same link and
-- the list shows the same "waiting" either way, so nobody can find out whether
-- a number has an account. The number is not stored, and which account an
-- invitation reached is kept in commune_private, which no client can read.
-- The link itself behaves exactly as before.
--
-- A no can be taken back: for 30 days the person can undo it or join after all,
-- even once the link itself has run out, unless the invitation was withdrawn.
--
-- Local only, like 0015 onwards.
BEGIN;

CREATE TABLE commune_private.invite_addressees (
  invite_id uuid PRIMARY KEY REFERENCES public.commune_invites (id) ON DELETE CASCADE,
  user_id text NOT NULL,
  declined_at timestamptz
);
CREATE INDEX invite_addressees_user ON commune_private.invite_addressees (user_id);
REVOKE ALL ON commune_private.invite_addressees FROM PUBLIC;

-- create_personal_invite gains the number, so the old signature goes.
DROP FUNCTION public.create_personal_invite(uuid, text, text);
CREATE FUNCTION public.create_personal_invite(p_commune_id uuid, p_name text, p_sent_via text DEFAULT 'link', p_phone text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_token text;
  v_invite uuid;
  v_for text;
BEGIN
  -- The same commune -> invitation lock order as email invitations.
  PERFORM 1 FROM public.communes WHERE id = p_commune_id FOR UPDATE;
  IF NOT public.is_commune_admin(p_commune_id) THEN
    RAISE EXCEPTION 'Only an admin can invite members' USING ERRCODE = '42501';
  END IF;
  IF length(v_name) NOT BETWEEN 1 AND 80 OR v_name ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'Give their name, up to 80 characters' USING ERRCODE = '22023';
  END IF;
  IF p_sent_via IS NULL OR p_sent_via NOT IN ('whatsapp', 'text', 'link') THEN
    RAISE EXCEPTION 'Invalid invite details' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) FROM public.commune_invites i
      WHERE i.commune_id = p_commune_id AND i.invited_by = v_actor AND i.email IS NULL
        AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()) >= 20 THEN
    RAISE EXCEPTION 'You have 20 invitations waiting. Withdraw some before sending more.' USING ERRCODE = 'P0001';
  END IF;
  v_token := encode(gen_random_bytes(32), 'hex');
  INSERT INTO public.commune_invites (commune_id, email, invitee_name, sent_via, role, token_hash, invited_by)
    VALUES (p_commune_id, NULL, v_name, p_sent_via, 'member', digest(v_token, 'sha256'), v_actor)
    RETURNING id INTO v_invite;
  -- The number is looked up and thrown away. Nothing about a match goes back
  -- to the sender.
  v_for := commune_private.account_for_phone(p_phone);
  IF v_for IS NOT NULL THEN
    INSERT INTO commune_private.invite_addressees (invite_id, user_id) VALUES (v_invite, v_for);
  END IF;
  RETURN v_token;
END;
$$;

-- The invitations waiting for the person signed in: the newest one per commune,
-- from someone who is still an admin there. Saying no hides that sender's
-- invitations to that commune for 30 days, so it cannot be sent again and again.
CREATE FUNCTION public.my_invites()
RETURNS TABLE(id uuid, commune_id uuid, commune_name text, invited_by_name text, created_at timestamptz, expires_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE v_actor text := commune_private.data_api_user_id();
BEGIN
  IF v_actor IS NULL THEN RETURN; END IF;
  RETURN QUERY
  SELECT DISTINCT ON (i.commune_id) i.id, i.commune_id, c.name, u.name, i.created_at, i.expires_at
  FROM commune_private.invite_addressees a
  JOIN public.commune_invites i ON i.id = a.invite_id
  JOIN public.communes c ON c.id = i.commune_id
  LEFT JOIN LATERAL commune_private.accounts(ARRAY[i.invited_by]) u ON true
  WHERE a.user_id = v_actor AND a.declined_at IS NULL
    AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
    AND EXISTS (SELECT 1 FROM public.commune_members m WHERE m.commune_id = i.commune_id AND m.user_id = i.invited_by AND m.active AND m.role = 'admin')
    AND NOT EXISTS (SELECT 1 FROM public.commune_members m WHERE m.commune_id = i.commune_id AND m.user_id = v_actor AND m.active)
    AND NOT EXISTS (SELECT 1 FROM commune_private.invite_addressees d
      JOIN public.commune_invites x ON x.id = d.invite_id
      WHERE d.user_id = v_actor AND d.declined_at > now() - interval '30 days'
        AND x.commune_id = i.commune_id AND x.invited_by = i.invited_by)
  ORDER BY i.commune_id, i.created_at DESC;
END;
$$;

-- What this person said no to in the last 30 days and can still join: one row
-- per commune. A newer invitation from the same sender, hidden by that no,
-- stands in for the older one, so withdrawing the old one loses nothing.
CREATE FUNCTION public.my_declined_invites()
RETURNS TABLE(id uuid, commune_id uuid, commune_name text, invited_by_name text, declined_at timestamptz, keep_until timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE v_actor text := commune_private.data_api_user_id();
BEGIN
  IF v_actor IS NULL THEN RETURN; END IF;
  RETURN QUERY
  SELECT DISTINCT ON (i.commune_id) i.id, i.commune_id, c.name, u.name, d.last_no, d.last_no + interval '30 days'
  FROM commune_private.invite_addressees a
  JOIN public.commune_invites i ON i.id = a.invite_id
  JOIN public.communes c ON c.id = i.commune_id
  JOIN LATERAL (SELECT max(n.declined_at) AS last_no FROM commune_private.invite_addressees n
    JOIN public.commune_invites x ON x.id = n.invite_id
    WHERE n.user_id = v_actor AND x.commune_id = i.commune_id AND x.invited_by = i.invited_by) d ON d.last_no > now() - interval '30 days'
  LEFT JOIN LATERAL commune_private.accounts(ARRAY[i.invited_by]) u ON true
  WHERE a.user_id = v_actor AND i.accepted_at IS NULL AND i.revoked_at IS NULL
    AND (a.declined_at > now() - interval '30 days' OR (a.declined_at IS NULL AND i.expires_at > now()))
    AND EXISTS (SELECT 1 FROM public.commune_members m WHERE m.commune_id = i.commune_id AND m.user_id = i.invited_by AND m.active AND m.role = 'admin')
    AND NOT EXISTS (SELECT 1 FROM public.commune_members m WHERE m.commune_id = i.commune_id AND m.user_id = v_actor AND m.active)
  ORDER BY i.commune_id, i.created_at DESC;
END;
$$;

-- Joining from inside the app: the same rules as the link, and for 30 days
-- after a no, when the invitation is kept past the link's seven days.
CREATE FUNCTION public.accept_my_invite(p_invite_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE v_invite public.commune_invites%ROWTYPE; v_actor text := commune_private.data_api_user_id();
BEGIN
  -- The same commune -> invitation order as creation and the link.
  PERFORM 1 FROM public.communes co JOIN public.commune_invites i ON i.commune_id = co.id WHERE i.id = p_invite_id FOR UPDATE OF co;
  SELECT * INTO v_invite FROM public.commune_invites WHERE id = p_invite_id FOR UPDATE;
  IF v_actor IS NULL OR NOT FOUND
    OR NOT EXISTS (SELECT 1 FROM commune_private.accounts(ARRAY[v_actor]))
    OR NOT EXISTS (SELECT 1 FROM commune_private.invite_addressees a WHERE a.invite_id = p_invite_id AND a.user_id = v_actor
      AND (a.declined_at > now() - interval '30 days' OR (a.declined_at IS NULL AND v_invite.expires_at > now())))
    OR v_invite.accepted_at IS NOT NULL OR v_invite.revoked_at IS NOT NULL
    OR NOT EXISTS (SELECT 1 FROM public.commune_members m WHERE m.commune_id = v_invite.commune_id AND m.user_id = v_invite.invited_by AND m.active AND m.role = 'admin') THEN
    RAISE EXCEPTION 'This invitation is no longer open' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.commune_members WHERE commune_id = v_invite.commune_id AND user_id = v_actor AND active) THEN
    RAISE EXCEPTION 'Already a member of this commune' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.commune_members (commune_id, user_id, role) VALUES (v_invite.commune_id, v_actor, v_invite.role)
    ON CONFLICT (commune_id, user_id) DO UPDATE SET role = excluded.role, active = true, left_at = NULL, joined_at = now();
  UPDATE public.commune_invites SET accepted_at = now(), accepted_by = v_actor WHERE commune_invites.id = v_invite.id;
  -- They changed their mind, so an earlier no from them no longer counts.
  UPDATE commune_private.invite_addressees a SET declined_at = NULL FROM public.commune_invites x
    WHERE x.id = a.invite_id AND a.user_id = v_actor AND x.commune_id = v_invite.commune_id AND x.invited_by = v_invite.invited_by;
  RETURN v_invite.commune_id;
END;
$$;

-- Saying no. Only the person's own view changes; the sender still sees "waiting".
CREATE FUNCTION public.decline_my_invite(p_invite_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  UPDATE commune_private.invite_addressees SET declined_at = now()
    WHERE invite_id = p_invite_id AND user_id = commune_private.data_api_user_id() AND declined_at IS NULL;
END;
$$;

-- Taking a no back: that sender's invitations to that commune show again.
CREATE FUNCTION public.restore_my_invite(p_invite_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE v_actor text := commune_private.data_api_user_id();
BEGIN
  UPDATE commune_private.invite_addressees a SET declined_at = NULL
    FROM public.commune_invites x, public.commune_invites mine
    WHERE mine.id = p_invite_id AND x.id = a.invite_id AND a.user_id = v_actor
      AND x.commune_id = mine.commune_id AND x.invited_by = mine.invited_by
      AND EXISTS (SELECT 1 FROM commune_private.invite_addressees o WHERE o.invite_id = p_invite_id AND o.user_id = v_actor);
END;
$$;

REVOKE ALL ON FUNCTION public.create_personal_invite(uuid, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.my_declined_invites() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.restore_my_invite(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.my_declined_invites() TO authenticated;
GRANT EXECUTE ON FUNCTION public.restore_my_invite(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.my_invites() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.accept_my_invite(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.decline_my_invite(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_personal_invite(uuid, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_invites() TO authenticated;
GRANT EXECUTE ON FUNCTION public.accept_my_invite(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.decline_my_invite(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
