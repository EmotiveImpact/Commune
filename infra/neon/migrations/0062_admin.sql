-- The admin app: who works for Commune, what each of them may see and do, and
-- the totals they work from. apps/admin is the only caller.
--
-- Five roles. An owner can do everything. Support helps people. Checks approves
-- landlords. Money sees plans and payments. A viewer sees totals and no names.
-- Every function here asks commune_private.admin_actor for the roles it allows,
-- so a role is a rule in the database and never only a hidden button.
--
-- What nobody on the team can read, owners included: a bill, a balance, a chore,
-- a note, a commune's address, or who lives in a landlord's home. Trends are
-- counts and medians. A town or a postcode district is only named when at least
-- five communes are in it; the rest are counted together.
--
-- Everything the team changes is written to commune_private.admin_log, which
-- can't be edited or emptied. So is opening a person's record. The log holds an
-- id where it is about somebody, and the name is looked up when it is read, so
-- a deleted account leaves no name in it.
--
-- The first owner is added by hand:
--
--   INSERT INTO commune_private.admin_team (user_id, role) VALUES ('<their account id>', 'owner');
--
-- commune_private.approvers (0057) becomes a view of the owners and checkers, so
-- the landlord functions that read it need no change.
--
-- It also restates delete_my_account (0061) for what the tables here keep about a
-- person: see the end.
--
-- Depends on 0061. Local only until it is released.
BEGIN;

CREATE TABLE commune_private.admin_team (
  user_id text PRIMARY KEY,
  role text NOT NULL DEFAULT 'checks' CHECK (role IN ('owner', 'support', 'checks', 'money', 'viewer')),
  active boolean NOT NULL DEFAULT true,
  added_at timestamptz NOT NULL DEFAULT now(),
  added_by text,
  seen_at timestamptz
);
INSERT INTO commune_private.admin_team (user_id, role, added_at) SELECT user_id, 'checks', added_at FROM commune_private.approvers;
DROP TABLE commune_private.approvers;
CREATE VIEW commune_private.approvers AS
  SELECT user_id, added_at FROM commune_private.admin_team WHERE active AND role IN ('owner', 'checks');

CREATE TABLE commune_private.admin_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL CHECK (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254),
  role text NOT NULL CHECK (role IN ('owner', 'support', 'checks', 'money', 'viewer')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'withdrawn')),
  invited_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '7 days'
);
CREATE UNIQUE INDEX admin_invites_open ON commune_private.admin_invites (email) WHERE status = 'open';

CREATE TABLE commune_private.admin_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  user_id text NOT NULL,
  action text NOT NULL CHECK (length(action) BETWEEN 1 AND 60),
  -- A role, a switch or a district, or who it is about: person:<id>,
  -- landlord:<id> or invite:<id>. commune_private.admin_named reads it.
  subject text CHECK (length(subject) <= 160),
  detail text CHECK (length(detail) <= 300)
);
CREATE FUNCTION commune_private.keep_admin_log() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
BEGIN RAISE EXCEPTION 'The admin log can''t be changed' USING ERRCODE = '42501'; END; $$;
CREATE TRIGGER keep_admin_log BEFORE UPDATE OR DELETE ON commune_private.admin_log
  FOR EACH ROW EXECUTE FUNCTION commune_private.keep_admin_log();
CREATE TRIGGER keep_admin_log_whole BEFORE TRUNCATE ON commune_private.admin_log
  FOR EACH STATEMENT EXECUTE FUNCTION commune_private.keep_admin_log();

-- Work for the team. Landlords to check, failed payments and somebody sending
-- far too many invitations put themselves here (admin_board); anything else is
-- added by hand.
CREATE TABLE commune_private.admin_work (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('landlord', 'payment', 'person', 'other')),
  subject text,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 120),
  detail text NOT NULL DEFAULT '' CHECK (length(detail) <= 500),
  town text CHECK (length(town) <= 60),
  state text NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'doing', 'waiting', 'done')),
  holder text,
  due_at timestamptz,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  done_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  request_id uuid UNIQUE,
  CHECK ((state = 'done') = (done_at IS NOT NULL))
);
CREATE UNIQUE INDEX admin_work_subject ON commune_private.admin_work (kind, subject) WHERE state <> 'done' AND subject IS NOT NULL;
CREATE TABLE commune_private.admin_work_notes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  work_id uuid NOT NULL REFERENCES commune_private.admin_work(id),
  user_id text NOT NULL,
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 500),
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX admin_work_notes_work ON commune_private.admin_work_notes (work_id, at);

-- Places. An address or a trip's destination is read once into a town and, in
-- the UK, a postcode district. Only the answer is kept, with a digest of what it
-- was read from so a changed address is read again.
CREATE TABLE commune_private.postcode_areas (area text PRIMARY KEY CHECK (area ~ '^[A-Z]{1,2}$'), town text NOT NULL);
CREATE TABLE commune_private.towns (town text PRIMARY KEY, country text NOT NULL);
CREATE TABLE commune_private.commune_places (
  commune_id uuid PRIMARY KEY REFERENCES public.communes(id) ON DELETE CASCADE,
  read_from text NOT NULL,
  town text,
  district text
);

-- Local (the Local preview, not launched): where the team is getting it ready.
CREATE TABLE commune_private.local_areas (
  district text PRIMARY KEY CHECK (district ~ '^[A-Z]{1,2}[0-9][A-Z0-9]?$'),
  state text NOT NULL CHECK (state IN ('watching', 'next', 'paused')),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  changed_by text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO commune_private.postcode_areas (area, town)
SELECT split_part(x, ':', 1), split_part(x, ':', 2) FROM unnest(string_to_array(
  'AB:Aberdeen,AL:St Albans,B:Birmingham,BA:Bath,BB:Blackburn,BD:Bradford,BH:Bournemouth,BL:Bolton,BN:Brighton,BR:Bromley,BS:Bristol,BT:Belfast,CA:Carlisle,CB:Cambridge,CF:Cardiff,CH:Chester,CM:Chelmsford,CO:Colchester,CR:Croydon,CT:Canterbury,CV:Coventry,CW:Crewe,DA:Dartford,DD:Dundee,DE:Derby,DG:Dumfries,DH:Durham,DL:Darlington,DN:Doncaster,DT:Dorchester,DY:Dudley,E:London,EC:London,EH:Edinburgh,EN:Enfield,EX:Exeter,FK:Falkirk,FY:Blackpool,G:Glasgow,GL:Gloucester,GU:Guildford,HA:Harrow,HD:Huddersfield,HG:Harrogate,HP:Hemel Hempstead,HR:Hereford,HS:Stornoway,HU:Hull,HX:Halifax,IG:Ilford,IP:Ipswich,IV:Inverness,KA:Kilmarnock,KT:Kingston,KW:Kirkwall,KY:Kirkcaldy,L:Liverpool,LA:Lancaster,LD:Llandrindod Wells,LE:Leicester,LL:Llandudno,LN:Lincoln,LS:Leeds,LU:Luton,M:Manchester,ME:Rochester,MK:Milton Keynes,ML:Motherwell,N:London,NE:Newcastle,NG:Nottingham,NN:Northampton,NP:Newport,NR:Norwich,NW:London,OL:Oldham,OX:Oxford,PA:Paisley,PE:Peterborough,PH:Perth,PL:Plymouth,PO:Portsmouth,PR:Preston,RG:Reading,RH:Redhill,RM:Romford,S:Sheffield,SA:Swansea,SE:London,SG:Stevenage,SK:Stockport,SL:Slough,SM:Sutton,SN:Swindon,SO:Southampton,SP:Salisbury,SR:Sunderland,SS:Southend,ST:Stoke,SW:London,SY:Shrewsbury,TA:Taunton,TD:Galashiels,TF:Telford,TN:Tonbridge,TQ:Torquay,TR:Truro,TS:Middlesbrough,TW:Twickenham,UB:Southall,W:London,WA:Warrington,WC:London,WD:Watford,WF:Wakefield,WN:Wigan,WR:Worcester,WS:Walsall,WV:Wolverhampton,YO:York,ZE:Lerwick', ',')) x;
INSERT INTO commune_private.towns (town, country) SELECT DISTINCT town, 'United Kingdom' FROM commune_private.postcode_areas;
INSERT INTO commune_private.towns (town, country)
SELECT split_part(x, ':', 1), split_part(x, ':', 2) FROM unnest(string_to_array(
  'Dublin:Ireland,Cork:Ireland,Galway:Ireland,Paris:France,Lyon:France,Marseille:France,Nice:France,Chamonix:France,Berlin:Germany,Hamburg:Germany,Munich:Germany,Cologne:Germany,Amsterdam:Netherlands,Rotterdam:Netherlands,Brussels:Belgium,Lisbon:Portugal,Porto:Portugal,Madrid:Spain,Barcelona:Spain,Valencia:Spain,Seville:Spain,Malaga:Spain,Ibiza:Spain,Palma:Spain,Rome:Italy,Milan:Italy,Florence:Italy,Naples:Italy,Venice:Italy,Athens:Greece,Santorini:Greece,Vienna:Austria,Zurich:Switzerland,Geneva:Switzerland,Prague:Czechia,Budapest:Hungary,Krakow:Poland,Warsaw:Poland,Copenhagen:Denmark,Stockholm:Sweden,Oslo:Norway,Helsinki:Finland,Reykjavik:Iceland,Dubrovnik:Croatia,Split:Croatia,Istanbul:Turkey,Marrakech:Morocco,Cairo:Egypt,Lagos:Nigeria,Abuja:Nigeria,Accra:Ghana,Nairobi:Kenya,Cape Town:South Africa,Johannesburg:South Africa,Dubai:United Arab Emirates,New York:United States,Los Angeles:United States,San Francisco:United States,Chicago:United States,Boston:United States,Austin:United States,Miami:United States,Seattle:United States,Las Vegas:United States,Toronto:Canada,Vancouver:Canada,Montreal:Canada,Mexico City:Mexico,Rio de Janeiro:Brazil,Buenos Aires:Argentina,Tokyo:Japan,Kyoto:Japan,Seoul:South Korea,Bangkok:Thailand,Singapore:Singapore,Bali:Indonesia,Mumbai:India,Delhi:India,Goa:India,Sydney:Australia,Melbourne:Australia,Auckland:New Zealand', ',')) x
ON CONFLICT DO NOTHING;

REVOKE ALL ON commune_private.approvers, commune_private.admin_team, commune_private.admin_invites, commune_private.admin_log, commune_private.admin_work,
  commune_private.admin_work_notes, commune_private.postcode_areas, commune_private.towns, commune_private.commune_places, commune_private.local_areas FROM PUBLIC;

-- Who is asking ------------------------------------------------------------------

-- The caller, if they are on the team in one of these roles. An owner always is.
CREATE FUNCTION commune_private.admin_actor(p_roles text[]) RETURNS text
LANGUAGE plpgsql STABLE SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_actor text := commune_private.data_api_user_id();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM commune_private.admin_team t WHERE t.user_id = v_actor AND t.active AND (t.role = 'owner' OR t.role = ANY (p_roles))) THEN
    RAISE EXCEPTION 'This page isn''t for your account' USING ERRCODE = '42501';
  END IF;
  RETURN v_actor;
