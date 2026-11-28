-- ============================================================================
-- Contacts: keep the email a visitor types in the chat
-- ============================================================================
--
-- The dashboard's Contacts page lists every visitor with an email. Until now
-- a visitor only got one from the pre-chat form; an address typed into the
-- conversation ("my email is ali@gmail.com") stayed in the message and never
-- reached visitors.email, so those people were missing from Contacts and from
-- the inbox's customer details.
--
-- This trigger copies the first address in a visitor's public message onto
-- the visitor, but only when the visitor has none yet: the form's answer (or
-- one an agent set) is never overwritten. It lives in the database so it holds
-- for every writer: the widget, the channel webhooks and the public API.
--
-- Agent, bot and internal messages are ignored, so an address the team or the
-- bot mentions is never taken for the customer's. Any failure is logged and
-- swallowed: saving a contact must never block a customer's message.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.fn_capture_visitor_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email text;
BEGIN
  IF NEW.sender_type IS DISTINCT FROM 'visitor' OR coalesce(NEW.is_internal, false) THEN
    RETURN NEW;
  END IF;

  v_email := lower(substring(coalesce(NEW.content, '') FROM '([A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})'));
  IF v_email IS NULL OR length(v_email) > 254 THEN
    RETURN NEW;
  END IF;

  BEGIN
    UPDATE public.visitors v
       SET email = v_email
      FROM public.conversations c
     WHERE c.id = NEW.conversation_id
       AND v.id = c.visitor_id
       AND nullif(btrim(coalesce(v.email, '')), '') IS NULL;
  EXCEPTION WHEN others THEN
    RAISE WARNING '[Contacts] could not save the visitor email from message %: %', NEW.id, SQLERRM;
  END;

  RETURN NEW;
END;
$$;

-- Only the trigger calls it.
REVOKE ALL ON FUNCTION public.fn_capture_visitor_email() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_capture_visitor_email ON public.messages;
CREATE TRIGGER trg_capture_visitor_email
  AFTER INSERT ON public.messages
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_capture_visitor_email();

-- Backfill: visitors who already typed an address before this migration.
-- The earliest address each visitor wrote wins, as it would have live.
WITH typed AS (
  SELECT DISTINCT ON (c.visitor_id)
         c.visitor_id,
         lower(substring(m.content FROM '([A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})')) AS email
    FROM public.messages m
    JOIN public.conversations c ON c.id = m.conversation_id
   WHERE m.sender_type = 'visitor'
     AND NOT coalesce(m.is_internal, false)
     AND m.content ~ '[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}'
   ORDER BY c.visitor_id, m.created_at
)
UPDATE public.visitors v
   SET email = t.email
  FROM typed t
 WHERE v.id = t.visitor_id
   AND length(t.email) <= 254
   AND nullif(btrim(coalesce(v.email, '')), '') IS NULL;

-- ============================================================================
-- fn_workspace_contacts: the Contacts page, one row per email
-- ============================================================================
--
-- One person often has several visitor rows (another browser, a phone, a
-- cleared cookie) that share an email. The Contacts page shows one contact per
-- address: the newest name, the earliest first visit, the latest last visit,
-- their visits and conversations added up, and their newest conversation to
-- open. Doing this in one query also replaces the page's second round trip.
--
-- SECURITY INVOKER, so the caller's RLS on visitors and conversations still
-- applies; the membership check makes a foreign workspace id return nothing
-- rather than depend on RLS alone. The search is a plain substring match
-- (strpos), so % and _ typed by an agent are not wildcards.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.fn_workspace_contacts(
  p_workspace_id uuid,
  p_search text DEFAULT NULL,
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
  email text,
  name text,
  location text,
  city text,
  country text,
  first_seen timestamptz,
  last_seen timestamptz,
  visits bigint,
  conversations bigint,
  last_conversation_id uuid,
  total bigint
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH v AS (
    SELECT vi.id,
           lower(btrim(vi.email)) AS email_key,
           nullif(btrim(vi.name), '') AS name,
           vi.location,
           vi.ip_location_city,
           vi.ip_location_country,
           coalesce(vi.first_seen, vi.first_seen_at) AS first_seen,
           coalesce(vi.last_seen, vi.last_seen_at) AS last_seen,
           coalesce(vi.visit_count, 0) AS visit_count
      FROM public.visitors vi
     WHERE vi.workspace_id = p_workspace_id
       AND public.fn_is_workspace_member(p_workspace_id)
       AND nullif(btrim(coalesce(vi.email, '')), '') IS NOT NULL
       AND (
         nullif(btrim(coalesce(p_search, '')), '') IS NULL
         OR strpos(lower(coalesce(vi.name, '')), lower(btrim(p_search))) > 0
         OR strpos(lower(vi.email), lower(btrim(p_search))) > 0
       )
  ),
  grouped AS (
    SELECT v.email_key,
           (array_agg(v.name ORDER BY v.last_seen DESC NULLS LAST) FILTER (WHERE v.name IS NOT NULL))[1] AS name,
           (array_agg(v.location ORDER BY v.last_seen DESC NULLS LAST))[1] AS location,
           (array_agg(v.ip_location_city ORDER BY v.last_seen DESC NULLS LAST))[1] AS city,
           (array_agg(v.ip_location_country ORDER BY v.last_seen DESC NULLS LAST))[1] AS country,
           min(v.first_seen) AS first_seen,
           max(v.last_seen) AS last_seen,
           sum(v.visit_count)::bigint AS visits,
           array_agg(v.id) AS visitor_ids
      FROM v
     GROUP BY v.email_key
  ),
  page AS (
    SELECT g.*, count(*) OVER () AS total
      FROM grouped g
     ORDER BY g.last_seen DESC NULLS LAST, g.email_key
     LIMIT greatest(least(coalesce(p_limit, 50), 1000), 1)
    OFFSET greatest(coalesce(p_offset, 0), 0)
  )
  SELECT p.email_key,
         p.name,
         p.location,
         p.city,
         p.country,
         p.first_seen,
         p.last_seen,
         p.visits,
         (SELECT count(*) FROM public.conversations c
           WHERE c.workspace_id = p_workspace_id AND c.visitor_id = ANY (p.visitor_ids)) AS conversations,
         (SELECT c.id FROM public.conversations c
           WHERE c.workspace_id = p_workspace_id AND c.visitor_id = ANY (p.visitor_ids)
           ORDER BY c.updated_at DESC NULLS LAST
           LIMIT 1) AS last_conversation_id,
         p.total
    FROM page p
   ORDER BY p.last_seen DESC NULLS LAST, p.email_key;
$$;

REVOKE ALL ON FUNCTION public.fn_workspace_contacts(uuid, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_workspace_contacts(uuid, text, integer, integer) TO authenticated;
