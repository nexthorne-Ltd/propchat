-- Agents only heard about a new customer message while the dashboard was open
-- in a tab: the realtime subscription plays a sound and updates the list, and
-- that is all. On a phone the browser freezes a background tab within
-- minutes, so the installed app (the PWA) told nobody anything once it was
-- closed. public/sw.js already had a 'push' handler, but nothing ever
-- subscribed a device or sent a push.
--
-- This adds Web Push:
--
-- 1. agent_push_subscriptions: one row per device (browser or installed app)
--    an agent turned notifications on for. The endpoint is unique, so the same
--    device signing in to another workspace moves its row rather than getting
--    two. Each agent manages only their own rows; the sender reads them with
--    the service role. Two kinds: 'web' (a browser's Web Push endpoint and
--    keys) and 'expo' (the Android app in mobile/, which runs the dashboard in
--    a WebView that cannot receive Web Push; its endpoint is an Expo push
--    token and it has no keys).
--
-- 2. trg_request_agent_push: every public visitor message, from any writer
--    (widget, channel webhooks, email, API), asks the app to decide who to
--    notify, through pg_net, the same way fn_request_ai_reply asks for the
--    bot's reply. The call carries the cron secret, so the route can trust
--    it. It is skipped when nobody in the workspace has a device subscribed,
--    and any failure is logged and swallowed: a notification must never
--    block a customer's message.

CREATE EXTENSION IF NOT EXISTS pg_net;

CREATE TABLE IF NOT EXISTS public.agent_push_subscriptions (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id         UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id     UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  kind             TEXT NOT NULL DEFAULT 'web',
  endpoint         TEXT NOT NULL,
  p256dh           TEXT,
  auth             TEXT,
  user_agent       TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_success_at  TIMESTAMPTZ,
  failure_count    INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT agent_push_endpoint_length CHECK (length(endpoint) <= 2048),
  CONSTRAINT agent_push_kind_shape CHECK (
    (kind = 'web' AND endpoint LIKE 'https://%' AND p256dh IS NOT NULL AND auth IS NOT NULL)
    OR (kind = 'expo' AND endpoint ~ '^Expo(nent)?PushToken\[[^]]+\]$')
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS agent_push_subscriptions_endpoint_key
  ON public.agent_push_subscriptions (endpoint);
CREATE INDEX IF NOT EXISTS agent_push_subscriptions_workspace_idx
  ON public.agent_push_subscriptions (workspace_id, agent_id);

ALTER TABLE public.agent_push_subscriptions ENABLE ROW LEVEL SECURITY;

-- Your own devices, and only while you are an active member of the workspace.
DROP POLICY IF EXISTS agent_push_select_own ON public.agent_push_subscriptions;
CREATE POLICY agent_push_select_own ON public.agent_push_subscriptions
  FOR SELECT TO authenticated
  USING (agent_id = auth.uid());

DROP POLICY IF EXISTS agent_push_insert_own ON public.agent_push_subscriptions;
CREATE POLICY agent_push_insert_own ON public.agent_push_subscriptions
  FOR INSERT TO authenticated
  WITH CHECK (agent_id = auth.uid() AND public.fn_workspace_role(workspace_id) IS NOT NULL);

DROP POLICY IF EXISTS agent_push_update_own ON public.agent_push_subscriptions;
CREATE POLICY agent_push_update_own ON public.agent_push_subscriptions
  FOR UPDATE TO authenticated
  USING (agent_id = auth.uid())
  WITH CHECK (agent_id = auth.uid() AND public.fn_workspace_role(workspace_id) IS NOT NULL);

DROP POLICY IF EXISTS agent_push_delete_own ON public.agent_push_subscriptions;
CREATE POLICY agent_push_delete_own ON public.agent_push_subscriptions
  FOR DELETE TO authenticated
  USING (agent_id = auth.uid());

REVOKE ALL ON public.agent_push_subscriptions FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.agent_push_subscriptions TO authenticated;
GRANT ALL ON public.agent_push_subscriptions TO service_role;

-- A device that moves to another account (shared phone, sign out and in as
-- someone else) is claimed by the new agent. The old owner's row is not
-- theirs to update under RLS, so the claim goes through this function, which
-- only ever writes the caller's own id.
CREATE OR REPLACE FUNCTION public.fn_save_push_subscription(
  p_workspace_id UUID,
  p_endpoint TEXT,
  p_p256dh TEXT,
  p_auth TEXT,
  p_user_agent TEXT,
  p_kind TEXT DEFAULT 'web'
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.fn_workspace_role(p_workspace_id) IS NULL THEN
    RAISE EXCEPTION 'Not a member of this workspace' USING ERRCODE = '42501';
  END IF;
  IF p_kind NOT IN ('web', 'expo') THEN
    RAISE EXCEPTION 'Unknown device kind' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.agent_push_subscriptions (agent_id, workspace_id, kind, endpoint, p256dh, auth, user_agent)
  VALUES (auth.uid(), p_workspace_id, p_kind, p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300))
  ON CONFLICT (endpoint) DO UPDATE
    SET agent_id = auth.uid(),
        workspace_id = p_workspace_id,
        kind = EXCLUDED.kind,
        p256dh = EXCLUDED.p256dh,
        auth = EXCLUDED.auth,
        user_agent = EXCLUDED.user_agent,
        failure_count = 0;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_save_push_subscription(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_save_push_subscription(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_request_agent_push()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_url TEXT;
  v_secret TEXT;
  v_workspace UUID;
BEGIN
  SELECT workspace_id INTO v_workspace FROM public.conversations WHERE id = NEW.conversation_id;
  IF v_workspace IS NULL THEN
    RETURN NEW;
  END IF;
  -- Nobody has a device to tell: don't call the app at all.
  IF NOT EXISTS (SELECT 1 FROM public.agent_push_subscriptions WHERE workspace_id = v_workspace) THEN
    RETURN NEW;
  END IF;

  SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name = 'zentry_app_url' LIMIT 1;
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'zentry_cron_secret' LIMIT 1;
  IF coalesce(v_url, '') = '' OR coalesce(v_secret, '') = '' THEN
    RAISE LOG 'fn_request_agent_push: vault secrets zentry_app_url / zentry_cron_secret are not set';
    RETURN NEW;
  END IF;

  PERFORM net.http_post(
    url := rtrim(v_url, '/') || '/api/push/dispatch',
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret, 'Content-Type', 'application/json'),
    body := jsonb_build_object('message_id', NEW.id),
    timeout_milliseconds := 20000
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE LOG 'fn_request_agent_push failed for message %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_request_agent_push() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_request_agent_push ON public.messages;
CREATE TRIGGER trg_request_agent_push
  AFTER INSERT ON public.messages
  FOR EACH ROW
  WHEN (NEW.sender_type = 'visitor' AND NOT coalesce(NEW.is_internal, false))
  EXECUTE FUNCTION public.fn_request_agent_push();