END;
$$;

CREATE FUNCTION commune_private.admin_note(p_actor text, p_action text, p_subject text, p_detail text) RETURNS void
LANGUAGE sql SET search_path TO 'public', 'pg_temp' AS $$
  INSERT INTO commune_private.admin_log (user_id, action, subject, detail)
    VALUES (p_actor, p_action, left(p_subject, 160), left(nullif(btrim(coalesce(p_detail, '')), ''), 300)) $$;

-- What a line in the log is about, by name for as long as there is one.
CREATE FUNCTION commune_private.admin_named(p_subject text) RETURNS text
LANGUAGE sql STABLE SET search_path TO 'public', 'pg_temp' AS $$
  SELECT CASE split_part(p_subject, ':', 1)
    WHEN 'person' THEN coalesce((SELECT left(a.name, 80) FROM commune_private.accounts(ARRAY[substr(p_subject, 8)]) a), 'Former member')
    WHEN 'landlord' THEN coalesce((SELECT o.name FROM commune_private.operators o WHERE o.id::text = substr(p_subject, 10)), 'Former landlord')
    WHEN 'invite' THEN coalesce((SELECT i.email FROM commune_private.admin_invites i WHERE i.id::text = substr(p_subject, 8)), 'Former member')
    ELSE p_subject END $$;

-- The caller's own place on the team, or an open invitation to it. Null for
-- everybody else, who learn nothing about the admin from asking.
CREATE FUNCTION public.admin_me() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_actor text := commune_private.data_api_user_id(); v_role text; v_invite text;
BEGIN
  UPDATE commune_private.admin_team SET seen_at = now() WHERE user_id = v_actor AND active RETURNING role INTO v_role;
  IF v_role IS NULL THEN
    SELECT i.role INTO v_invite FROM commune_private.admin_invites i
      WHERE i.email = commune_private.verified_email(v_actor) AND i.status = 'open' AND i.expires_at > now();
    IF v_invite IS NULL THEN RETURN NULL; END IF;
  END IF;
  RETURN jsonb_build_object('id', v_actor, 'name', commune_private.member_name(v_actor), 'role', v_role, 'invitedAs', v_invite);
END;
$$;

CREATE FUNCTION public.join_admin_team() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_actor text := commune_private.data_api_user_id(); v_invite commune_private.admin_invites;
BEGIN
  UPDATE commune_private.admin_invites SET status = 'accepted'
    WHERE email = commune_private.verified_email(v_actor) AND status = 'open' AND expires_at > now() RETURNING * INTO v_invite;
  IF v_invite.id IS NULL THEN RAISE EXCEPTION 'That invitation is no longer open' USING ERRCODE = 'P0001'; END IF;
  INSERT INTO commune_private.admin_team (user_id, role, added_by) VALUES (v_actor, v_invite.role, v_invite.invited_by)
    ON CONFLICT (user_id) DO UPDATE SET role = excluded.role, active = true, added_by = excluded.added_by, added_at = now();
  PERFORM commune_private.admin_note(v_actor, 'joined', v_invite.role, NULL);
END;
$$;

-- Totals -------------------------------------------------------------------------

CREATE FUNCTION commune_private.place_of(p_text text) RETURNS TABLE (town text, district text)
LANGUAGE plpgsql STABLE SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_code text[] := regexp_match(upper(coalesce(p_text, '')), '(?:^|[^A-Z0-9])([A-Z]{1,2})([0-9][A-Z0-9]?) ?[0-9][A-Z]{2}(?:$|[^A-Z0-9])');
BEGIN
  IF v_code IS NOT NULL THEN
    RETURN QUERY SELECT a.town, a.area || v_code[2] FROM commune_private.postcode_areas a WHERE a.area = v_code[1];
    IF FOUND THEN RETURN; END IF;
  END IF;
  -- No postcode: the last town named, as in "12 York Road, Leeds". "York Road" on
  -- its own is a street, and a town that is also a word needs its capital.
  RETURN QUERY SELECT t.town, NULL::text FROM commune_private.towns t
    WHERE CASE WHEN t.town IN ('Bath', 'Nice', 'Reading', 'Split') THEN p_text ~ ('(^|[^[:alpha:]])' || t.town || '($|[^[:alpha:]])')
      ELSE lower(coalesce(p_text, '')) ~ ('(^|[^[:alpha:]])' || lower(t.town) || '($|[^[:alpha:]])') END
      AND lower(p_text) !~ (lower(t.town) || ' (road|rd|street|st|avenue|ave|lane|close|way|terrace|place|drive|gardens|grove|court)($|[^[:alpha:]])(?!.*' || lower(t.town) || ')')
    ORDER BY length(p_text) - position(reverse(lower(t.town)) IN reverse(lower(p_text))) DESC, length(t.town) DESC LIMIT 1;
END;
$$;

CREATE FUNCTION commune_private.read_places() RETURNS void
LANGUAGE sql SET search_path TO 'public', 'pg_temp' AS $$
  INSERT INTO commune_private.commune_places (commune_id, read_from, town, district)
  SELECT c.id, md5(c.address || '|' || c.destination), p.town, p.district
    FROM public.communes c LEFT JOIN commune_private.commune_places k ON k.commune_id = c.id
    LEFT JOIN LATERAL commune_private.place_of(CASE WHEN c.kind = 'trip' THEN c.destination ELSE c.address END) p ON true
    WHERE k.commune_id IS NULL OR k.read_from <> md5(c.address || '|' || c.destination)
  ON CONFLICT (commune_id) DO UPDATE SET read_from = excluded.read_from, town = excluded.town, district = excluded.district $$;

