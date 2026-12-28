-- There is no free plan. A commune nobody pays for is paused: it can be read
-- and settled up, and nothing new goes into it. SWITCHED OFF by this
-- migration; it starts at the time put in pause_from, as the owner:
--
--   UPDATE commune_private.plan_settings SET pause_from = now() + interval '7 days';
--
-- on the day payments open gives everyone already here a week to pick a plan.
-- NULL turns it off again. No client can read or change it.
--
-- A commune is paused when its host (0053) has
--   'not_started'  never had a plan. People can still be invited and join, up
--                  to Standard's size, so a home can be set up before the free
--                  week begins;
--   'ended'        had one, and it is over;
--   'over'         a plan, but more communes than it covers, and this is not
--                  one of those it does.
-- It carries on the moment the host's plan covers it, with everything in it.
--
-- Paused: new bills, repeating bills coming round, notes, chores and events,
-- funds and pledges, announcements and saved splits; changing a note, a chore,
-- a saved split or a repeating bill; ticking off, skipping or passing on a chore; and, once
-- a plan has ended, inviting and joining.
--
-- Never paused, so nobody is held to ransom over money: reading everything,
-- saying you have paid, confirming, recording and undoing a repayment,
-- correcting or voiding a bill, reminders about money owed, paying or
-- cancelling a pledge already made, removing things, settings, and leaving.
--
-- Like 0053 these are triggers, so every command that adds something passes
-- through them, and a command added later does too. A retry of a command that
-- already saved still reports what it saved.
--
-- commune_plan gains paused: one of the three words above, or null.
--
-- Local only until it is released. Clients need no change: a refusal is 42501
-- with its own words, which they already show as "not saved".
BEGIN;

ALTER TABLE commune_private.plan_settings ADD COLUMN pause_from timestamptz;

-- Why nobody's plan covers a commune, or null when one does.
CREATE FUNCTION commune_private.uncovered_reason(p_commune_id uuid)
RETURNS text LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
  v_host text := commune_private.commune_host(p_commune_id);
  v_plan commune_private.host_plans;
BEGIN
  SELECT * INTO v_plan FROM commune_private.host_plans WHERE user_id = v_host;
  IF v_plan.user_id IS NULL THEN RETURN 'not_started'; END IF;
  IF NOT commune_private.plan_covers(v_plan.status, v_plan.period_ends_at) THEN RETURN 'ended'; END IF;
  IF (SELECT h.place FROM commune_private.host_communes(v_host) h WHERE h.commune_id = p_commune_id)
    <= (SELECT l.communes FROM commune_private.plan_limits(v_plan.plan) l) THEN
    RETURN NULL;
  END IF;
  RETURN 'over';
END;
$$;

-- Why a commune is paused now, or null when it is not.
CREATE FUNCTION commune_private.commune_pause(p_commune_id uuid)
RETURNS text LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT commune_private.uncovered_reason(p_commune_id) FROM commune_private.plan_settings WHERE pause_from <= now();
$$;

-- Refuses the row while its commune is paused. The first argument says what is
-- happening: 'add' for something in the commune, 'pledge' for a fund's (the
-- commune is the fund's), 'people' for inviting and joining, which a commune
-- whose first plan has not started yet still allows.
CREATE FUNCTION commune_private.refuse_while_paused()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_commune uuid;
  v_actor text;
  v_host text;
  v_pause text;
  v_words text;
BEGIN
  IF (SELECT pause_from FROM commune_private.plan_settings) IS NULL THEN RETURN NEW; END IF;
  IF TG_ARGV[0] = 'pledge' THEN
    SELECT f.commune_id INTO v_commune FROM public.funds f WHERE f.id = NEW.fund_id;
  ELSE
    v_commune := NEW.commune_id;
  END IF;
  v_pause := commune_private.commune_pause(v_commune);
  IF v_pause IS NULL OR (v_pause = 'not_started' AND TG_ARGV[0] = 'people') THEN RETURN NEW; END IF;
  v_actor := commune_private.data_api_user_id();
  v_host := commune_private.commune_host(v_commune);
  -- Starting one more commune than the plan covers is 0053's to refuse, in
  -- words that say which plan has room.
  IF v_pause = 'over' AND TG_TABLE_NAME = 'commune_members' AND to_jsonb(NEW)->>'user_id' = v_host THEN RETURN NEW; END IF;
  v_words := CASE
    WHEN v_actor = v_host THEN CASE v_pause
      WHEN 'not_started' THEN 'Pick a plan to start using this commune.'
      WHEN 'ended' THEN 'Your plan has ended. Pick one to carry on.'
      ELSE 'This commune is paused. It isn''t one of those your plan covers.' END
    -- Only the people already in it are told who can start it again.
    WHEN TG_TABLE_NAME IN ('commune_members', 'commune_join_requests') AND to_jsonb(NEW)->>'user_id' = v_actor THEN 'This commune is paused, so nobody new can join for now.'
    ELSE format('This commune is paused. %s can start it again by picking a plan.', commune_private.member_name(v_host)) END;
  RAISE EXCEPTION '%', v_words USING ERRCODE = '42501';
