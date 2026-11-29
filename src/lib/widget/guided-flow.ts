/**
 * The guided question flow: a short run of button questions the widget asks
 * right after the pre-chat form, before the visitor can type ("Have you bought
 * a challenge?" → "Trading rules" → "Challenge stage" → "2-Step").
 *
 * Shared by the widget (widget/src/index.ts), Settings → Chat widget → Guided
 * questions, and the auto-respond route, so all three read the same tree.
 * Stored in workspaces.navbar_trigger_config.guided_flow, which the widget
 * already loads with its config; no new table.
 *
 * Each answer is saved as the visitor's own message (fn_widget_guided_answer)
 * with metadata.guided: the question, the answer, where the flow goes next and
 * the whole path so far. Agents read the path in the inbox, the widget rebuilds
 * the flow after a reload from the last of them, and the bot gets the path as
 * context (guidedContextFor). Client-safe: no imports, no I/O.
 */

/** What happens when a branch ends. */
export type GuidedEndKind =
  /**
   * The bot asks the visitor for their question (GUIDED_BOT_PROMPT), then
   * answers it with the path as context. Saved on the answer as 'ask'.
   */
  | 'bot'
  /** The text box opens with a prompt; the bot answers the next message with the path as context. */
  | 'ask'
  /** The chat goes to the team, with the path. */
  | 'human';

export type GuidedTarget = { step: string } | { end: GuidedEndKind; prompt?: string };

export interface GuidedOption {
  label: string;
  then: GuidedTarget;
}

export interface GuidedStep {
  id: string;
  question: string;
  /** 'choice': a grid of buttons. 'input': one short text answer (an order id). */
  kind: 'choice' | 'input';
  options: GuidedOption[];
  /** Only for 'input'. */
  input?: { label: string; placeholder: string; then: GuidedTarget };
}

export interface GuidedFlow {
  enabled: boolean;
  start: string;
  steps: GuidedStep[];
}

/** One answered question, as stored on the message and shown to the bot. */
export interface GuidedPathEntry {
  /** The step's id, so "Previous step" works after a reload. */
  s: string;
  q: string;
  a: string;
}

/** messages.metadata.guided on an answer the visitor gave in the flow. */
export interface GuidedAnswerMeta {
  step: string;
  question: string;
  /** The step shown next, or null when this answer ended the flow. */
  next: string | null;
  end: GuidedEndKind | null;
  prompt?: string;
  path: GuidedPathEntry[];
}

/** Where the visitor is: on a step, with the answers that led there. */
export interface GuidedState {
  at: string;
  path: GuidedPathEntry[];
  /** The steps visited before `at`, for "Previous step". */
  trail: string[];
}

export const GUIDED_LIMITS = {
  steps: 40,
  options: 8,
  question: 160,
  label: 48,
  prompt: 240,
  placeholder: 60,
  id: 40,
  /** How long an input answer (an order id) may be. */
  inputValue: 80,
  path: 12,
} as const;

/** What the widget says when a "the bot answers" ending opens the text box. */
export const GUIDED_BOT_PROMPT = 'Got it. Now type your question and I will answer it right away.';

const ACCOUNT_TYPES =['2-Step', '1-Step', 'Flex'];
const toBot = (labels: string[]): GuidedOption[] => labels.map((label) => ({ label, then: { end: 'bot' } }));

/**
 * The starting tree for a prop firm. Owners change it in Settings; this is
 * what a workspace that never saved one gets.
 */