-- Every role. Counts only: a year of weeks, the towns and districts with five or
-- more communes, and where trips go.
-- jit off: preparing the statement took ten times as long as running it.
CREATE FUNCTION public.admin_overview() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' SET jit TO off AS $$
DECLARE v_first date := (date_trunc('week', commune_private.uk_today()) - interval '52 weeks')::date; v_answer jsonb;
BEGIN
  PERFORM commune_private.admin_actor(ARRAY['support', 'checks', 'money', 'viewer']);
  PERFORM commune_private.read_places();
  WITH live AS MATERIALIZED (
    SELECT c.id, c.kind, date_trunc('week', c.created_at AT TIME ZONE 'Europe/London')::date AS week, p.town, p.district, m.people
    FROM public.communes c JOIN LATERAL (SELECT count(*) AS people FROM public.commune_members x WHERE x.commune_id = c.id AND x.active) m ON m.people > 0
    LEFT JOIN commune_private.commune_places p ON p.commune_id = c.id
  ), weeks AS (SELECT generate_series(v_first, date_trunc('week', commune_private.uk_today())::date, interval '7 days')::date AS week),
  homes AS (
    SELECT p.town, count(*) AS homes FROM commune_private.home_tenancies t JOIN commune_private.commune_places p ON p.commune_id = t.commune_id
    WHERE commune_private.tenancy_live(t.status, t.ends_on, t.commune_id) GROUP BY p.town
  ), towns AS (
    SELECT l.town, count(*) AS communes, sum(l.people) AS people FROM live l WHERE l.kind <> 'trip' AND l.town IS NOT NULL GROUP BY l.town HAVING count(*) >= 5
  ),
  -- Each of these reads its table once for the whole year, so the answer stays quick as Commune grows.
  begun AS MATERIALIZED (SELECT l.week, count(*) AS n FROM live l GROUP BY l.week),
  joined AS MATERIALIZED (SELECT date_trunc('week', m.joined_at AT TIME ZONE 'Europe/London')::date AS week, count(*) AS n FROM public.commune_members m GROUP BY 1),
  gone AS MATERIALIZED (SELECT date_trunc('week', m.left_at AT TIME ZONE 'Europe/London')::date AS week, count(*) AS n FROM public.commune_members m WHERE m.left_at IS NOT NULL GROUP BY 1),
  town_weeks AS MATERIALIZED (SELECT l.town, l.week, count(*) AS n FROM live l WHERE l.kind <> 'trip' AND l.town IS NOT NULL GROUP BY l.town, l.week),
  first_homes AS MATERIALIZED (
    SELECT DISTINCT ON (m.user_id) m.user_id, o.town FROM live o JOIN towns t ON t.town = o.town JOIN public.commune_members m ON m.commune_id = o.id AND m.active
    WHERE o.kind <> 'trip' ORDER BY m.user_id, m.joined_at, o.id
  )
  SELECT jsonb_build_object(
    'today', commune_private.uk_today(),
    'communes', (SELECT count(*) FROM live), 'people', (SELECT count(DISTINCT m.user_id) FROM public.commune_members m WHERE m.active),
    'kinds', (SELECT coalesce(jsonb_object_agg(k.kind, k.n), '{}'::jsonb) FROM (SELECT kind, count(*) AS n FROM live GROUP BY kind) k),
    'noPlace', (SELECT count(*) FROM live WHERE town IS NULL),
    'smallPlaces', (SELECT count(*) FROM live l WHERE l.kind <> 'trip' AND l.town IS NOT NULL AND NOT EXISTS (SELECT 1 FROM towns t WHERE t.town = l.town)),
    'landlords', (SELECT count(*) FROM commune_private.operators WHERE status = 'approved'),
    'homes', (SELECT count(*) FROM commune_private.home_tenancies t WHERE commune_private.tenancy_live(t.status, t.ends_on, t.commune_id)),
    'before', (SELECT count(*) FROM live WHERE week < v_first),
    'weeks', (SELECT jsonb_agg(jsonb_build_object('start', w.week,
        'communes', coalesce(b.n, 0), 'people', coalesce(j.n, 0), 'left', coalesce(g.n, 0)) ORDER BY w.week)
      FROM weeks w LEFT JOIN begun b ON b.week = w.week LEFT JOIN joined j ON j.week = w.week LEFT JOIN gone g ON g.week = w.week),
    'towns', (SELECT coalesce(jsonb_agg(jsonb_build_object('town', t.town, 'country', g.country, 'communes', t.communes, 'people', t.people,
        'homes', coalesce((SELECT h.homes FROM homes h WHERE h.town = t.town), 0),
        'before', (SELECT coalesce(sum(x.n), 0) FROM town_weeks x WHERE x.town = t.town AND x.week < v_first),
        'weeks', (SELECT jsonb_agg(coalesce(x.n, 0) ORDER BY w.week) FROM weeks w LEFT JOIN town_weeks x ON x.town = t.town AND x.week = w.week))
        ORDER BY t.communes DESC, t.town), '[]'::jsonb) FROM towns t JOIN commune_private.towns g ON g.town = t.town),
    'districts', (SELECT coalesce(jsonb_agg(jsonb_build_object('district', d.district, 'town', d.town, 'communes', d.communes, 'people', d.people) ORDER BY d.communes DESC, d.district), '[]'::jsonb)
      FROM (SELECT l.district, l.town, count(*) AS communes, sum(l.people) AS people FROM live l WHERE l.kind <> 'trip' AND l.district IS NOT NULL
        GROUP BY l.district, l.town HAVING count(*) >= 5) d),
    'trips', (SELECT coalesce(jsonb_agg(jsonb_build_object('to', d.town, 'country', g.country, 'communes', d.communes) ORDER BY d.communes DESC, d.town), '[]'::jsonb)
      FROM (SELECT l.town, count(*) AS communes FROM live l WHERE l.kind = 'trip' AND l.town IS NOT NULL GROUP BY l.town HAVING count(*) >= 5) d
        JOIN commune_private.towns g ON g.town = d.town),
    -- From the town of the first home the trip's host joined, among towns big enough to name, where five or more trips agree.
    'routes', (SELECT coalesce(jsonb_agg(jsonb_build_object('from', r.home, 'to', r.town, 'communes', r.communes) ORDER BY r.communes DESC, r.home, r.town), '[]'::jsonb)
      FROM (SELECT h.town AS home, l.town, count(*) AS communes FROM live l JOIN public.communes c ON c.id = l.id
          JOIN first_homes h ON h.user_id = c.created_by AND h.town <> l.town
        WHERE l.kind = 'trip' AND l.town IS NOT NULL GROUP BY h.town, l.town HAVING count(*) >= 5) r)
  ) INTO v_answer;
  RETURN v_answer;
END;
$$;

-- What an owner watches ------------------------------------------------------------

