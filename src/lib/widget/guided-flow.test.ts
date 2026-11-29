import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GUIDED_FLOW,
  GUIDED_BOT_PROMPT,
  guidedAnswer,
  guidedBack,
  guidedContextFor,
  guidedFlowProblems,
  guidedResume,
  guidedStart,
  normalizeGuidedFlow,
  type GuidedFlow,
  type GuidedMessageLike,
  type GuidedState,
} from './guided-flow';

const flow = DEFAULT_GUIDED_FLOW;

/** Clicks through the default tree, returning the saved answers. */
function walk(labels: string[]) {
  let state: GuidedState | null = guidedStart(flow);
  const saved: Array<{ content: string; meta: NonNullable<ReturnType<typeof guidedAnswer>>['meta'] }> = [];
  for (const label of labels) {
    const r = guidedAnswer(flow, state!, label);
    if (!r) throw new Error(`"${label}" is not offered on ${state?.at}`);
    saved.push({ content: r.content, meta: r.meta });
    state = r.state;
  }
  return { saved, state };
}

const welcome: GuidedMessageLike = { sender_type: 'agent', metadata: { is_welcome: true } };
const asMessages = (saved: ReturnType<typeof walk>['saved']): GuidedMessageLike[] => [
  welcome,
  ...saved.map((s, i) => ({ sender_type: 'visitor', created_at: `2026-11-28T10:00:0${i}Z`, metadata: { guided: s.meta } })),
];

describe('the default tree', () => {
  it('has nothing an owner would be told to fix', () => {
    expect(guidedFlowProblems(flow)).toEqual([]);
    expect(normalizeGuidedFlow(flow)).toEqual(flow);
  });

  it('Not yet → Trading rules → Challenge stage → 2-Step asks for the question before the bot answers', () => {
    const { saved, state } = walk(['Not yet', 'Trading rules', 'Challenge stage', '2-Step']);
    expect(state).toBeNull();
    const last = saved[saved.length - 1].meta;
    expect(last.end).toBe('ask');
    expect(last.prompt).toBe(GUIDED_BOT_PROMPT);
    expect(last.next).toBeNull();
    expect(last.path.map((p) => p.a)).toEqual(['Not yet', 'Trading rules', 'Challenge stage', '2-Step']);
  });

  it('a payment issue asks for the order id, then opens the text box', () => {
    const { saved, state } = walk(['Yes, I have', 'Payment issue', 'A-10482']);
    expect(state).toBeNull();
    const last = saved[saved.length - 1];
    expect(last.content).toBe('Order ID: A-10482');
    expect(last.meta.end).toBe('ask');
    expect(last.meta.prompt).toMatch(/describe what you are facing/);
  });

  it('refuses a button the step does not have, and an empty input', () => {
    const start = guidedStart(flow)!;
    expect(guidedAnswer(flow, start, 'Maybe')).toBeNull();
    const atOrder: GuidedState = { at: 'order_id', path: [], trail: [] };
    expect(guidedAnswer(flow, atOrder, '   ')).toBeNull();
  });
});

describe('Previous step', () => {
  it('goes back one question and takes its answer back', () => {
    const { state } = walk(['Not yet', 'Trading rules']);
    expect(state!.at).toBe('rules_stage');
    const back = guidedBack(state!);
    expect(back.at).toBe('new_topic');
    expect(back.path.map((p) => p.a)).toEqual(['Not yet']);
    expect(guidedBack(guidedStart(flow)!)).toEqual(guidedStart(flow));
  });
});

describe('resuming after a reload', () => {
  it('starts at the first question on a chat with only the greeting', () => {
    expect(guidedResume(flow, [welcome])).toEqual(guidedStart(flow));
  });

  it('picks up at the step after the last answer, with Previous step working', () => {
    const { saved } = walk(['Not yet', 'Trading rules']);
    const state = guidedResume(flow, asMessages(saved))!;
    expect(state.at).toBe('rules_stage');
    expect(guidedBack(state).at).toBe('new_topic');
  });

  it('uses the latest answer after the visitor went back and chose again', () => {
    const first = walk(['Not yet', 'Trading rules']).saved;
    const again = walk(['Yes, I have']).saved;
    const state = guidedResume(flow, asMessages([...first, ...again]))!;
    expect(state.at).toBe('customer_topic');
    expect(state.trail).toEqual(['bought']);
  });

  it('resumes a new chat that has answers but no greeting', () => {
    const { saved } = walk(['Not yet']);
    const state = guidedResume(flow, asMessages(saved).slice(1))!;
    expect(state.at).toBe('new_topic');
  });

  it('never comes back over a real conversation', () => {
    const { saved } = walk(['Not yet', 'Trading rules', 'Challenge stage', '2-Step']);
    expect(guidedResume(flow, asMessages(saved))).toBeNull();
    expect(guidedResume(flow, [welcome, { sender_type: 'visitor', metadata: null }])).toBeNull();
    expect(guidedResume(flow, [welcome, { sender_type: 'ai', metadata: {} }])).toBeNull();
    // No greeting: an old conversation, or one started without the form.
    expect(guidedResume(flow, [])).toBeNull();
    expect(guidedResume({ ...flow, enabled: false }, [welcome])).toBeNull();
  });
});