export const DEFAULT_GUIDED_FLOW: GuidedFlow = {
  enabled: true,
  start: 'bought',
  steps: [
    {
      id: 'bought',
      question: 'Have you bought a challenge with us?',
      kind: 'choice',
      options: [
        { label: 'Yes, I have', then: { step: 'customer_topic' } },
        { label: 'Not yet', then: { step: 'new_topic' } },
      ],
    },
    {
      id: 'new_topic',
      question: 'What can we help you with?',
      kind: 'choice',
      options: [
        { label: 'Trading rules', then: { step: 'rules_stage' } },
        { label: 'Pricing & plans', then: { step: 'pricing' } },
        { label: 'Payment issue', then: { step: 'order_id' } },
      ],
    },
    {
      id: 'customer_topic',
      question: 'What do you need help with?',
      kind: 'choice',
      options: [
        { label: 'Trading rules', then: { step: 'rules_stage' } },
        { label: 'Payouts', then: { end: 'ask', prompt: 'Tell us about your payout: which account, and what is happening?' } },
        { label: 'Payment issue', then: { step: 'order_id' } },
        { label: 'Account problem', then: { end: 'ask', prompt: 'Tell us your account login and what you are facing.' } },
      ],
    },
    {
      id: 'rules_stage',
      question: 'Which stage are you asking about?',
      kind: 'choice',
      options: [
        { label: 'Challenge stage', then: { step: 'rules_challenge_type' } },
        { label: 'Funded stage', then: { step: 'rules_funded_type' } },
      ],
    },
    { id: 'rules_challenge_type', question: 'Which account type?', kind: 'choice', options: toBot(ACCOUNT_TYPES) },
    { id: 'rules_funded_type', question: 'Which account type?', kind: 'choice', options: toBot(ACCOUNT_TYPES) },
    { id: 'pricing', question: 'Which account type are you interested in?', kind: 'choice', options: toBot(ACCOUNT_TYPES) },
    {
      id: 'order_id',
      question: 'What is your order ID?',
      kind: 'input',
      options: [],
      input: {
        label: 'Order ID',
        placeholder: 'e.g. 10482',
        then: { end: 'ask', prompt: 'Thanks. Now describe what you are facing with this payment.' },
      },
    },
  ],
};

const END_KINDS: GuidedEndKind[] = ['bot', 'ask', 'human'];

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

function cleanTarget(raw: unknown): GuidedTarget | null {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const step = text(r.step, GUIDED_LIMITS.id);
  if (step) return { step };
  if (END_KINDS.includes(r.end as GuidedEndKind)) {
    const prompt = text(r.prompt, GUIDED_LIMITS.prompt);
    return prompt ? { end: r.end as GuidedEndKind, prompt } : { end: r.end as GuidedEndKind };
  }
  return null;
}

/**
 * Fills in defaults and drops anything malformed (it comes from JSON that an
 * owner edited). A target naming a missing step becomes "the bot answers", so
 * a half-edited tree never leaves a visitor stuck on a dead button.
 */
export function normalizeGuidedFlow(raw: unknown): GuidedFlow {
  if (!raw || typeof raw !== 'object') return DEFAULT_GUIDED_FLOW;
  const r = raw as Record<string, unknown>;
  const seen = new Set<string>();
  const steps: GuidedStep[] = [];
  for (const s of Array.isArray(r.steps) ? r.steps.slice(0, GUIDED_LIMITS.steps) : []) {
    const o = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
    const id = text(o.id, GUIDED_LIMITS.id);
    const question = text(o.question, GUIDED_LIMITS.question);
    if (!id || !question || seen.has(id)) continue;
    seen.add(id);
    if (o.kind === 'input') {
      const i = (o.input && typeof o.input === 'object' ? o.input : {}) as Record<string, unknown>;
      steps.push({
        id,
        question,
        kind: 'input',
        options: [],
        input: {
          label: text(i.label, GUIDED_LIMITS.label) || 'Answer',
          placeholder: text(i.placeholder, GUIDED_LIMITS.placeholder),
          then: cleanTarget(i.then) ?? { end: 'bot' },
        },
      });
      continue;
    }
    const options: GuidedOption[] = [];
    for (const opt of Array.isArray(o.options) ? o.options : []) {
      const p = (opt && typeof opt === 'object' ? opt : {}) as Record<string, unknown>;
      const label = text(p.label, GUIDED_LIMITS.label);
      if (!label || options.some((x) => x.label === label)) continue;
      options.push({ label, then: cleanTarget(p.then) ?? { end: 'bot' } });
      if (options.length >= GUIDED_LIMITS.options) break;
    }
    if (options.length) steps.push({ id, question, kind: 'choice', options });
  }

  const ids = new Set(steps.map((s) => s.id));
  const fix = (t: GuidedTarget): GuidedTarget => ('step' in t && !ids.has(t.step) ? { end: 'bot' } : t);
  for (const s of steps) {
    s.options = s.options.map((o) => ({ ...o, then: fix(o.then) }));
    if (s.input) s.input = { ...s.input, then: fix(s.input.then) };
  }
  const start = text(r.start, GUIDED_LIMITS.id);
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : DEFAULT_GUIDED_FLOW.enabled,
    start: ids.has(start) ? start : steps[0]?.id ?? '',
    steps,
  };
}