-- Owners only. How Commune is used, as counts and medians over complete weeks:
-- apps/admin turns these into the early signals. No amount, title or name.
CREATE FUNCTION public.admin_watch() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' SET jit TO off AS $$
DECLARE v_now date := date_trunc('week', commune_private.uk_today())::date; v_answer jsonb;
BEGIN
  PERFORM commune_private.admin_actor(ARRAY[]::text[]);
  -- Every table is read once and counted by week, so the answer stays quick as Commune grows.
  WITH weeks AS (SELECT generate_series(v_now - 182, v_now - 7, interval '7 days')::date AS week),
  begun AS MATERIALIZED (
    SELECT c.id, c.kind, c.created_at, date_trunc('week', c.created_at AT TIME ZONE 'Europe/London')::date AS week,
      e.first_bill, coalesce(m.week_people, 0) AS week_people, coalesce(o.first < c.created_at + interval '7 days', false) AS week_chore,
      coalesce(n.first < c.created_at + interval '7 days', false) AS week_note, coalesce(r.first < c.created_at + interval '7 days', false) AS week_repeat,
      coalesce(v.latest >= c.created_at + interval '28 days', false) AS stayed
    FROM public.communes c
      LEFT JOIN (SELECT commune_id, min(created_at) AS first_bill FROM public.expenses GROUP BY 1) e ON e.commune_id = c.id
      LEFT JOIN (SELECT x.commune_id, count(*) AS week_people FROM public.commune_members x JOIN public.communes y ON y.id = x.commune_id AND x.joined_at < y.created_at + interval '7 days' GROUP BY 1) m ON m.commune_id = c.id
      LEFT JOIN (SELECT commune_id, min(created_at) AS first FROM public.commune_operations GROUP BY 1) o ON o.commune_id = c.id
      LEFT JOIN (SELECT commune_id, min(created_at) AS first FROM public.commune_notes GROUP BY 1) n ON n.commune_id = c.id
      LEFT JOIN (SELECT commune_id, min(created_at) AS first FROM public.recurring_bills GROUP BY 1) r ON r.commune_id = c.id
      LEFT JOIN (SELECT commune_id, max(created_at) AS latest FROM public.commune_events GROUP BY 1) v ON v.commune_id = c.id
  ), started AS MATERIALIZED (SELECT b.week, count(*) AS n, count(*) FILTER (WHERE b.first_bill < b.created_at + interval '3 days') AS billed FROM begun b GROUP BY b.week),
  used AS MATERIALIZED (SELECT DISTINCT v.commune_id, date_trunc('week', v.created_at AT TIME ZONE 'Europe/London')::date AS week, date_trunc('month', v.created_at AT TIME ZONE 'Europe/London')::date AS month
    FROM public.commune_events v WHERE v.created_at > now() - interval '9 months'),
  used_weeks AS MATERIALIZED (SELECT u.week, count(DISTINCT u.commune_id) AS n FROM used u GROUP BY u.week),
  asked AS MATERIALIZED (SELECT date_trunc('week', i.created_at AT TIME ZONE 'Europe/London')::date AS week, count(*) AS n, count(i.accepted_at) AS accepted FROM public.commune_invites i GROUP BY 1),
  settled AS MATERIALIZED (SELECT date_trunc('week', r.recorded_at AT TIME ZONE 'Europe/London')::date AS week,
      round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM r.recorded_at - e.created_at) / 86400))::numeric, 1) AS days
    FROM public.expense_share_receipts r JOIN public.expense_shares s ON s.id = r.share_id JOIN public.expenses e ON e.id = s.expense_id
    WHERE r.reversed_at IS NULL AND r.recorded_at > now() - interval '9 months' GROUP BY 1),
  chased AS MATERIALIZED (SELECT date_trunc('week', r.created_at AT TIME ZONE 'Europe/London')::date AS week, count(*) AS n FROM public.reminders r GROUP BY 1),
  cohorts AS MATERIALIZED (SELECT b.id, date_trunc('month', b.created_at AT TIME ZONE 'Europe/London')::date AS month FROM begun b WHERE b.created_at > now() - interval '9 months'),
  kept AS MATERIALIZED (SELECT c.month, u.month AS used, count(DISTINCT u.commune_id) AS n FROM used u JOIN cohorts c ON c.id = u.commune_id GROUP BY c.month, u.month
  ), old AS (SELECT * FROM begun WHERE created_at < now() - interval '35 days' AND created_at > now() - interval '365 days'),
  -- Trips are left out: one that is over is meant to go quiet.
  last_used AS MATERIALIZED (SELECT v.commune_id, max(v.created_at) AS at, count(DISTINCT v.created_at::date) FILTER (WHERE v.created_at > now() - interval '42 days' AND v.created_at <= now() - interval '14 days') AS days_before
    FROM public.commune_events v JOIN public.communes c ON c.id = v.commune_id AND c.kind <> 'trip' WHERE v.created_at > now() - interval '90 days' GROUP BY v.commune_id),
  carriers AS (SELECT e.commune_id, max(e.n)::numeric / sum(e.n) AS share FROM (SELECT commune_id, recorded_by, count(*) AS n FROM public.expenses
      WHERE voided_at IS NULL AND created_at > now() - interval '60 days' GROUP BY commune_id, recorded_by) e GROUP BY e.commune_id HAVING sum(e.n) >= 6),
  shared AS (SELECT k.share FROM carriers k WHERE (SELECT count(*) FROM public.commune_members m WHERE m.commune_id = k.commune_id AND m.active) >= 3)
  SELECT jsonb_build_object(
    'weeks', (SELECT jsonb_agg(jsonb_build_object('start', w.week,
        'started', coalesce(b.n, 0), 'billed', coalesce(b.billed, 0), 'used', coalesce(u.n, 0), 'invited', coalesce(i.n, 0), 'accepted', coalesce(i.accepted, 0), 'settleDays', s.days, 'chased', coalesce(r.n, 0),
        'bounced', (SELECT count(*) FROM public.email_suppressions x WHERE x.created_at >= w.week AND x.created_at < w.week + 7),
        'errors', (SELECT count(*) FROM commune_private.client_reports x WHERE x.kind = 'error' AND x.created_at >= w.week AND x.created_at < w.week + 7)) ORDER BY w.week)
      FROM weeks w LEFT JOIN started b ON b.week = w.week LEFT JOIN used_weeks u ON u.week = w.week LEFT JOIN asked i ON i.week = w.week LEFT JOIN settled s ON s.week = w.week LEFT JOIN chased r ON r.week = w.week),
    'habits', (SELECT jsonb_agg(jsonb_build_object('habit', h.habit, 'with', h.n, 'withStayed', h.s, 'without', h.n0, 'withoutStayed', h.s0) ORDER BY h.habit) FROM (
      SELECT x.habit, count(*) FILTER (WHERE x.did) AS n, count(*) FILTER (WHERE x.did AND x.stayed) AS s, count(*) FILTER (WHERE NOT x.did) AS n0, count(*) FILTER (WHERE NOT x.did AND x.stayed) AS s0
      FROM old o CROSS JOIN LATERAL (VALUES ('people', o.week_people >= 3, o.stayed), ('bill', coalesce(o.first_bill < o.created_at + interval '3 days', false), o.stayed),
        ('chore', o.week_chore, o.stayed), ('note', o.week_note, o.stayed), ('repeat', o.week_repeat, o.stayed)) x(habit, did, stayed) GROUP BY x.habit) h),
    -- Communes that started in a month, and how many of them were used in each full month after it.
    'kept', (SELECT coalesce(jsonb_agg(jsonb_build_object('month', k.month, 'started', k.n, 'after', (SELECT jsonb_agg(CASE WHEN k.month + make_interval(months => g.i + 1) <= now()
          THEN coalesce((SELECT x.n FROM kept x WHERE x.month = k.month AND x.used = (k.month + make_interval(months => g.i))::date), 0) END ORDER BY g.i) FROM generate_series(1, 6) g(i))) ORDER BY k.month), '[]'::jsonb)
      FROM (SELECT c.month, count(*) AS n FROM cohorts c WHERE c.month >= (date_trunc('month', commune_private.uk_today()) - interval '7 months')::date GROUP BY c.month) k),
    'quiet', jsonb_build_object('communes', (SELECT count(*) FROM last_used l WHERE l.at <= now() - interval '14 days' AND l.days_before >= 3),
      'paying', (SELECT count(*) FROM last_used l JOIN public.communes c ON c.id = l.commune_id JOIN commune_private.host_plans p ON p.user_id = c.created_by AND NOT p.sandbox AND p.status IN ('active', 'ending', 'billing_issue')
        WHERE l.at <= now() - interval '14 days' AND l.days_before >= 3),
      'towns', (SELECT coalesce(jsonb_agg(jsonb_build_object('town', q.town, 'communes', q.n) ORDER BY q.n DESC), '[]'::jsonb) FROM (SELECT p.town, count(*) AS n FROM last_used l
        JOIN commune_private.commune_places p ON p.commune_id = l.commune_id WHERE p.town IS NOT NULL AND l.at <= now() - interval '14 days' AND l.days_before >= 3 GROUP BY p.town HAVING count(*) >= 5) q)),
    'carry', jsonb_build_object('communes', (SELECT count(*) FROM shared), 'oneCarries', (SELECT count(*) FROM shared WHERE share >= 0.8)),
    'hours', (SELECT coalesce(jsonb_agg(jsonb_build_array(h.d, h.h, h.n)), '[]'::jsonb) FROM (SELECT extract(isodow FROM v.created_at AT TIME ZONE 'Europe/London')::int AS d,
        extract(hour FROM v.created_at AT TIME ZONE 'Europe/London')::int AS h, count(*) AS n FROM public.commune_events v WHERE v.created_at > now() - interval '56 days' GROUP BY 1, 2) h)
  ) INTO v_answer;
  RETURN v_answer;
END;
$$;

-- Money ----------------------------------------------------------------------------

CREATE FUNCTION public.admin_money() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_actor text := commune_private.admin_actor(ARRAY['money', 'viewer']); v_names boolean;
BEGIN
  v_names := EXISTS (SELECT 1 FROM commune_private.admin_team t WHERE t.user_id = v_actor AND t.role IN ('owner', 'money'));
  RETURN jsonb_build_object(
    'plans', (SELECT coalesce(jsonb_agg(jsonb_build_object('plan', p.plan, 'status', p.status, 'hosts', p.n)), '[]'::jsonb)
      FROM (SELECT plan, status, count(*) AS n FROM commune_private.host_plans WHERE NOT sandbox GROUP BY plan, status) p),
    'landlordMonths', (SELECT coalesce(jsonb_agg(jsonb_build_object('month', b.month, 'homes', b.homes, 'totalMinor', b.total, 'paidMinor', b.paid) ORDER BY b.month), '[]'::jsonb)
      FROM (SELECT month, sum(homes) AS homes, sum(total_minor) AS total, coalesce(sum(total_minor) FILTER (WHERE status = 'paid'), 0) AS paid
        FROM commune_private.operator_bills WHERE month > commune_private.uk_today() - 400 GROUP BY month) b),
    'hostsFailed', (SELECT count(*) FROM commune_private.host_plans WHERE NOT sandbox AND status = 'billing_issue'),
    'landlords', CASE WHEN v_names THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'failedAt', o.payment_failed_at,
        'lastMinor', (SELECT b.total_minor FROM commune_private.operator_bills b WHERE b.operator_id = o.id ORDER BY b.month DESC LIMIT 1),
        'owesMinor', (SELECT coalesce(sum(b.total_minor), 0) FROM commune_private.operator_bills b WHERE b.operator_id = o.id AND b.status = 'open')) ORDER BY o.payment_failed_at NULLS LAST, o.name), '[]'::jsonb)
      FROM commune_private.operators o WHERE o.status = 'approved') END);
END;
$$;

-- People -----------------------------------------------------------------------------

-- The one place accounts are searched rather than looked up by id, which is
-- what commune_private.accounts is for. It reads the whole table, for the team only.
CREATE FUNCTION commune_private.find_accounts(p_like text, p_most integer) RETURNS TABLE (id text, name text, email text)
LANGUAGE sql STABLE SET search_path TO 'public', 'pg_temp' AS $$
  SELECT u.id::text, u.name::text, u.email::text FROM neon_auth."user" u
    WHERE lower(u.email) LIKE p_like OR lower(u.name) LIKE p_like ORDER BY u.name LIMIT p_most $$;

