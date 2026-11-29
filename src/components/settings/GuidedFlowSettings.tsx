'use client';

import React, { useMemo, useState, useSyncExternalStore } from 'react';
import { ArrowDown, ArrowUp, ExternalLink, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Field, Input, Select } from '@/components/ui/Input';
import { useToast } from '@/components/ui/Toast';
import { cn } from '@/lib/utils';
import type { Workspace } from '@/types/database';
import { SaveBar, SettingsCard, useReportDirty } from './parts';
import { updateGuidedFlowAction } from '@/app/actions/admin';
import { errorMessage } from '@/lib/errors/user-error';
import {
  DEFAULT_GUIDED_FLOW,
  GUIDED_LIMITS,
  guidedAnswer,
  guidedBack,
  guidedFlowProblems,
  guidedStart,
  guidedStep,
  normalizeGuidedFlow,
  type GuidedFlow,
  type GuidedState,
  type GuidedStep,
  type GuidedTarget,
} from '@/lib/widget/guided-flow';

/** A target as one <select> value: "step:<id>" or "end:<kind>". */
const targetValue = (t: GuidedTarget) => ('step' in t ? `step:${t.step}` : `end:${t.end}`);

function targetFrom(value: string, previous: GuidedTarget): GuidedTarget {
  const [kind, rest] = [value.slice(0, value.indexOf(':')), value.slice(value.indexOf(':') + 1)];
  if (kind === 'step') return { step: rest };
  const end = rest as 'bot' | 'ask' | 'human';
  const prompt = 'end' in previous && previous.prompt ? previous.prompt : end === 'ask' ? 'Tell us a little more and we will help.' : undefined;
  return end === 'ask' && prompt ? { end, prompt } : { end };
}