/** True when the flow has something to ask. */
export function guidedFlowRuns(flow: GuidedFlow): boolean {
  return flow.enabled && flow.steps.some((s) => s.id === flow.start);
}

/**
 * Problems an owner should fix before saving, in plain words for the
 * settings screen. normalizeGuidedFlow repairs what it can; these are the
 * things it would repair silently (or a loop it cannot).
 */
export function guidedFlowProblems(flow: GuidedFlow): string[] {
  const problems: string[] = [];
  const byId = new Map(flow.steps.map((s) => [s.id, s]));
  if (flow.enabled && !byId.has(flow.start)) problems.push('Choose the first question.');
  const targetsOf = (s: GuidedStep) => (s.kind === 'input' ? (s.input ? [s.input.then] : []) : s.options.map((o) => o.then));
  for (const s of flow.steps) {
    if (!s.question.trim()) problems.push(`A question is empty (${s.id}).`);
    if (s.kind === 'choice' && s.options.length === 0) problems.push(`"${s.question}" has no buttons.`);
    if (s.kind === 'choice' && s.options.some((o) => !o.label.trim())) problems.push(`"${s.question}" has a button without a label.`);
    for (const t of targetsOf(s)) {
      if ('step' in t && !byId.has(t.step)) problems.push(`A button on "${s.question}" leads to a question that no longer exists.`);
      if ('step' in t && t.step === s.id) problems.push(`A button on "${s.question}" leads back to the same question.`);
    }
  }
  // A path that can come back to a question it already asked never ends.
  const visiting = new Set<string>();
  const done = new Set<string>();
  let loop = false;
  const walk = (id: string) => {
    if (loop || done.has(id)) return;
    if (visiting.has(id)) {
      loop = true;
      return;
    }
    const s = byId.get(id);
    if (!s) return;
    visiting.add(id);
    for (const t of targetsOf(s)) if ('step' in t) walk(t.step);
    visiting.delete(id);
    done.add(id);
  };
  for (const s of flow.steps) walk(s.id);
  if (loop) problems.push('Some buttons lead in a circle, so the questions would never end.');
  const reachable = new Set<string>();
  const reach = (id: string) => {
    if (reachable.has(id) || !byId.has(id)) return;
    reachable.add(id);
    for (const t of targetsOf(byId.get(id)!)) if ('step' in t) reach(t.step);
  };
  reach(flow.start);
  const orphans = flow.steps.filter((s) => !reachable.has(s.id));
  if (orphans.length) problems.push(`No button leads to: ${orphans.map((s) => `"${s.question}"`).join(', ')}.`);
  return Array.from(new Set(problems));
}

export function guidedStep(flow: GuidedFlow, id: string): GuidedStep | undefined {
  return flow.steps.find((s) => s.id === id);
}

export function guidedStart(flow: GuidedFlow): GuidedState | null {
  return guidedFlowRuns(flow) ? { at: flow.start, path: [], trail: [] } : null;
}

/**
 * The visitor picked a button (or, on an input step, typed a value): the
 * message to save, its metadata, and where the flow is now (null once it
 * ended). Returns null for an answer the step does not offer.
 */
export function guidedAnswer(
  flow: GuidedFlow,
  state: GuidedState,
  answer: string,
): { content: string; meta: GuidedAnswerMeta; state: GuidedState | null } | null {
  const step = guidedStep(flow, state.at);
  if (!step) return null;
  let content: string;
  let then: GuidedTarget;
  if (step.kind === 'input') {
    const value = text(answer, GUIDED_LIMITS.inputValue);
    if (!value || !step.input) return null;
    content = `${step.input.label}: ${value}`;
    then = step.input.then;
  } else {
    const option = step.options.find((o) => o.label === answer);
    if (!option) return null;
    content = option.label;
    then = option.then;
  }
  const path = [...state.path, { s: step.id, q: step.question, a: content }].slice(-GUIDED_LIMITS.path);
  const next = 'step' in then && guidedStep(flow, then.step) ? then.step : null;
  let end: GuidedEndKind | null = next ? null : 'end' in then ? then.end : 'bot';
  let prompt = end && 'end' in then ? then.prompt : undefined;
  // A path ending on a general topic ("Trading rules › 1-Step") is not a
  // question yet: answering it straight away gave a generic reply nobody
  // asked for. So "the bot answers" first asks the visitor what they want to
  // know, and the bot answers that, with the path as context.
  if (end === 'bot') {
    end = 'ask';
    prompt = prompt || GUIDED_BOT_PROMPT;
  }
  const meta: GuidedAnswerMeta = { step: step.id, question: step.question, next, end, path };
  if (end && prompt) meta.prompt = prompt;
  return { content, meta, state: next ? { at: next, path, trail: [...state.trail, step.id] } : null };
}