-- Nobody is listed until they are searched for, by three letters or more of a
-- name or an email address.
CREATE FUNCTION public.admin_find_people(p_query text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_like text := '%' || replace(replace(replace(lower(btrim(coalesce(p_query, ''))), '\', '\\'), '%', '\%'), '_', '\_') || '%';
BEGIN
  PERFORM commune_private.admin_actor(ARRAY['support', 'money']);
  IF length(btrim(coalesce(p_query, ''))) NOT BETWEEN 3 AND 120 THEN
    RAISE EXCEPTION 'Type at least three letters' USING ERRCODE = '22023';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'email', f.email, 'plan', p.plan, 'status', p.status,
      'blocked', EXISTS (SELECT 1 FROM public.email_suppressions x WHERE x.email = lower(f.email))) ORDER BY f.name), '[]'::jsonb)
    FROM commune_private.find_accounts(v_like, 20) f
    LEFT JOIN commune_private.host_plans p ON p.user_id = f.id AND NOT p.sandbox);
END;
$$;

-- One person: enough to help them sign in and to answer about their plan. Not
-- stable, because opening somebody's record is written down.
CREATE FUNCTION public.admin_person(p_user_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_actor text := commune_private.admin_actor(ARRAY['support', 'money']); v_person record;
BEGIN
  SELECT a.* INTO v_person FROM commune_private.accounts(ARRAY[p_user_id]) a;
  IF v_person.id IS NULL THEN RAISE EXCEPTION 'That account no longer exists' USING ERRCODE = 'P0002'; END IF;
  PERFORM commune_private.admin_note(v_actor, 'opened_person', 'person:' || p_user_id, NULL);
  RETURN jsonb_build_object('id', v_person.id, 'name', v_person.name, 'email', v_person.email, 'confirmed', v_person."emailVerified",
    'phone', EXISTS (SELECT 1 FROM commune_private.confirmed_phones f WHERE f.user_id = p_user_id),
    'plan', (SELECT jsonb_build_object('plan', p.plan, 'status', p.status, 'store', p.store, 'endsAt', p.period_ends_at) FROM commune_private.host_plans p WHERE p.user_id = p_user_id AND NOT p.sandbox),
    'refusedMail', (SELECT jsonb_build_object('reason', x.reason, 'at', x.created_at) FROM public.email_suppressions x WHERE x.email = lower(v_person.email)),
    'communes', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', c.name, 'kind', c.kind, 'host', c.created_by = p_user_id, 'since', m.joined_at,
        'people', (SELECT count(*) FROM public.commune_members x WHERE x.commune_id = c.id AND x.active)) ORDER BY m.joined_at), '[]'::jsonb)
      FROM public.commune_members m JOIN public.communes c ON c.id = m.commune_id WHERE m.user_id = p_user_id AND m.active),
    'mail', (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', e.kind, 'state', e.state, 'at', e.at) ORDER BY e.at DESC), '[]'::jsonb) FROM (
      SELECT 'reminder' AS kind, o.status AS state, o.updated_at AS at FROM public.reminder_email_outbox o JOIN public.reminders r ON r.id = o.reminder_id WHERE r.recipient_user_id = p_user_id
      UNION ALL SELECT 'invitation', d.status, d.updated_at FROM public.invitation_email_deliveries d WHERE lower(d.recipient_email) = lower(v_person.email)
      ORDER BY 3 DESC LIMIT 8) e));
END;
$$;

