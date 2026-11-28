-- ============================================================================
-- Migration: 20261128090000_widget_guided_flow.sql
-- Description: Save the widget's guided question answers as visitor messages.
--
-- After the pre-chat form the widget asks a few button questions ("Have you
-- bought a challenge?" → "Trading rules" → "Challenge stage" → "2-Step"),
-- configured in Settings and stored in navbar_trigger_config.guided_flow
-- (src/lib/widget/guided-flow.ts). Each answer has to be a real visitor
-- message, so agents see the path in the inbox, and it has to carry the
-- question and the path in metadata.guided, so the widget can pick the flow
-- up after a reload and the bot can be told what was chosen.
-- fn_widget_send_message stores no metadata, and the widget has no table
-- access (H-3), hence fn_widget_guided_answer.
--
-- The answers are ordinary visitor messages for every other rule: they count
-- against the same rate limit, and trg_request_ai_reply asks the bot about
-- each one. The auto-respond route answers only the one that ends the flow
-- (metadata.guided.end 'bot' or 'human') and stays quiet on the rest.
--
-- The ticket's subject is the first customer line, which here is a button
-- ("Not yet"). When the flow ends, a subject still equal to that first
-- answer becomes the chosen path ("Not yet › Trading rules › 2-Step").
-- ============================================================================

-- The widget's view of a message, now with metadata.guided (the visitor's own
-- answers and the questions they answered; nothing the visitor did not send).
CREATE OR REPLACE FUNCTION public.fn_widget_message_json(p_message public.messages)
RETURNS JSONB
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH m AS (SELECT to_jsonb(p_message) AS j),
       a AS (
         SELECT ag.name, ag.avatar_url
           FROM public.agents ag
          WHERE p_message.sender_type = 'agent'
            AND ag.id = p_message.sender_id
          LIMIT 1
       )
  SELECT jsonb_build_object(
    'id', j -> 'id',
    'conversation_id', j -> 'conversation_id',
    'sender_type', j -> 'sender_type',
    'content', j -> 'content',
    'attachment_url', j -> 'attachment_url',
    'created_at', j -> 'created_at',
    'delivered_at', j -> 'delivered_at',
    'read_at', j -> 'read_at',
    'reply_to_message_id', j -> 'reply_to_message_id',
    'metadata', jsonb_strip_nulls(jsonb_build_object(
      'system_event', j #> '{metadata,system_event}',
      'is_edited', j #> '{metadata,is_edited}',
      'is_welcome', j #> '{metadata,is_welcome}',
      'translated_text', j #> '{metadata,translated_text}',
      'quick_replies', j #> '{metadata,quick_replies}',
      'handover', j #> '{metadata,handover}',
      'assigned_agent_id', j #> '{metadata,assigned_agent_id}',
      'assigned_agent_name', j #> '{metadata,assigned_agent_name}',
      'assigned_agent_avatar', j #> '{metadata,assigned_agent_avatar}',
      'sender_name', coalesce(j #> '{metadata,sender_name}', to_jsonb((SELECT name FROM a))),
      'sender_avatar', coalesce(j #> '{metadata,sender_avatar}', to_jsonb((SELECT avatar_url FROM a))),
      'guided', CASE WHEN p_message.sender_type = 'visitor' THEN j #> '{metadata,guided}' END,
      'translation', CASE WHEN j #> '{metadata,translation,translated_text}' IS NULL THEN NULL
                          ELSE jsonb_build_object('translated_text', j #> '{metadata,translation,translated_text}') END
    ))
  )
  FROM m
$$;

REVOKE EXECUTE ON FUNCTION public.fn_widget_message_json(public.messages) FROM PUBLIC, anon, authenticated;

-- One answer in the guided flow. p_guided is the widget's GuidedAnswerMeta;
-- it is the visitor's own description of what they clicked, stored as such,
-- so only its shape and size are checked here.
CREATE OR REPLACE FUNCTION public.fn_widget_guided_answer(
  p_visitor_id UUID,
  p_token TEXT,
  p_conversation_id UUID,
  p_content TEXT,
  p_guided JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_conv public.conversations;
  v_content TEXT := btrim(coalesce(p_content, ''));
  v_msg public.messages;
  v_first TEXT;
  v_subject TEXT;
  v_prev TEXT;
BEGIN
  PERFORM public.fn_widget_auth(p_visitor_id, p_token);
  v_conv := public.fn_widget_conversation(p_visitor_id, p_conversation_id);

  IF NOT public.fn_rate_limit('visitor_msg_m:' || p_visitor_id::text, 20, 60)
     OR NOT public.fn_rate_limit('visitor_msg_d:' || p_visitor_id::text, 300, 86400) THEN
    RAISE EXCEPTION 'rate_limited' USING ERRCODE = 'P0001';
  END IF;

  IF v_content = '' THEN
    RAISE EXCEPTION 'message_empty' USING ERRCODE = '22023';
  END IF;
  IF length(v_content) > 200 THEN
    RAISE EXCEPTION 'message_too_long' USING ERRCODE = '22001';
  END IF;
  IF p_guided IS NULL
     OR jsonb_typeof(p_guided) <> 'object'
     OR jsonb_typeof(p_guided -> 'question') IS DISTINCT FROM 'string'
     OR jsonb_typeof(p_guided -> 'path') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_guided -> 'path') > 12
     OR octet_length(p_guided::text) > 8000 THEN
    RAISE EXCEPTION 'guided_invalid' USING ERRCODE = '22023';
  END IF;

  IF v_conv.status <> 'open' THEN
    BEGIN
      UPDATE public.conversations
         SET status = 'open', closed_at = NULL, snoozed_until = NULL, updated_at = now()
       WHERE id = v_conv.id;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  INSERT INTO public.messages (conversation_id, sender_type, content, is_internal, metadata, created_at)
  VALUES (v_conv.id, 'visitor', v_content, false, jsonb_build_object('guided', p_guided), clock_timestamp())
  RETURNING * INTO v_msg;

  -- The flow ended: a ticket still named after the first button gets the
  -- path as its subject. Never blocks the answer.
  IF coalesce(p_guided ->> 'end', '') <> '' THEN
    BEGIN
      SELECT left(btrim(split_part(m.content, E'\n', 1)), 120) INTO v_first
        FROM public.messages m
       WHERE m.conversation_id = v_conv.id
         AND m.sender_type = 'visitor'
         AND m.metadata ? 'guided'
       ORDER BY m.created_at
       LIMIT 1;
      SELECT left(string_agg(e ->> 'a', ' › ' ORDER BY ord), 120) INTO v_subject
        FROM jsonb_array_elements(p_guided -> 'path') WITH ORDINALITY AS x(e, ord);
      IF coalesce(v_subject, '') <> '' AND v_first IS NOT NULL THEN
        v_prev := public.fn_ticket_set_actor('customer', NULL);
        UPDATE public.tickets t
           SET subject = v_subject
          FROM public.conversations c
         WHERE c.id = v_conv.id
           AND t.id = c.current_ticket_id
           AND t.subject = v_first;
        PERFORM public.fn_ticket_restore_actor(v_prev);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE LOG 'fn_widget_guided_answer: subject not updated for %: %', v_conv.id, SQLERRM;
    END;
  END IF;

  RETURN public.fn_widget_message_json(v_msg);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_widget_guided_answer(UUID, TEXT, UUID, TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_widget_guided_answer(UUID, TEXT, UUID, TEXT, JSONB) TO anon, authenticated, service_role;