/** "Previous step": the question before this one, with its answer taken back. */
export function guidedBack(state: GuidedState): GuidedState {
  if (!state.trail.length) return state;
  return { at: state.trail[state.trail.length - 1], path: state.path.slice(0, -1), trail: state.trail.slice(0, -1) };
}

/** The bits of a message the flow reads; the widget's and the route's rows both fit. */
export interface GuidedMessageLike {
  sender_type: string;
  created_at?: string;
  is_internal?: boolean | null;
  metadata?: Record<string, unknown> | null;
  pending?: boolean;
}

export function guidedMetaOf(m: GuidedMessageLike | null | undefined): GuidedAnswerMeta | null {
  const g = m?.metadata?.guided as GuidedAnswerMeta | undefined;
  if (!g || typeof g !== 'object' || typeof g.question !== 'string' || !Array.isArray(g.path)) return null;
  return g;
}

/**
 * Where to pick the flow up when the widget loads a conversation: at the
 * first question on a chat that has only the greeting, or at the step after
 * the last answer. A new chat started from the widget has no greeting: its
 * first stored message is already an answer. Null once the visitor has typed
 * anything of their own, a person or the bot has written, or the flow ended:
 * the flow never comes back over a real conversation.
 */
export function guidedResume(flow: GuidedFlow, messages: GuidedMessageLike[]): GuidedState | null {
  if (!guidedFlowRuns(flow)) return null;
  const real = messages.filter((m) => !m.is_internal && !(m.metadata as { system_event?: unknown } | null)?.system_event);
  if (!real.some((m) => m.metadata?.is_welcome || guidedMetaOf(m))) return null;
  if (real.some((m) => m.sender_type !== 'visitor' && !m.metadata?.is_welcome)) return null;
  const visitor = real.filter((m) => m.sender_type === 'visitor');
  if (visitor.some((m) => !guidedMetaOf(m))) return null;
  const last = guidedMetaOf(visitor[visitor.length - 1]);
  if (!last) return guidedStart(flow);
  if (!last.next || !guidedStep(flow, last.next)) return null;
  // A step the owner has since removed is dropped, so "Previous step" still
  // lands on a real question.
  const trail = last.path.map((p) => p.s).filter((id) => typeof id === 'string' && Boolean(guidedStep(flow, id)));
  return { at: last.next, path: last.path, trail };
}

/** "Trading rules › Challenge stage › 2-Step", for the bot and the inbox. */
export function guidedPathText(path: GuidedPathEntry[]): string {
  return path.map((p) => `${p.q} ${p.a}`).join(' › ');
}

/**
 * What the bot is told about the flow, for the visitor message it is
 * answering:
 * - the message ended the flow (a 'bot' or 'human' leaf): the path is the
 *   question itself;
 * - the visitor wrote after the flow: their words, with the path as a note,
 *   like the screenshot note in messageWithImage.
 * Null when the conversation had no flow.
 */
export function guidedContextFor(
  messages: GuidedMessageLike[],
  target: GuidedMessageLike & { content?: string | null },
): { text: string; wantsHuman: boolean } | null {
  const own = guidedMetaOf(target);
  if (own) {
    const chosen = guidedPathText(own.path);
    if (own.end === 'human') {
      return { text: `I would like to talk to a person. What I chose in the chat menu: ${chosen}`, wantsHuman: true };
    }
    return { text: `What I chose in the chat menu: ${chosen}. Please help me with this.`, wantsHuman: false };
  }
  const at = target.created_at ? Date.parse(target.created_at) : Infinity;
  let latest: GuidedAnswerMeta | null = null;
  for (const m of messages) {
    const g = m.sender_type === 'visitor' ? guidedMetaOf(m) : null;
    if (g && (!m.created_at || Date.parse(m.created_at) <= at)) latest = g;
  }
  if (!latest) return null;
  const words = (target.content || '').trim();
  return { text: `${words}\n\n[Chosen in the chat menu before writing: ${guidedPathText(latest.path)}]`, wantsHuman: false };
}