-- Lets Commune email an address again after its mail company turned one away.
-- Somebody who reported Commune as spam is left alone.
CREATE FUNCTION public.admin_allow_mail(p_user_id text, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_actor text := commune_private.admin_actor(ARRAY['support']); v_person record;
BEGIN
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN RAISE EXCEPTION 'Say why' USING ERRCODE = '22023'; END IF;
  SELECT a.* INTO v_person FROM commune_private.accounts(ARRAY[p_user_id]) a;
  DELETE FROM public.email_suppressions x WHERE x.email = lower(v_person.email) AND x.reason = 'bounce';
  IF NOT FOUND THEN RAISE EXCEPTION 'There is nothing to put right for this address' USING ERRCODE = 'P0001'; END IF;
  PERFORM commune_private.admin_note(v_actor, 'allowed_mail', 'person:' || p_user_id, p_reason);
END;
$$;

-- Work ---------------------------------------------------------------------------------

CREATE FUNCTION commune_private.admin_sees_work(p_role text, p_kind text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
  SELECT CASE p_role WHEN 'owner' THEN true WHEN 'support' THEN p_kind IN ('person', 'other') WHEN 'checks' THEN p_kind = 'landlord' WHEN 'money' THEN p_kind = 'payment' ELSE false END $$;

CREATE FUNCTION public.admin_board() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_actor text := commune_private.admin_actor(ARRAY['support', 'checks', 'money']); v_role text;
BEGIN
  SELECT role INTO v_role FROM commune_private.admin_team WHERE user_id = v_actor;
  INSERT INTO commune_private.admin_work (kind, subject, title, detail, due_at, created_at)
    SELECT 'landlord', o.id::text, 'Check ' || o.name, initcap(CASE o.kind WHEN 'agent' THEN 'letting agent' ELSE o.kind END), o.created_at + interval '1 day', o.created_at
    FROM commune_private.operators o WHERE o.status = 'checking' ON CONFLICT DO NOTHING;
  INSERT INTO commune_private.admin_work (kind, subject, title, detail, due_at, created_at)
    SELECT 'payment', o.id::text, o.name || '''s payment failed', 'Landlord', o.payment_failed_at + interval '3 days', o.payment_failed_at
    FROM commune_private.operators o WHERE o.status = 'approved' AND o.payment_failed_at IS NOT NULL ON CONFLICT DO NOTHING;
  -- Somebody sending far more invitations than a home needs. Seen once a week each.
  INSERT INTO commune_private.admin_work (kind, subject, title, detail, due_at)
    SELECT 'person', i.invited_by, i.sent || ' invitations in a day', commune_private.member_name(i.invited_by) || '. ' || i.taken || ' accepted.', now() + interval '1 day'
    FROM (SELECT invited_by, count(*) AS sent, count(accepted_at) AS taken FROM public.commune_invites WHERE created_at > now() - interval '1 day' GROUP BY invited_by HAVING count(*) >= 25) i
    WHERE NOT EXISTS (SELECT 1 FROM commune_private.admin_work w WHERE w.kind = 'person' AND w.subject = i.invited_by AND (w.state <> 'done' OR w.created_at > now() - interval '7 days'))
    ON CONFLICT DO NOTHING;
  UPDATE commune_private.admin_work w SET state = 'done', done_at = now(), version = version + 1 WHERE w.state <> 'done'
    AND ((w.kind = 'landlord' AND NOT EXISTS (SELECT 1 FROM commune_private.operators o WHERE o.id::text = w.subject AND o.status = 'checking'))
      OR (w.kind = 'payment' AND w.subject IS NOT NULL AND NOT EXISTS (SELECT 1 FROM commune_private.operators o WHERE o.id::text = w.subject AND o.status = 'approved' AND o.payment_failed_at IS NOT NULL)));
  RETURN jsonb_build_object(
    'work', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'kind', w.kind, 'subject', w.subject, 'title', w.title, 'detail', w.detail, 'town', w.town, 'state', w.state,
        'holder', w.holder, 'dueAt', w.due_at, 'createdAt', w.created_at, 'doneAt', w.done_at, 'version', w.version,
        'notes', (SELECT coalesce(jsonb_agg(jsonb_build_object('by', commune_private.admin_named('person:' || n.user_id), 'body', n.body, 'at', n.at) ORDER BY n.at), '[]'::jsonb) FROM commune_private.admin_work_notes n WHERE n.work_id = w.id))
        ORDER BY w.due_at NULLS LAST, w.created_at), '[]'::jsonb)
      FROM commune_private.admin_work w WHERE (w.state <> 'done' OR w.done_at > now() - interval '1 day') AND (w.holder = v_actor OR commune_private.admin_sees_work(v_role, w.kind))),
    'people', (SELECT jsonb_agg(jsonb_build_object('id', t.user_id, 'name', commune_private.member_name(t.user_id), 'role', t.role, 'here', t.seen_at > now() - interval '10 minutes') ORDER BY t.added_at)
      FROM commune_private.admin_team t WHERE t.active));
END;
$$;

CREATE FUNCTION public.add_admin_work(p_title text, p_detail text, p_town text, p_holder text, p_request_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_actor text := commune_private.admin_actor(ARRAY['support']); v_id uuid;
BEGIN
  IF length(btrim(coalesce(p_title, ''))) NOT BETWEEN 1 AND 120 OR length(coalesce(p_detail, '')) > 500 OR length(p_town) > 60 OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'Say what needs doing' USING ERRCODE = '22023';
  END IF;
  IF p_holder IS NOT NULL AND NOT EXISTS (SELECT 1 FROM commune_private.admin_team t WHERE t.user_id = p_holder AND t.active AND t.role <> 'viewer') THEN
    RAISE EXCEPTION 'They can''t take work' USING ERRCODE = '22023';
  END IF;
  INSERT INTO commune_private.admin_work (kind, title, detail, town, state, holder, created_by, request_id)
    VALUES ('other', btrim(p_title), btrim(coalesce(p_detail, '')), nullif(btrim(coalesce(p_town, '')), ''), CASE WHEN p_holder IS NULL THEN 'new' ELSE 'doing' END, p_holder, v_actor, p_request_id)
    ON CONFLICT (request_id) DO NOTHING RETURNING id INTO v_id;
  RETURN coalesce(v_id, (SELECT w.id FROM commune_private.admin_work w WHERE w.request_id = p_request_id AND w.created_by = v_actor));
END;
$$;

-- Moves a piece of work, gives it to somebody, or both. A landlord to check and a
-- failed payment finish themselves, so nobody can tick those off by hand.
CREATE FUNCTION public.move_admin_work(p_work_id uuid, p_state text, p_holder text, p_expected_version integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_actor text := commune_private.admin_actor(ARRAY['support', 'checks', 'money']); v_work commune_private.admin_work; v_role text;
BEGIN
  SELECT role INTO v_role FROM commune_private.admin_team WHERE user_id = v_actor;
  SELECT * INTO v_work FROM commune_private.admin_work WHERE id = p_work_id FOR UPDATE;
  IF v_work.id IS NULL OR NOT (v_work.holder IS NOT DISTINCT FROM v_actor OR commune_private.admin_sees_work(v_role, v_work.kind)) THEN
    RAISE EXCEPTION 'That isn''t yours to change' USING ERRCODE = '42501';
  END IF;
  IF v_work.version <> p_expected_version THEN RAISE EXCEPTION 'This changed while you were looking at it. Reload the page.' USING ERRCODE = 'P0001'; END IF;
  IF p_state IS NULL OR p_state NOT IN ('new', 'doing', 'waiting', 'done') THEN RAISE EXCEPTION 'Invalid state' USING ERRCODE = '22023'; END IF;
  IF p_state = 'done' AND v_work.kind IN ('landlord', 'payment') AND v_work.subject IS NOT NULL THEN
    RAISE EXCEPTION '%', CASE v_work.kind WHEN 'landlord' THEN 'Approve or refuse them and this finishes itself' ELSE 'This finishes itself when they pay' END USING ERRCODE = 'P0001';
  END IF;
  IF p_holder IS NOT NULL AND NOT EXISTS (SELECT 1 FROM commune_private.admin_team t WHERE t.user_id = p_holder AND t.active AND (t.role = 'owner' OR commune_private.admin_sees_work(t.role, v_work.kind))) THEN
    RAISE EXCEPTION 'Their role can''t take this' USING ERRCODE = '22023';
  END IF;
  UPDATE commune_private.admin_work SET state = p_state, holder = CASE WHEN p_state = 'new' THEN NULL ELSE coalesce(p_holder, v_actor) END,
    done_at = CASE WHEN p_state = 'done' THEN now() END, version = version + 1 WHERE id = p_work_id;
END;
$$;

CREATE FUNCTION public.note_admin_work(p_work_id uuid, p_body text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_actor text := commune_private.admin_actor(ARRAY['support', 'checks', 'money']); v_role text;
BEGIN
  SELECT role INTO v_role FROM commune_private.admin_team WHERE user_id = v_actor;
  IF NOT EXISTS (SELECT 1 FROM commune_private.admin_work w WHERE w.id = p_work_id AND (w.holder = v_actor OR commune_private.admin_sees_work(v_role, w.kind))) THEN
    RAISE EXCEPTION 'That isn''t yours to change' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(coalesce(p_body, ''))) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Write something first' USING ERRCODE = '22023'; END IF;
  INSERT INTO commune_private.admin_work_notes (work_id, user_id, body) VALUES (p_work_id, v_actor, btrim(p_body));
END;
$$;

-- Systems, switches and Local -----------------------------------------------------------

CREATE FUNCTION public.admin_health() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
BEGIN
  PERFORM commune_private.admin_actor(ARRAY['support', 'viewer']);
  RETURN jsonb_build_object(
    'errors', (SELECT coalesce(jsonb_agg(jsonb_build_object('message', e.message, 'route', e.route, 'people', e.people, 'times', e.times, 'browsers', e.browsers, 'release', e.release, 'last', e.last) ORDER BY e.people DESC, e.last DESC), '[]'::jsonb)
      FROM (SELECT left(r.message, 160) AS message, r.route, count(DISTINCT r.user_id) AS people, count(*) AS times, count(DISTINCT r.browser) AS browsers, max(r.release) AS release, max(r.created_at) AS last
        FROM commune_private.client_reports r WHERE r.kind = 'error' AND r.created_at > now() - interval '7 days' GROUP BY 1, 2 ORDER BY 3 DESC, 7 DESC LIMIT 20) e),
    'days', (SELECT jsonb_agg(jsonb_build_object('day', d.day::date,
        'errors', (SELECT count(*) FROM commune_private.client_reports r WHERE r.kind = 'error' AND r.created_at >= d.day AND r.created_at < d.day + interval '1 day'),
        'openMs', (SELECT round(percentile_cont(0.75) WITHIN GROUP (ORDER BY r.lcp_ms)) FROM commune_private.client_reports r WHERE r.lcp_ms IS NOT NULL AND r.created_at >= d.day AND r.created_at < d.day + interval '1 day')) ORDER BY d.day)
      FROM generate_series(date_trunc('day', now()) - interval '29 days', date_trunc('day', now()), interval '1 day') d(day)),
    'mail', jsonb_build_object('waiting', (SELECT count(*) FROM public.reminder_email_outbox WHERE status IN ('pending', 'sending')) + (SELECT count(*) FROM public.invitation_email_deliveries WHERE status = 'sending'),
      'oldest', (SELECT min(created_at) FROM public.reminder_email_outbox WHERE status = 'pending' AND next_attempt_at <= now()),
      'sentWeek', (SELECT count(*) FROM public.reminder_email_outbox WHERE status = 'sent' AND updated_at > now() - interval '7 days') + (SELECT count(*) FROM public.invitation_email_deliveries WHERE status = 'sent' AND updated_at > now() - interval '7 days'),
      'failedWeek', (SELECT count(*) FROM public.reminder_email_outbox WHERE status = 'failed' AND updated_at > now() - interval '7 days') + (SELECT count(*) FROM public.invitation_email_deliveries WHERE status = 'failed' AND updated_at > now() - interval '7 days'),
      'refused', (SELECT coalesce(jsonb_agg(jsonb_build_object('company', x.company, 'addresses', x.n) ORDER BY x.n DESC), '[]'::jsonb) FROM (SELECT CASE WHEN split_part(email, '@', 2) IN ('gmail.com', 'googlemail.com') THEN 'Gmail'
          WHEN split_part(email, '@', 2) ~ '^(outlook|hotmail|live|msn)\.' THEN 'Outlook and Hotmail' WHEN split_part(email, '@', 2) IN ('icloud.com', 'me.com', 'mac.com') THEN 'iCloud' WHEN split_part(email, '@', 2) ~ '^yahoo\.' THEN 'Yahoo' ELSE 'Everyone else' END AS company, count(*) AS n
        FROM public.email_suppressions WHERE created_at > now() - interval '30 days' GROUP BY 1) x)),
    'databaseBytes', pg_database_size(current_database()));
END;
$$;

CREATE FUNCTION public.admin_switches() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
BEGIN
  PERFORM commune_private.admin_actor(ARRAY[]::text[]);
  RETURN (SELECT jsonb_build_object('remind', s.remind_hosts, 'limits', s.enforce_limits, 'pauseFrom', s.pause_from,
    'hosts', (SELECT count(DISTINCT c.created_by) FROM public.communes c)) FROM commune_private.plan_settings s);
END;
$$;

-- p_on turns one switch on or off. Pausing starts a week after it is turned on,
-- so nobody loses a commune the same day, and only once limits are held.
CREATE FUNCTION public.set_admin_switch(p_switch text, p_on boolean, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_actor text := commune_private.admin_actor(ARRAY[]::text[]); v_now commune_private.plan_settings;
BEGIN
  IF p_switch IS NULL OR p_switch NOT IN ('remind', 'limits', 'pause') OR p_on IS NULL OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'Say why' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_now FROM commune_private.plan_settings FOR UPDATE;
  IF v_now.only_row IS NULL THEN RAISE EXCEPTION 'The plan settings are missing' USING ERRCODE = 'P0001'; END IF;
  IF p_switch = 'pause' AND p_on AND NOT (v_now.enforce_limits AND v_now.remind_hosts) THEN
    RAISE EXCEPTION 'Turn on the reminder and the limits first' USING ERRCODE = 'P0001';
  END IF;
  IF p_switch <> 'pause' AND NOT p_on AND v_now.pause_from IS NOT NULL THEN
    RAISE EXCEPTION 'Turn off pausing first' USING ERRCODE = 'P0001';
  END IF;
  UPDATE commune_private.plan_settings SET remind_hosts = CASE WHEN p_switch = 'remind' THEN p_on ELSE remind_hosts END,
    enforce_limits = CASE WHEN p_switch = 'limits' THEN p_on ELSE enforce_limits END,
    pause_from = CASE WHEN p_switch <> 'pause' THEN pause_from WHEN NOT p_on THEN NULL ELSE coalesce(pause_from, now() + interval '7 days') END;
  PERFORM commune_private.admin_note(v_actor, CASE WHEN p_on THEN 'turned_on' ELSE 'turned_off' END, p_switch, p_reason);
END;
$$;

-- How ready each postcode district is for Local: how many communes and people
-- are there, and how many used Commune in the last four weeks.
CREATE FUNCTION public.admin_local() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
BEGIN
  PERFORM commune_private.admin_actor(ARRAY['support', 'viewer']);
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('district', d.district, 'town', d.town, 'communes', d.communes, 'people', d.people, 'active', d.active,
      'state', a.state, 'note', a.note) ORDER BY d.communes DESC), '[]'::jsonb)
    FROM (SELECT p.district, p.town, count(*) AS communes, sum(m.people) AS people,
        count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.commune_events v WHERE v.commune_id = c.id AND v.created_at > now() - interval '28 days')) AS active
      FROM public.communes c JOIN commune_private.commune_places p ON p.commune_id = c.id AND p.district IS NOT NULL
        JOIN LATERAL (SELECT count(*) AS people FROM public.commune_members x WHERE x.commune_id = c.id AND x.active) m ON m.people > 0
      WHERE c.kind <> 'trip' GROUP BY p.district, p.town HAVING count(*) >= 5) d
    LEFT JOIN commune_private.local_areas a ON a.district = d.district);
END;
$$;

CREATE FUNCTION public.set_local_area(p_district text, p_state text, p_note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_actor text := commune_private.admin_actor(ARRAY[]::text[]);
BEGIN
  IF p_district IS NULL OR p_district !~ '^[A-Z]{1,2}[0-9][A-Z0-9]?$' OR p_state IS NULL OR p_state NOT IN ('watching', 'next', 'paused') OR length(coalesce(p_note, '')) > 300 THEN
    RAISE EXCEPTION 'Choose an area' USING ERRCODE = '22023';
  END IF;
  INSERT INTO commune_private.local_areas (district, state, note, changed_by) VALUES (p_district, p_state, btrim(coalesce(p_note, '')), v_actor)
    ON CONFLICT (district) DO UPDATE SET state = excluded.state, note = excluded.note, changed_by = excluded.changed_by, changed_at = now();
  PERFORM commune_private.admin_note(v_actor, 'local_' || p_state, p_district, p_note);
END;
$$;

-- The team --------------------------------------------------------------------------------

-- As 0057, and written to the team's log as well.
CREATE OR REPLACE FUNCTION public.decide_operator(p_operator_id uuid, p_decision text, p_note text, p_expected_version integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_actor text := commune_private.data_api_user_id(); v_operator commune_private.operators; v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_row record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM commune_private.approvers WHERE user_id = v_actor) THEN
    RAISE EXCEPTION 'This page isn''t for your account' USING ERRCODE = '42501';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('approve', 'refuse', 'close') OR length(v_note) > 300 THEN
    RAISE EXCEPTION 'Invalid decision' USING ERRCODE = '22023';
  END IF;
  -- Homes before the operator, as every command about a home does.
  PERFORM 1 FROM commune_private.operator_homes h WHERE h.operator_id = p_operator_id ORDER BY h.id FOR UPDATE;
  SELECT * INTO v_operator FROM commune_private.operators WHERE id = p_operator_id FOR UPDATE;
  IF v_operator.id IS NULL OR v_operator.version IS DISTINCT FROM p_expected_version
    OR v_operator.status <> (CASE WHEN p_decision = 'close' THEN 'approved' ELSE 'checking' END) THEN
    RAISE EXCEPTION 'This changed while you were looking at it. Reload the page.' USING ERRCODE = 'P0001';
  END IF;
  -- Nobody checks a business they work for.
  IF EXISTS (SELECT 1 FROM commune_private.operator_staff s WHERE s.operator_id = p_operator_id AND s.user_id = v_actor AND s.active) THEN
    RAISE EXCEPTION 'You work for this one, so somebody else has to check it' USING ERRCODE = '42501';
  END IF;
  IF p_decision <> 'approve' AND v_note IS NULL THEN
    RAISE EXCEPTION 'Say why, so they know what to do' USING ERRCODE = '22023';
  END IF;
  UPDATE commune_private.operators SET status = CASE p_decision WHEN 'approve' THEN 'approved' WHEN 'refuse' THEN 'refused' ELSE 'closed' END,
    decided_by = v_actor, decided_at = now(), decision_note = v_note, version = version + 1 WHERE id = p_operator_id;
  IF p_decision = 'close' THEN
    UPDATE commune_private.home_tenancies t SET status = 'withdrawn' FROM commune_private.operator_homes h
      WHERE h.id = t.home_id AND h.operator_id = p_operator_id AND t.status = 'invited';
    FOR v_row IN UPDATE commune_private.home_tenancies t SET ends_on = commune_private.month_end(commune_private.uk_today()) FROM commune_private.operator_homes h
      WHERE h.id = t.home_id AND h.operator_id = p_operator_id AND t.status = 'yes' AND t.ends_on IS NULL RETURNING t.commune_id, t.ends_on LOOP
      PERFORM commune_private.notify_home(v_row.commune_id, 'home_ending', format('%s pays until %s.', v_operator.name, to_char(v_row.ends_on, 'FMDD FMMonth')));
    END LOOP;
  END IF;
  PERFORM commune_private.operator_note(p_operator_id, NULL, CASE p_decision WHEN 'approve' THEN 'approved' WHEN 'refuse' THEN 'refused' ELSE 'closed' END);
  PERFORM commune_private.admin_note(v_actor, CASE p_decision WHEN 'approve' THEN 'approved' WHEN 'refuse' THEN 'refused' ELSE 'closed' END, 'landlord:' || p_operator_id, v_note);
  INSERT INTO commune_private.operator_emails (kind, operator_id, user_id, queued_by)
    SELECT 'decided', p_operator_id, s.user_id, v_actor FROM commune_private.operator_staff s WHERE s.operator_id = p_operator_id AND s.active AND s.role = 'owner';
END;
$$;

CREATE FUNCTION public.admin_people() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
BEGIN
  PERFORM commune_private.admin_actor(ARRAY[]::text[]);
  RETURN jsonb_build_object(
    'team', (SELECT jsonb_agg(jsonb_build_object('id', t.user_id, 'name', a.name, 'email', a.email, 'role', t.role, 'addedAt', t.added_at, 'seenAt', t.seen_at,
        'holds', (SELECT count(*) FROM commune_private.admin_work w WHERE w.holder = t.user_id AND w.state <> 'done')) ORDER BY t.added_at)
      FROM commune_private.admin_team t LEFT JOIN LATERAL commune_private.accounts(ARRAY[t.user_id]) a ON true WHERE t.active),
    'invites', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'email', i.email, 'role', i.role, 'expiresAt', i.expires_at) ORDER BY i.created_at), '[]'::jsonb)
      FROM commune_private.admin_invites i WHERE i.status = 'open' AND i.expires_at > now()),
    'log', (SELECT coalesce(jsonb_agg(jsonb_build_object('at', l.at, 'by', commune_private.admin_named('person:' || l.user_id), 'action', l.action, 'subject', commune_private.admin_named(l.subject), 'detail', l.detail) ORDER BY l.id DESC), '[]'::jsonb)
      FROM (SELECT * FROM commune_private.admin_log ORDER BY id DESC LIMIT 200) l));
END;
$$;

CREATE FUNCTION public.invite_admin(p_email text, p_role text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_actor text := commune_private.admin_actor(ARRAY[]::text[]); v_id uuid; v_email text := lower(btrim(coalesce(p_email, '')));
BEGIN
  IF NOT commune_private.is_email(v_email) OR p_role IS NULL OR p_role NOT IN ('owner', 'support', 'checks', 'money', 'viewer') THEN
    RAISE EXCEPTION 'Enter an email address and a role' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM commune_private.admin_team t WHERE t.active AND commune_private.verified_email(t.user_id) = v_email) THEN
    RAISE EXCEPTION 'They''re already on the team' USING ERRCODE = 'P0001';
  END IF;
  UPDATE commune_private.admin_invites SET status = 'withdrawn' WHERE email = v_email AND status = 'open';
  INSERT INTO commune_private.admin_invites (email, role, invited_by) VALUES (v_email, p_role, v_actor) RETURNING id INTO v_id;
  PERFORM commune_private.admin_note(v_actor, 'invited', 'invite:' || v_id, p_role);
END;
$$;

CREATE FUNCTION public.withdraw_admin_invite(p_invite_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_actor text := commune_private.admin_actor(ARRAY[]::text[]);
BEGIN
  UPDATE commune_private.admin_invites SET status = 'withdrawn' WHERE id = p_invite_id AND status = 'open';
  IF NOT FOUND THEN RAISE EXCEPTION 'That invitation is no longer open' USING ERRCODE = 'P0001'; END IF;
  PERFORM commune_private.admin_note(v_actor, 'withdrew', 'invite:' || p_invite_id, NULL);
END;
$$;

-- p_role changes what somebody may do; null takes them off the team, and what
-- they held goes back to nobody. There is always one owner left.
CREATE FUNCTION public.change_admin(p_user_id text, p_role text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE v_actor text := commune_private.admin_actor(ARRAY[]::text[]); v_old text;
BEGIN
  IF p_role IS NOT NULL AND p_role NOT IN ('owner', 'support', 'checks', 'money', 'viewer') THEN RAISE EXCEPTION 'Choose a role' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('commune-admin-team', 0));
  SELECT t.role INTO v_old FROM commune_private.admin_team t WHERE t.user_id = p_user_id AND t.active FOR UPDATE;
  IF v_old IS NULL THEN RAISE EXCEPTION 'They''re no longer on the team' USING ERRCODE = 'P0001'; END IF;
  IF v_old = 'owner' AND p_role IS DISTINCT FROM 'owner' AND (SELECT count(*) FROM commune_private.admin_team t WHERE t.active AND t.role = 'owner') = 1 THEN
    RAISE EXCEPTION 'Commune needs at least one owner' USING ERRCODE = 'P0001';
  END IF;
  UPDATE commune_private.admin_team SET role = coalesce(p_role, role), active = p_role IS NOT NULL WHERE user_id = p_user_id;
  UPDATE commune_private.admin_work w SET holder = NULL, state = 'new', version = version + 1
    WHERE w.holder = p_user_id AND w.state <> 'done' AND (p_role IS NULL OR NOT commune_private.admin_sees_work(p_role, w.kind));
  PERFORM commune_private.admin_note(v_actor, CASE WHEN p_role IS NULL THEN 'removed' ELSE 'changed_role' END, 'person:' || p_user_id, p_role);
END;
$$;

-- Deleting an account ------------------------------------------------------------------------

-- What the tables above keep about somebody who deletes their account, on the
-- team or not.
--   Goes: their place on the team, invitations to their address, and work and
--     notes about them. Work they held goes back to nobody.
--   Stays, with an id that leads to nobody: what they did, in the log and on
--     work, and who they invited.
-- An only owner can go too. Nobody is made an owner in their place, because it
-- can do everything: the next one is added by hand, as the first was.
CREATE FUNCTION commune_private.erase_from_admin(p_user_id text, p_email text) RETURNS void
LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $$
BEGIN
  -- Invitations first, as joining the team takes them.
  DELETE FROM commune_private.admin_invites WHERE email = p_email;
  UPDATE commune_private.admin_invites SET status = 'withdrawn' WHERE invited_by = p_user_id AND status = 'open';
  DELETE FROM commune_private.admin_team WHERE user_id = p_user_id;
  UPDATE commune_private.admin_work SET holder = NULL, state = 'new', version = version + 1 WHERE holder = p_user_id AND state <> 'done';
  DELETE FROM commune_private.admin_work_notes n USING commune_private.admin_work w WHERE w.id = n.work_id AND w.kind = 'person' AND w.subject = p_user_id;
  DELETE FROM commune_private.admin_work WHERE kind = 'person' AND subject = p_user_id;
  -- A landlord closed with its last person may have lost its name just now.
  UPDATE commune_private.admin_work w SET title = CASE w.kind WHEN 'landlord' THEN 'Check ' || o.name ELSE o.name || '''s payment failed' END
    FROM commune_private.operators o WHERE w.kind IN ('landlord', 'payment') AND o.id::text = w.subject AND o.status = 'closed' AND strpos(w.title, o.name) = 0;
END;
$$;

-- As in 0061, with the team's side after the landlord's.
CREATE OR REPLACE FUNCTION public.delete_my_account() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor text := commune_private.data_api_user_id();
  v_email text; v_known boolean; v_commune uuid; v_home record;
  v_erased integer := 0; v_left integer := 0;
BEGIN
  -- The same lock as creating a commune, so neither runs in the middle of the other.
  PERFORM pg_advisory_xact_lock(hashtextextended('commune-create:' || v_actor, 0));
  SELECT lower(a.email) INTO v_email FROM commune_private.accounts(ARRAY[v_actor]) a;
  v_known := FOUND;

  -- Homes before communes, as every command about a home locks them.
  PERFORM commune_private.erase_from_operators(v_actor, v_email);
  PERFORM commune_private.erase_from_admin(v_actor, v_email);

  -- Communes first, in id order, as every other command locks them.
  FOR v_commune IN SELECT co.id FROM public.communes co
      WHERE EXISTS (SELECT 1 FROM public.commune_members m WHERE m.commune_id = co.id AND m.user_id = v_actor)
      ORDER BY co.id FOR UPDATE LOOP
    IF EXISTS (SELECT 1 FROM public.commune_members WHERE commune_id = v_commune AND user_id = v_actor AND active) THEN
      IF NOT EXISTS (SELECT 1 FROM public.commune_members WHERE commune_id = v_commune AND user_id <> v_actor AND active) THEN
        FOR v_home IN UPDATE commune_private.home_tenancies t SET status = 'ended', ended_at = now(), ends_on = coalesce(t.ends_on, commune_private.uk_today())
          FROM commune_private.operator_homes h WHERE h.id = t.home_id AND t.commune_id = v_commune AND commune_private.tenancy_live(t.status, t.ends_on, t.commune_id)
          RETURNING h.id, h.operator_id LOOP
          PERFORM commune_private.operator_note(v_home.operator_id, NULL, 'home_left', v_home.id);
        END LOOP;
        PERFORM commune_private.erase_commune(v_commune);
        v_erased := v_erased + 1;
        CONTINUE;
      END IF;
      PERFORM commune_private.withdraw_member(v_commune, v_actor);
      v_left := v_left + 1;
    END IF;
    PERFORM commune_private.erase_member_name(v_commune, v_actor);
  END LOOP;

  -- Emails that carry their name and are not sent yet do not go out.
  UPDATE public.reminder_email_outbox q SET payload = NULL,
      status = CASE WHEN q.status IN ('pending', 'sending') THEN 'suppressed' ELSE q.status END, updated_at = now()
    FROM public.reminders r WHERE r.id = q.reminder_id AND r.sender_user_id = v_actor;
  DELETE FROM public.invitation_email_deliveries WHERE sender_id = v_actor;

  -- Invitations with their address on, and what others sent only to them.
  DELETE FROM public.commune_invites WHERE accepted_by = v_actor OR lower(email) = v_email;
  DELETE FROM commune_private.invite_addressees WHERE user_id = v_actor;
  DELETE FROM public.reminders WHERE recipient_user_id = v_actor;
  DELETE FROM public.notifications WHERE recipient_user_id = v_actor;

  DELETE FROM public.commune_join_requests WHERE user_id = v_actor;
  DELETE FROM public.commune_join_code_tries WHERE user_id = v_actor;
  DELETE FROM public.announcement_acknowledgements WHERE user_id = v_actor;
  DELETE FROM public.fund_pledge_requests WHERE user_id = v_actor;
  DELETE FROM public.member_pay_links WHERE user_id = v_actor;
  DELETE FROM public.notification_preferences WHERE user_id = v_actor;
  DELETE FROM commune_private.confirmed_phones WHERE user_id = v_actor;
  DELETE FROM commune_private.client_reports WHERE user_id = v_actor;
  DELETE FROM commune_private.host_plans WHERE user_id = v_actor;
  DELETE FROM commune_private.plan_notices WHERE user_id = v_actor;
  DELETE FROM commune_private.store_events WHERE app_user_id = v_actor;

  IF v_known THEN
    PERFORM commune_private.erase_sign_in(v_actor, v_email);
  END IF;
  RETURN jsonb_build_object('alreadyDeleted', NOT v_known, 'communesDeleted', v_erased, 'communesLeft', v_left);
END;
$$;

-- Grants -----------------------------------------------------------------------------------

DO $$
DECLARE v_name text;
BEGIN
  FOR v_name IN SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE (n.nspname = 'commune_private' AND p.proname IN ('keep_admin_log', 'admin_actor', 'admin_note', 'admin_named', 'erase_from_admin', 'place_of', 'read_places', 'find_accounts', 'admin_sees_work'))
      OR (n.nspname = 'public' AND p.proname IN ('admin_me', 'join_admin_team', 'admin_overview', 'admin_watch', 'admin_money', 'admin_find_people', 'admin_person', 'admin_allow_mail',
        'admin_board', 'add_admin_work', 'move_admin_work', 'note_admin_work', 'admin_health', 'admin_switches', 'set_admin_switch', 'admin_local', 'set_local_area',
        'admin_people', 'invite_admin', 'withdraw_admin_invite', 'change_admin', 'delete_my_account')) LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', v_name);
    IF v_name NOT LIKE 'commune_private.%' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', v_name); END IF;
  END LOOP;
END;
$$;

COMMIT;