const newId = () => `q${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

/**
 * Settings → Chat widget → Guided questions: the button questions the widget
 * asks right after the pre-chat form, before the visitor can type. Each
 * button leads to another question or ends the flow: the bot answers with
 * the chosen path, the text box opens with a prompt, or the chat goes to the
 * team. The tree is src/lib/widget/guided-flow.ts data, saved in
 * navbar_trigger_config.guided_flow.
 */
export function GuidedFlowSettings({ workspace, onWorkspaceUpdated }: { workspace: Workspace; onWorkspaceUpdated?: (w: Workspace) => void }) {
  const toast = useToast();
  const saved = useMemo(
    () => normalizeGuidedFlow((workspace.navbar_trigger_config as { guided_flow?: unknown } | null)?.guided_flow),
    [workspace]
  );
  const [flow, setFlow] = useState<GuidedFlow>(saved);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dirty = JSON.stringify(flow) !== JSON.stringify(saved);
  useReportDirty(dirty);
  const problems = useMemo(() => guidedFlowProblems(flow), [flow]);

  const edit = (next: GuidedFlow) => {
    setFlow(next);
    setJustSaved(false);
    setError(null);
  };
  const editStep = (id: string, patch: (s: GuidedStep) => GuidedStep) =>
    edit({ ...flow, steps: flow.steps.map((s) => (s.id === id ? patch(s) : s)) });

  async function save() {
    if (flow.enabled && problems.length) {
      setError(problems[0]);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await updateGuidedFlowAction(workspace.id, flow);
      onWorkspaceUpdated?.(res.workspace);
      setFlow(res.flow);
      setJustSaved(true);
      toast.success('Guided questions saved. The widget uses them on the next page load.');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  function addStep() {
    if (flow.steps.length >= GUIDED_LIMITS.steps) return;
    const step: GuidedStep = { id: newId(), question: 'New question?', kind: 'choice', options: [{ label: 'Option', then: { end: 'bot' } }] };
    edit({ ...flow, steps: [...flow.steps, step], start: flow.start || step.id });
  }

  function removeStep(id: string) {
    // Buttons that led to it now let the bot answer, so nothing dangles.
    const fix = (t: GuidedTarget): GuidedTarget => ('step' in t && t.step === id ? { end: 'bot' } : t);
    const steps = flow.steps
      .filter((s) => s.id !== id)
      .map((s) => ({ ...s, options: s.options.map((o) => ({ ...o, then: fix(o.then) })), input: s.input && { ...s.input, then: fix(s.input.then) } }));
    edit({ ...flow, steps, start: flow.start === id ? steps[0]?.id ?? '' : flow.start });
  }

  function moveStep(id: string, by: -1 | 1) {
    const i = flow.steps.findIndex((s) => s.id === id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= flow.steps.length) return;
    const steps = [...flow.steps];
    [steps[i], steps[j]] = [steps[j], steps[i]];
    edit({ ...flow, steps });
  }

  const targetSelect = (stepId: string, target: GuidedTarget, onChange: (t: GuidedTarget) => void, label: string) => (
    <Select aria-label={label} value={targetValue(target)} disabled={!flow.enabled} onChange={(e) => onChange(targetFrom(e.target.value, target))}>
      <optgroup label="Ask next">
        {flow.steps
          .filter((s) => s.id !== stepId)
          .map((s) => (
            <option key={s.id} value={`step:${s.id}`}>
              {s.question || '(no question yet)'}
            </option>
          ))}
      </optgroup>
      <optgroup label="Finish">
        <option value="end:bot">The bot asks for the question, then answers it</option>
        <option value="end:ask">Open the text box with a prompt</option>
        <option value="end:human">Hand the chat to the team</option>
      </optgroup>
    </Select>
  );

  const promptInput = (target: GuidedTarget, onChange: (t: GuidedTarget) => void) =>
    'end' in target && target.end === 'ask' ? (
      <Input
        aria-label="Prompt shown above the text box"
        value={target.prompt ?? ''}
        maxLength={GUIDED_LIMITS.prompt}
        disabled={!flow.enabled}
        placeholder="What the bot says before the visitor types"
        onChange={(e) => onChange({ end: 'ask', prompt: e.target.value })}
      />
    ) : null;

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4 min-w-0">
          <SettingsCard
            title="Guided questions"
            description="After the pre-chat form, the widget asks these one at a time with buttons. Every answer appears in the inbox, and the bot gets the whole path with the visitor's question."
          >
            <div className="space-y-4">
              <label className="flex items-center gap-2 text-ui text-ink">
                <input
                  type="checkbox"
                  className="accent-[var(--ds-accent)]"
                  checked={flow.enabled}
                  onChange={(e) => edit({ ...flow, enabled: e.target.checked })}
                />
                Ask guided questions before the chat
              </label>
              <div className={cn('grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] items-end', !flow.enabled && 'opacity-60')}>
                <Field label="First question">
                  <Select value={flow.start} disabled={!flow.enabled} onChange={(e) => edit({ ...flow, start: e.target.value })}>
                    {flow.steps.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.question || '(no question yet)'}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!flow.enabled}
                  onClick={() => edit({ ...DEFAULT_GUIDED_FLOW, enabled: flow.enabled })}
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  Use the starting questions
                </Button>
              </div>
              {flow.enabled && problems.length > 0 && (
                <ul className="space-y-1 text-xs text-warn" aria-live="polite">
                  {problems.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              )}
            </div>
          </SettingsCard>

          {flow.steps.length === 0 ? (
            <SettingsCard>
              <p className="text-ui text-ink-2">No questions yet. Add one, or use the starting questions.</p>
            </SettingsCard>
          ) : (
            flow.steps.map((step, index) => (
              <SettingsCard key={step.id} className={cn(!flow.enabled && 'opacity-60')}>
                <div className="space-y-3">
                  <div className="flex items-start gap-2">
                    <Field label={step.id === flow.start ? 'Question (asked first)' : 'Question'} className="flex-1 min-w-0">
                      <Input
                        value={step.question}
                        maxLength={GUIDED_LIMITS.question}
                        disabled={!flow.enabled}
                        onChange={(e) => editStep(step.id, (s) => ({ ...s, question: e.target.value }))}
                      />
                    </Field>
                    <div className="flex gap-1 pt-6 shrink-0">
                      <Button variant="ghost" size="sm" iconOnly aria-label="Move up" disabled={!flow.enabled || index === 0} onClick={() => moveStep(step.id, -1)}>
                        <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                      </Button>
                      <Button variant="ghost" size="sm" iconOnly aria-label="Move down" disabled={!flow.enabled || index === flow.steps.length - 1} onClick={() => moveStep(step.id, 1)}>
                        <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
                      </Button>
                      <Button variant="ghost" size="sm" iconOnly aria-label="Delete question" disabled={!flow.enabled} onClick={() => removeStep(step.id)}>
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>

                  <Field label="Answered with">
                    <Select
                      value={step.kind}
                      disabled={!flow.enabled}
                      onChange={(e) =>
                        editStep(step.id, (s) =>
                          e.target.value === 'input'
                            ? { ...s, kind: 'input', options: [], input: s.input ?? { label: 'Answer', placeholder: '', then: { end: 'bot' } } }
                            : { ...s, kind: 'choice', input: undefined, options: s.options.length ? s.options : [{ label: 'Option', then: { end: 'bot' } }] }
                        )
                      }
                    >
                      <option value="choice">Buttons</option>
                      <option value="input">A short typed answer (an order ID)</option>
                    </Select>
                  </Field>

                  {step.kind === 'input' && step.input ? (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Saved as" hint={`Shown as "${step.input.label || 'Answer'}: 10482".`}>
                        <Input
                          value={step.input.label}
                          maxLength={GUIDED_LIMITS.label}
                          disabled={!flow.enabled}
                          onChange={(e) => editStep(step.id, (s) => ({ ...s, input: { ...s.input!, label: e.target.value } }))}
                        />
                      </Field>
                      <Field label="Placeholder">
                        <Input
                          value={step.input.placeholder}
                          maxLength={GUIDED_LIMITS.placeholder}
                          disabled={!flow.enabled}
                          onChange={(e) => editStep(step.id, (s) => ({ ...s, input: { ...s.input!, placeholder: e.target.value } }))}
                        />
                      </Field>
                      <div className="sm:col-span-2 space-y-2">
                        <div className="field-label">Then</div>
                        {targetSelect(step.id, step.input.then, (t) => editStep(step.id, (s) => ({ ...s, input: { ...s.input!, then: t } })), 'After the answer')}
                        {promptInput(step.input.then, (t) => editStep(step.id, (s) => ({ ...s, input: { ...s.input!, then: t } })))}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="field-label">Buttons</div>
                      {step.options.map((opt, oi) => {
                        const setOpt = (patch: Partial<typeof opt>) =>
                          editStep(step.id, (s) => ({ ...s, options: s.options.map((o, k) => (k === oi ? { ...o, ...patch } : o)) }));
                        return (
                          <div key={oi} className="rounded-lg border border-line p-2.5 space-y-2">
                            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] items-center">
                              <Input
                                aria-label="Button label"
                                value={opt.label}
                                maxLength={GUIDED_LIMITS.label}
                                disabled={!flow.enabled}
                                onChange={(e) => setOpt({ label: e.target.value })}
                              />
                              {targetSelect(step.id, opt.then, (t) => setOpt({ then: t }), `Where "${opt.label}" leads`)}
                              <Button
                                variant="ghost"
                                size="sm"
                                iconOnly
                                aria-label={`Remove ${opt.label || 'button'}`}
                                disabled={!flow.enabled || step.options.length <= 1}
                                onClick={() => editStep(step.id, (s) => ({ ...s, options: s.options.filter((_, k) => k !== oi) }))}
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </Button>
                            </div>
                            {promptInput(opt.then, (t) => setOpt({ then: t }))}
                          </div>
                        );
                      })}
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={!flow.enabled || step.options.length >= GUIDED_LIMITS.options}
                        onClick={() => editStep(step.id, (s) => ({ ...s, options: [...s.options, { label: `Option ${s.options.length + 1}`, then: { end: 'bot' } }] }))}
                      >
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                        Add a button
                      </Button>
                    </div>
                  )}
                </div>
              </SettingsCard>
            ))
          )}

          <Button variant="secondary" disabled={!flow.enabled || flow.steps.length >= GUIDED_LIMITS.steps} onClick={addStep}>
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Add a question
          </Button>
        </div>

        <div className="space-y-3 h-fit lg:sticky lg:top-4">
          <GuidedPreview flow={flow} />
          <DemoPageLink workspaceId={workspace.id} dirty={dirty} />
        </div>
      </div>

      <SaveBar
        dirty={dirty}
        saving={saving}
        saved={justSaved && !dirty}
        error={error}
        onSave={() => void save()}
        onDiscard={() => {
          setFlow(saved);
          setError(null);
        }}
      />
    </div>
  );
}

/** Click through the draft the way a visitor would. Nothing is saved. */
/**
 * Opens /demo.html on the host the dashboard is on (localhost while
 * developing, the live domain otherwise) with this workspace, so the real
 * widget can be tried end to end. It reads the saved questions, not the draft.
 */
const noSubscribe = () => () => {};

function DemoPageLink({ workspaceId, dirty }: { workspaceId: string; dirty: boolean }) {
  // The page's own host; empty while rendering on the server.
  const origin = useSyncExternalStore(noSubscribe, () => window.location.origin, () => '');
  const href = `${origin}/demo.html?workspaceId=${encodeURIComponent(workspaceId)}`;
  return (
    <div className="rounded-2xl border border-line bg-surface p-4 space-y-2">
      <div className="text-ui font-semibold text-ink">Try it in the real widget</div>
      <p className="text-xs text-ink-2">
        Opens the demo page with this workspace&apos;s chat widget. Chats you start there show up in your inbox.
      </p>
      {dirty && <p className="text-xs text-warn">Save first: the demo page uses the saved questions.</p>}
      <a
        href={origin ? href : undefined}
        target="_blank"
        rel="noopener noreferrer"
        aria-disabled={!origin || undefined}
        className="btn btn-secondary btn-sm w-full"
      >
        <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
        Open demo page
      </a>
      {origin && <p className="text-2xs text-ink-3 break-all">{href}</p>}
    </div>
  );
}

function GuidedPreview({ flow }: { flow: GuidedFlow }) {
  const [state, setState] = useState<GuidedState | null>(() => guidedStart(normalizeGuidedFlow(flow)));
  const [ended, setEnded] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [endedPath, setEndedPath] = useState<GuidedState['path']>([]);
  const clean = useMemo(() => normalizeGuidedFlow(flow), [flow]);
  const step = state ? guidedStep(clean, state.at) : undefined;
  const restart = () => {
    setState(guidedStart(clean));
    setEnded(null);
    setEndedPath([]);
    setTyped('');
  };
  const choose = (answer: string) => {
    if (!state) return;
    const r = guidedAnswer(clean, state, answer);
    if (!r) return;
    setTyped('');
    setState(r.state);
    setEndedPath(r.meta.path);
    if (!r.state) {
      setEnded(
        r.meta.end === 'ask'
          ? `Text box opens: "${r.meta.prompt || 'Tell us a little more.'}"`
          : r.meta.end === 'human'
            ? 'The chat goes to the team, with this path.'
            : 'The bot answers, with this path.'
      );
    }
  };

  return (
    <div aria-label="Preview" className="rounded-2xl border border-line bg-canvas p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="text-2xs font-semibold uppercase tracking-wide text-ink-3">Preview</div>
        <Button variant="ghost" size="xs" onClick={restart}>
          <RotateCcw className="w-3 h-3" aria-hidden="true" />
          Restart
        </Button>
      </div>
      {!clean.enabled || !clean.steps.length ? (
        <p className="text-ui text-ink-2">Visitors go straight to the message box.</p>
      ) : (
        <div className="space-y-3">
          {(state?.path ?? endedPath).map((p, i) => (
            <div key={i} className="flex justify-end">
              <span className="rounded-xl bg-accent text-accent-ink text-xs px-3 py-1.5">{p.a}</span>
            </div>
          ))}
          {step ? (
            <>
              <div className="rounded-xl border border-line bg-surface text-xs text-ink px-3 py-2 w-fit max-w-full">{step.question}</div>
              {step.kind === 'input' ? (
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    choose(typed);
                  }}
                >
                  <Input aria-label={step.input?.label || 'Answer'} value={typed} placeholder={step.input?.placeholder} onChange={(e) => setTyped(e.target.value)} />
                  <Button type="submit" size="sm" variant="primary" disabled={!typed.trim()}>
                    Send
                  </Button>
                </form>
              ) : (
                <div className="grid grid-cols-2 gap-1.5">
                  {step.options.map((o) => (
                    <button
                      key={o.label}
                      type="button"
                      className="rounded-lg border border-line bg-surface text-xs font-medium text-ink px-2 py-2 hover:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ds-accent)]"
                      onClick={() => choose(o.label)}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              )}
              {state && state.trail.length > 0 && (
                <Button variant="ghost" size="xs" onClick={() => setState(guidedBack(state))}>
                  Previous step
                </Button>
              )}
            </>
          ) : (
            <p className="text-xs text-ink-2">{ended ?? 'Done.'}</p>
          )}
        </div>
      )}
    </div>
  );
}