END;
$$;

CREATE TRIGGER paused_add BEFORE INSERT ON public.expenses FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('add');
CREATE TRIGGER paused_add BEFORE INSERT ON public.recurring_bills FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('add');
CREATE TRIGGER paused_add BEFORE INSERT ON public.commune_notes FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('add');
CREATE TRIGGER paused_add BEFORE INSERT ON public.commune_operations FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('add');
CREATE TRIGGER paused_add BEFORE INSERT ON public.operation_occurrences FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('add');
CREATE TRIGGER paused_add BEFORE INSERT ON public.funds FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('add');
CREATE TRIGGER paused_add BEFORE INSERT ON public.fund_commitments FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('pledge');
CREATE TRIGGER paused_add BEFORE INSERT ON public.commune_announcements FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('add');
CREATE TRIGGER paused_add BEFORE INSERT ON public.split_templates FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('add');
-- Only the edit commands write a title (or a saved split's name). Removing, pausing, a member leaving
-- and undoing a tick do not, and stay open.
CREATE TRIGGER paused_edit BEFORE UPDATE OF title ON public.commune_notes FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('add');
CREATE TRIGGER paused_edit BEFORE UPDATE OF title ON public.commune_operations FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('add');
CREATE TRIGGER paused_edit BEFORE UPDATE OF title ON public.recurring_bills FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('add');
CREATE TRIGGER paused_edit BEFORE UPDATE OF name ON public.split_templates FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('add');
CREATE TRIGGER paused_people BEFORE INSERT ON public.commune_invites FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('people');
CREATE TRIGGER paused_people BEFORE INSERT ON public.commune_join_codes FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('people');
CREATE TRIGGER paused_people BEFORE INSERT ON public.commune_join_requests FOR EACH ROW EXECUTE FUNCTION commune_private.refuse_while_paused('people');
-- After the row is in, as 0053's are, so a commune being started has its host.
CREATE TRIGGER plan_pause_join AFTER INSERT ON public.commune_members
  FOR EACH ROW WHEN (NEW.active) EXECUTE FUNCTION commune_private.refuse_while_paused('people');
CREATE TRIGGER plan_pause_return AFTER UPDATE OF active ON public.commune_members
  FOR EACH ROW WHEN (NEW.active AND NOT OLD.active) EXECUTE FUNCTION commune_private.refuse_while_paused('people');

-- As 0053, with paused.
CREATE OR REPLACE FUNCTION public.commune_plan(p_commune_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_host text;
  v_is_host boolean;
  v_plan commune_private.host_plans;
  v_paid boolean;
  v_place bigint;
  v_limits record;
  v_people bigint;
  v_used bigint;
BEGIN
  IF NOT public.is_commune_member(p_commune_id) THEN
    RAISE EXCEPTION 'Not a commune member' USING ERRCODE = '42501';
  END IF;
  v_host := commune_private.commune_host(p_commune_id);
  v_is_host := v_host = commune_private.data_api_user_id();
  SELECT * INTO v_plan FROM commune_private.host_plans WHERE user_id = v_host;
  v_paid := v_plan.user_id IS NOT NULL AND commune_private.plan_covers(v_plan.status, v_plan.period_ends_at);
  SELECT * INTO v_limits FROM commune_private.plan_limits(v_plan.plan);
  SELECT h.place INTO v_place FROM commune_private.host_communes(v_host) h WHERE h.commune_id = p_commune_id;
  SELECT count(*) INTO v_people FROM public.commune_members WHERE commune_id = p_commune_id AND active;
  IF v_is_host AND v_paid THEN
    v_used := commune_private.host_places(v_host, v_limits.communes);
  END IF;
  RETURN jsonb_build_object(
    'hostUserId', v_host,
    'hostName', commune_private.member_name(v_host),
    'youAreHost', v_is_host,
    'plan', v_plan.plan,
    'status', coalesce(CASE WHEN v_plan.user_id IS NOT NULL AND NOT v_paid THEN 'lapsed' ELSE v_plan.status END, 'none'),
    'endsAt', v_plan.period_ends_at,
    'covered', coalesce(v_paid AND v_place <= v_limits.communes, false),
    'paused', commune_private.commune_pause(p_commune_id),
    'people', v_people,
    'peopleUsed', v_used,
    'peopleLimit', v_limits.people,
    'communeLimit', v_limits.communes);
END;
$$;

REVOKE ALL ON FUNCTION commune_private.uncovered_reason(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION commune_private.commune_pause(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION commune_private.refuse_while_paused() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.commune_plan(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.commune_plan(uuid) TO authenticated;

COMMIT;