describe('what the bot is told', () => {
  it('after a general topic, the question the visitor types carries the whole path', () => {
    const { saved } = walk(['Not yet', 'Trading rules', 'Funded stage', 'Flex']);
    const typed = { sender_type: 'visitor', content: 'What is the daily drawdown?', created_at: '2026-11-28T10:01:00Z', metadata: null };
    const ctx = guidedContextFor([...asMessages(saved), typed], typed)!;
    expect(ctx.wantsHuman).toBe(false);
    expect(ctx.text.startsWith('What is the daily drawdown?')).toBe(true);
    expect(ctx.text).toContain('Trading rules');
    expect(ctx.text).toContain('Funded stage');
    expect(ctx.text).toContain('Flex');
  });

  it("the visitor's own words after the flow carry the path as a note", () => {
    const { saved } = walk(['Yes, I have', 'Payment issue', '10482']);
    const typed = { sender_type: 'visitor', content: 'Card charged twice', created_at: '2026-11-28T10:01:00Z', metadata: null };
    const ctx = guidedContextFor([...asMessages(saved), typed], typed)!;
    expect(ctx.text.startsWith('Card charged twice')).toBe(true);
    expect(ctx.text).toContain('Order ID: 10482');
  });

  it('a hand-over leaf asks for a person', () => {
    const custom: GuidedFlow = normalizeGuidedFlow({
      enabled: true,
      start: 'a',
      steps: [{ id: 'a', question: 'Need?', kind: 'choice', options: [{ label: 'A person', then: { end: 'human' } }] }],
    });
    const r = guidedAnswer(custom, guidedStart(custom)!, 'A person')!;
    expect(guidedContextFor([], { sender_type: 'visitor', metadata: { guided: r.meta } })!.wantsHuman).toBe(true);
  });

  it('nothing on a conversation without the flow', () => {
    expect(guidedContextFor([], { sender_type: 'visitor', content: 'hi', metadata: null })).toBeNull();
  });
});

describe('an owner-edited tree', () => {
  it('missing config gets the default tree', () => {
    expect(normalizeGuidedFlow(undefined)).toBe(DEFAULT_GUIDED_FLOW);
  });

  it('a button to a deleted question falls back to the bot', () => {
    const f = normalizeGuidedFlow({
      start: 'a',
      steps: [{ id: 'a', question: 'Q?', options: [{ label: 'Go', then: { step: 'gone' } }] }],
    });
    expect(f.steps[0].options[0].then).toEqual({ end: 'bot' });
  });

  it('drops steps without a question or buttons, duplicate ids and labels', () => {
    const f = normalizeGuidedFlow({
      start: 'x',
      steps: [
        { id: 'x', question: 'Q?', options: [{ label: 'A' }, { label: 'A' }, { label: '' }] },
        { id: 'x', question: 'Again?', options: [{ label: 'B' }] },
        { id: 'y', question: '', options: [{ label: 'C' }] },
        { id: 'z', question: 'Empty?', options: [] },
      ],
    });
    expect(f.steps.map((s) => s.id)).toEqual(['x']);
    expect(f.steps[0].options.map((o) => o.label)).toEqual(['A']);
  });

  it('tells the owner about loops and unreachable questions', () => {
    const f: GuidedFlow = {
      enabled: true,
      start: 'a',
      steps: [
        { id: 'a', question: 'A?', kind: 'choice', options: [{ label: 'to b', then: { step: 'b' } }] },
        { id: 'b', question: 'B?', kind: 'choice', options: [{ label: 'to a', then: { step: 'a' } }] },
        { id: 'c', question: 'C?', kind: 'choice', options: [{ label: 'done', then: { end: 'bot' } }] },
      ],
    };
    const problems = guidedFlowProblems(f).join(' ');
    expect(problems).toMatch(/circle/);
    expect(problems).toMatch(/"C\?"/);
  });
});
