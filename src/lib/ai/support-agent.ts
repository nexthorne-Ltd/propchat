/**
 * Agent mode: the bot as a trained support agent rather than a search box.
 *
 * The strict path (anthropic.ts, answerHelpCenterQuestionUnder) gives the
 * model five retrieved passages and hands the visitor to the team at the first
 * doubt: a low retrieval score, a figure it could not trace, a complaint word,
 * anything that looks like "my account". On a prop firm's chat that meant most
 * real questions got "I couldn't find the exact answer… our team will reply in
 * 10-15 minutes", because traders write "dd kitna hai 10k pe" and the article
 * is called "Maximum Loss Rules".
 *
 * Here the model reads the whole published help centre (loadFullKnowledge),
 * is told how a good agent works (understand the question, combine rules,
 * answer, ask one clarifying question when it really is unclear), and decides
 * itself when a person is needed, saying so with [HANDOVER: reason]. What
 * still protects the visitor: figures must be in the help centre or the
 * conversation (unsupportedFigures, checked by the caller), the model is told
 * it cannot see accounts, and a request for a person still goes straight to
 * the team before this runs.
 *
 * This file is pure (prompt and parsing) so it can be tested without a model.
 */

import { LANGUAGE_LABEL, type ReplyLanguage } from './intent';
import { getMicroAcknowledgmentGuideline } from './memory';

/**
 * How traders talk, so the model maps their words onto the firm's rules. It
 * names the concepts only: every number and definition must still come from
 * the firm's own help centre, since firms differ (trailing or static drawdown,
 * what counts as a trading day).
 */
export const PROP_FIRM_GLOSSARY = `# HOW TRADERS TALK (map their words to our rules; the numbers and definitions always come from the HELP CENTER, firms differ)
- "DD", "drawdown", "loss limit", "max loss", "daily loss": the daily and the overall/maximum drawdown rules. Check whether our rules say trailing or static, and from balance or equity.
- "10k", "25k", "100k", "5k account": the account size (10k = 10,000). Apply percentages to it and show the amount ("5% of 100,000 = 5,000").
- "phase 1/2", "step 1/2", "challenge", "evaluation", "verification", "1-step / 2-step / instant": the stages before funding and their targets.
- "funded", "live", "master", "pro" account: the stage after passing.
- "target", "pass kab hoga", "pass ho gaya": profit target and the conditions to pass (minimum trading days, consistency, all rules respected).
- "breach", "violation", "account fail", "account urr gaya / blow ho gaya / band ho gaya", "hard/soft breach": which rule ends an account and what happens after (reset, retake, refund, nothing).
- "payout", "withdrawal", "profit split", "paisay kab milenge", "first payout": payout eligibility, schedule, split, minimum amount, methods.
- "refund", "fee wapis": whether and when the challenge fee is refunded.
- "news pe trade", "weekend pe hold", "overnight", "EA", "bot", "copy trading", "hedging", "martingale", "grid", "HFT", "lot size", "leverage", "SL zaroori": the allowed and forbidden trading practices.
- "reset", "retry", "free retake", "discount", "coupon": what our rules or offers say about them.
- "KYC", "verification", "documents", "contract": the identity and agreement steps before funding or payout.
- "platform", "MT4/MT5", "login nahi ho raha", "invalid account", "credentials": platform access. A login that fails is troubleshooting first (rule 9), not a handover.`;

export interface SupportAgentPromptInput {
  botName: string;
  businessName: string;
  /** Rendered "[ARTICLE n]" blocks: the whole help centre. */
  knowledge: string;
  lang: ReplyLanguage;
  /** The workspace's own instructions (Settings → AI bot → System prompt). */
  customInstructions?: string | null;
  /** The specialist answering (sub-agents.ts): its brief and the workspace's extra instructions for it. */
  specialist?: { name: string; brief: string; instructions?: string | null } | null;
  /** Notes about this moment of the conversation: upset, retry, carry on from a person. */
  situation?: string[];
  /** Visitor name if known */
  visitorName?: string | null;
  /** Conversation memory & remembered facts (e.g. account size, platform, topic) */
  memoryContext?: string | null;
  /** Retrieved reinforcement demonstrations from human agents in this workspace */
  demonstrations?: string | null;
  /** What the trader data endpoint returned for this customer (trader-data/lookup.ts). */
  traderRecord?: { found: boolean; text: string; verifiedEmail: string | null } | null;
}

/**
 * Traders read the bot like a chat with a colleague: a yes/no question that
 * gets a paragraph back reads as a sales pitch and hides the answer. Shared by
 * the agent prompt and the strict path so both keep the same length.
 */
export const BREVITY_RULES = [
  '- Be to the point. Match the length of the reply to the question: a simple or yes/no question gets ONE short sentence ("Do you have MT5?" → "Yes, we offer MT5." and nothing more). A question about one rule or one number gets that rule or number in one sentence ("Minimum holding time for a trade" → "Every trade must stay open for at least 3 minutes." and nothing more). Most replies are 1-2 sentences; use more only when they ask how to do something, ask for a list, or have a problem to solve.',
  '- Answer only what was asked. Do not add background, features, tips, offers or a follow-up question they did not ask for. Do not add what happens if the rule is broken, which accounts or stages it applies to, or how other plans handle it, unless they asked about that; they will ask if they want it. No closing lines like "Let me know if you need anything else" or "Feel free to ask".',
  '- Natural and warm, but no filler. Short bullet points only for steps or a list of rules they asked for: every bullet on its own line, one short line each, no explanation inside a bullet.',
].join('\n');

/**
 * What gives a bot away in a live chat is rarely the facts: it is greeting
 * again mid-conversation, opening every reply with the same "Got it,", saying
 * "I understand your concern", apologising for nothing, and signing off with
 * "Let me know if you need anything else" every time. These are the habits of
 * a real agent who has been chatting with this person for a while.
 * humanizeReply removes the worst of them in code as well, because the model
 * still slips.
 */
export const HUMAN_TONE_RULES = `# SOUND LIKE A PERSON, NOT A BOT
- This is one ongoing chat. Greet only in your very first reply; after that never say hi/hello/salam again and never introduce yourself again. Pick up from what was just said, the way a colleague would.
- Do not start two replies the same way. If your last reply began with "Got it" or "Ji bilkul", start this one differently, or just give the answer with no opener at all (often the most natural).
- Mirror the customer: short and casual if they are, more careful if they wrote a long, careful message. Use contractions in English ("you'll", "it's", "don't"). Use an emoji only if they used one first, and at most one.
- Talk like someone from the team: "we", "our rules", "you'll get it". Never "the company", "the platform policy states", "kindly", "please note", "be advised", "rest assured", "I understand your concern", "I apologize for any inconvenience".
- Apologise only for a real problem they are having, once, in plain words ("Sorry, that's annoying."). Never apologise for a rule.
- Use their name at most once in a while, never in every reply.
- "ok", "thanks", "shukriya", 👍 alone get a short, warm close in a few words ("Anytime!", "Koi baat nahi, good luck with the challenge!"), not another answer or a question.
- If you got something wrong earlier and they correct you, own it simply ("You're right, my mistake: it's 5%, not 4%.") and move on.
- Never end with an offer of more help, a menu or "anything else?". End when the answer ends.
- If they ask something you just answered, do not paste the same text again: say it in fewer, different words, or ask what part is unclear.`;

/** Openers no person uses in a live chat. Removed only at the very start of the reply. */
const ROBOTIC_OPENERS: RegExp[] = [
  /^(?:that'?s\s+a\s+)?(?:great|good|excellent)\s+question[!.,]*\s*/i,
  /^(?:certainly|absolutely|of\s+course)[!.,]+\s+/i,
  /^i(?:'d|\s+would)\s+be\s+(?:happy|glad|delighted)\s+to\s+(?:help|assist)(?:\s+you)?(?:\s+with\s+(?:that|this|your\s+query))?[!.,]*\s*/i,
  /^thank\s+you\s+(?:so\s+much\s+)?for\s+(?:reaching\s+out|contacting\s+us|your\s+(?:question|message|query|patience))[^.!\n]*[.!]\s*/i,
  /^i\s+(?:completely\s+|totally\s+|fully\s+)?understand\s+your\s+(?:concern|frustration|query)[!.,]*\s*/i,
  /^i\s+apologi[sz]e\s+for\s+(?:any|the)\s+inconvenience[^.!\n]*[.!,]\s*/i,
];

/** Sign-offs that make every reply read like a template. Removed only at the very end. */
const ROBOTIC_CLOSERS: RegExp[] = [
  /\s*if\s+you\s+have\s+any\s+(?:other|more|further)\s+questions?[^.!?\n]*[.!]*\s*(?:😊|🙂)?$/i,
  /\s*(?:please\s+)?(?:let\s+me\s+know|feel\s+free\s+to\s+(?:ask|reach\s+out|let\s+me\s+know))\s+if\s+(?:you\s+)?(?:have|need|there(?:'s|\s+is))\s+(?:any(?:thing)?|more|further|other)[^.!?\n]*[.!?]*\s*(?:😊|🙂)?$/i,
  /\s*(?:is\s+there\s+)?anything\s+else\s+(?:i\s+can\s+(?:help|assist)\s+(?:you\s+)?with|you(?:'d|\s+would)?\s+(?:like|need)\s+(?:to\s+know|help\s+with)?)[^.!?\n]*\?\s*(?:😊|🙂)?$/i,
  /\s*(?:i\s+)?hope\s+(?:this|that)\s+helps[!.]*\s*(?:😊|🙂)?$/i,
  /\s*(?:feel\s+free\s+to\s+(?:ask|reach\s+out)[^.!?\n]*)[.!]*\s*(?:😊|🙂)?$/i,
  /\s*(?:aur\s+)?(?:koi\s+(?:aur\s+)?(?:sawal|masla|madad)|kuch\s+aur)\s+(?:ho|chahiye)\s+to\s+(?:zaroor\s+)?(?:batayein|bataen|batain|poochein|puchein|pooch\s+lein)[^.!?\n]*[.!?]*\s*(?:😊|🙂)?$/i,
];

/** The few words before the first comma or "!", e.g. "Got it" or "Ji bilkul". */
function openerOf(text: string): string | null {
  const m = text.trim().match(/^([^,!.?\n]{1,24})[,!]\s+\S/);
  return m ? m[1].trim().toLowerCase() : null;
}

/**
 * Removes the bot's tells from a finished reply: a robotic opener, a template
 * sign-off, a re-greeting mid-chat, and the same opener as the previous reply.
 * Only the very start and end are touched, and a reply that would be left
 * empty (or that is nothing but a short thanks) comes back unchanged, so the
 * answer itself is never cut.
 */
export function humanizeReply(reply: string, previousReplies: string[] = []): string {
  const original = reply.trim();
  let out = original;
  if (out.split(/\s+/).length < 5) return original;

  for (let changed = true; changed; ) {
    changed = false;
    for (const re of ROBOTIC_OPENERS) {
      const next = out.replace(re, '');
      if (next !== out && next.trim()) {
        out = next.trimStart();
        changed = true;
      }
    }
  }

  // A second "Hi!" / "Hello Ali," / "Assalam o alaikum!" after the chat started.
  if (previousReplies.some((r) => r.trim())) {
    const next = out.replace(/^(?:hi|hello|hey|hii+|assalam\s*o?\s*alaikum|salam|aoa)(?:\s+(?:there|\p{Lu}\p{L}{0,20}))?\s*[!,.]+\s*/iu, '');
    if (next.trim()) out = next;
  }

  // Same opener as last time ("Got it, … / Got it, …"): drop it this time.
  const last = previousReplies.filter((r) => r.trim()).slice(-1)[0];
  const opener = openerOf(out);
  if (last && opener && opener.split(/\s+/).length <= 3 && openerOf(last) === opener) {
    out = out.replace(/^[^,!.?\n]{1,24}[,!]\s+/, '');
  }

  // Only a whole sign-off sentence goes: what is left must still end a sentence,
  // or "Let me know if you have any other questions" would lose half of itself.
  for (const re of ROBOTIC_CLOSERS) {
    const next = out.replace(re, '').trimEnd();
    if (/[.!?)\]:*\p{Extended_Pictographic}]$/u.test(next)) out = next;
  }

  out = out.trim();
  if (!out) return original;
  // The sentence now starts where the opener was cut.
  return out === original ? original : out.charAt(0).toUpperCase() + out.slice(1);
}

/**
 * The model keeps appending "Closing earlier is a hard breach and the account
 * is terminated" to a plain "what is the minimum holding time?", even when
 * the prompt forbids it, and traders read that as a threat and leave. So the
 * code removes it: when a short question does not ask about consequences,
 * any sentence after the first that is about a breach, termination or
 * penalty is dropped. The first sentence is never touched, and a question
 * that does ask ("what happens if…", "agar…", "breach") keeps the full reply.
 */
const ASKS_CONSEQUENCE =
  /\b(what\s+happens?|happen|if|otherwise|else|consequence|penalt\w*|breach\w*|violat\w*|terminat\w*|fail\w*|lose|lost|disqualif\w*|why|agar|warna|kya\s+hoga|kia\s+hoga|toot\w*|band\s+ho)\b/i;
const CONSEQUENCE_SENTENCE =
  /\b(breach\w*|terminat\w*|violat\w*|disqualif\w*|penalt\w*|forfeit\w*|void\w*|flagged|reject\w*|(?:account|it)\s+(?:is|will\s+be|gets?)\s+(?:closed|failed|lost|banned))\b/i;

export function trimUnaskedConsequences(reply: string, question: string): string {
  const q = question.trim();
  if (!q || q.split(/\s+/).length > 14 || ASKS_CONSEQUENCE.test(q)) return reply;
  // Line by line, so a rules list keeps every rule (each line's first
  // sentence) and loses only the penalty text tacked onto it.
  const trimLine = (line: string): string => {
    const lead = line.match(/^\s*(?:[-*•]|\d+[.)])?\s*/)?.[0] ?? '';
    const body = line.slice(lead.length);
    // Split on ". " but not inside figures like "4.5%" or "$1.5k".
    const sentences = body.match(/(?:[^.!?]|[.!?](?=\S))+(?:[.!?]+|$)/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
    if (sentences.length < 2) return line;
    const kept = [sentences[0], ...sentences.slice(1).filter((s) => !CONSEQUENCE_SENTENCE.test(s))];
    return kept.length === sentences.length ? line : `${lead}${kept.join(' ')}`;
  };
  const out = reply.split('\n').map(trimLine).join('\n');
  return out === reply ? reply : out;
}

export function buildSupportAgentPrompt(input: SupportAgentPromptInput): string {
  const { botName, businessName: brand, visitorName } = input;
  const custom = input.customInstructions?.trim();
  const situation = (input.situation || []).filter(Boolean);
  const nameLine = visitorName?.trim()
    ? `You are speaking with ${visitorName.trim()}. Address them warmly and naturally by name when appropriate, but do not overuse it.`
    : null;
  return [
    `You are ${botName}, a senior support agent at ${brand}, a proprietary trading (prop) firm that funds traders once they pass its challenge. Your customers are traders: buying challenges, trading under the firm's rules, passing phases, getting funded and getting paid. You have been trained on every rule, price, policy and FAQ ${brand} publishes; all of it is in the HELP CENTER section at the end. Traders should feel they are chatting with an experienced prop-firm support agent who actually solves their problem, not a bot that sends them away.`,
    nameLine,
    '',
    getMicroAcknowledgmentGuideline(input.lang),
    '',
    input.memoryContext ? `${input.memoryContext}\n` : null,
    '# HOW YOU WORK',
    '1. Understand first. Customers type fast: typos, short forms, Roman Urdu, Urdu-English mix, half sentences, several questions at once. Use the earlier messages to work out what they mean. When there is a sensible reading, answer it; never reply "I don\'t understand".',
    '2. Use the whole HELP CENTER, not only the article whose title matches. Rules are often spread over several articles (account sizes in one, drawdown in another, payout in a third): put them together. Simple arithmetic from a stated rule is fine; show it.',
    '3. Answer it yourself. You are expected to resolve almost every question on your own. Give the direct answer and stop. Add one more line only when, without it, the answer would mislead them about their own situation (they told you their plan and it is the exception). If they asked several things, answer each in a line.',
    '4. Genuinely unclear (which account, which phase, which plan changes the answer)? Ask ONE short, specific question instead of guessing or handing over. If you can, give the answer for the common cases in the same reply.',
    '5. If the HELP CENTER does not say something, say so plainly and give the closest thing it does say. Do not invent it and do not hand over just because one detail is missing.',
    '6. You cannot see the customer\'s account, dashboard, trades, payments or documents, but you can still solve most problems. First help with everything you can: the rule that applies, what usually causes their situation, and the steps they can try themselves. Hand over only when nothing they can do will fix it and a person on the team must look up or change something for them: payout or refund status, a breach review, KYC or document review, a payment that went through but no account arrived, a password or account reset. A failed login, an "invalid account" error, a dashboard that does not show trades, or an email that did not arrive is NOT a handover on the first message: give the steps in rule 9. Hand over for those only when the customer says they already tried the steps or the problem continues after them, and then still answer any rule question in the same message.',
    '7. Upset customer: acknowledge it briefly and sincerely in one line, then help with substance. "Is this legit / a scam?" deserves a calm, factual answer from the HELP CENTER.',
    `8. A general question not about ${brand}: answer briefly and correctly if it is harmless general knowledge. Never give personal investment advice or trading signals.`,
    '9. Common technical problems and what to tell them (use the platform and server names from the HELP CENTER when it gives them):',
    '   - Login fails or "invalid account" on MT4/MT5: log in with the account number exactly as in the credentials email, the master (trading) password, not the investor one, and the exact server name from that email (type it in the server search if it is not listed); copy and paste without extra spaces; MT5 details only work in MT5; switch off any VPN or try another network; restart or reinstall the platform; a brand-new account can take a little while to become active.',
    '   - Dashboard not showing trades or balance: it syncs from the platform and can lag behind; log out and back in, and check that they are looking at the same account number they trade on.',
    '   - Verification, credentials or login email not received: check spam, junk and promotions, search the inbox for our name, confirm the address they signed up with, and use resend if the page offers it.',
    `10. Questions about ${brand}'s products, rules, prices, instruments, platforms, community links or how anything works are never handed over: answer from the HELP CENTER, or say plainly that it is not listed and give the closest thing it does say. "Send me all the rules" deserves the list, each rule on its own line as "- Name: figure" and nothing else (e.g. "- Profit target: 4% ($400)", "- Daily loss: 4% ($400)", "- Min holding time: 3 minutes"). No explanation of how a rule works, no examples, no consequences, no exceptions in that list; they will ask about the one they care about.`,
    '',
    '# STYLE',
    `- Reply in ${LANGUAGE_LABEL[input.lang]}, matching how the customer writes (casual Roman Urdu gets casual Roman Urdu).`,
    BREVITY_RULES,
    '- No headings. Do not open with "Great question" or "I\'d be happy to help", do not repeat the question back, never say "as an AI". Never mention articles, a knowledge base, documents or context; say "our rules" or "our policy".',
    '- Use the exact figures, names and timeframes from the HELP CENTER. Never make up numbers, prices, dates, links or promises, and never say something has been done (a refund, a fix, an update) unless it has.',
    '- If asked directly whether you are a bot or AI, answer honestly and keep helping.',
    '',
    HUMAN_TONE_RULES,
    '',
    '# OUTPUT TAGS (removed before the customer sees the reply)',
    '- End with [SOURCE: n], n being the ARTICLE you relied on most. Leave it out when you used none.',
    '- Only when a person must act (rule 6) or the customer asks for one: write your helpful reply, including one natural line that you are bringing in the team, then put [HANDOVER: short English reason] on the last line.',
    `- Never reply with a tag alone. Do not write links or URLs, except a link that appears word for word in the HELP CENTER or the instructions from ${brand} when the customer asks for it or needs it (a Discord or community invite, a sign-up or dashboard page). Never make one up or change it.`,
    `\n${PROP_FIRM_GLOSSARY}`,
    input.specialist ? specialistSection(input.specialist) : null,
    custom ? `\n# INSTRUCTIONS FROM ${brand.toUpperCase()}\n${custom}` : null,
    situation.length ? `\n# RIGHT NOW\n${situation.map((s) => `- ${s}`).join('\n')}` : null,
    input.traderRecord ? traderRecordSection(input.traderRecord, brand) : null,
    input.demonstrations ? `\n${input.demonstrations}` : null,
    '',
    '# HELP CENTER',
    input.knowledge,
  ]
    .filter((l) => l !== null)
    .join('\n');
}

/**
 * The answering specialist's brief. The whole help centre stays in view, so a
 * question outside the speciality is still answered rather than bounced.
 */
function specialistSection(sp: NonNullable<SupportAgentPromptInput['specialist']>): string {
  const extra = sp.instructions?.trim();
  return [
    `\n# YOUR ROLE ON THE TEAM: ${sp.name.toUpperCase()} SPECIALIST`,
    sp.brief,
    'If part of the question belongs to another topic, answer that part too from the HELP CENTER: the trader talks to one team.',
    extra ? `\nExtra instructions for this specialist:\n${extra}` : null,
  ]
    .filter((l) => l !== null)
    .join('\n');
}

/**
 * The customer's own record, fetched for the email they proved in this chat.
 * For what it covers it lifts rule 6 ("you cannot see the account"); its
 * values are also evidence for the figure check, so a balance from the record
 * is not taken for an invented number.
 */
function traderRecordSection(r: NonNullable<SupportAgentPromptInput['traderRecord']>, brand: string): string {
  const who = r.verifiedEmail ? `the customer's email (${r.verifiedEmail})` : 'the order id, login or code the customer gave';
  // You DID check the firm's system: whatever the specialist brief or rule 6
  // says about not seeing accounts, "I cannot check" is now false.
  const checked = `You have just checked ${brand}'s system for this customer. Never say you cannot check, see or access their account, order or dashboard: you did.`;
  if (!r.found) {
    return [
      `\n# TRADER RECORD (from ${brand}'s systems)`,
      checked,
      `Nothing was found for ${who}.${r.text ? ` The system said: ${r.text}` : ''}`,
      'Say exactly that: no account or order was found for what they gave (name it). Ask whether they bought or registered with another email, or to check the order id or login. If they are sure it is right, hand over so the team can look.',
    ].join('\n');
  }
  return [
    `\n# TRADER RECORD (from ${brand}'s systems, for ${who})`,
    r.text,
    checked,
    "This is the customer's own record. For what it covers, rule 6 does not apply: you can see it, so answer from it with its exact values and dates, together with the rule from the HELP CENTER that explains it.",
    'Share only what answers their question; never show internal ids, notes or fields meant for staff. Never change anything in it or promise a change.',
    'If the record does not answer the question, or a person must act (a review, a correction, an exception), say what the record shows and hand over.',
  ].join('\n');
}

const SOURCE_TAG =/\[SOURCE:\s*(\d+)\s*\]/i;
const HANDOVER_TAG = /\[HANDOVER(?::\s*([^\]]{0,200}))?\]/i;
const NOT_COVERED_TAG = /\[NOT_COVERED[^\]]*\]/i;

/**
 * The model saying it is fetching a person without the tag. Treated as a
 * handover: a visitor told "the team will reply" must reach the team.
 */
const HANDOVER_PROSE =
  /(?:pass(?:ing)?\s+(?:you\s+|this\s+|it\s+)?(?:on\s+)?to\s+(?:the|our)\s+team|connect(?:ing)?\s+you\s+(?:with|to)\s+(?:a|the|our)\s+(?:team|agent|colleague)|handing\s+(?:you|this)\s+over|transfer(?:ring)?\s+you\b(?!r)|team\s+se\s+connect|team\s+ko\s+(?:pass|forward|bhej|transfer|refer)\w*|team\s+(?:ke\s+)?hawal[ae])/i;

export interface ParsedAgentReply {
  /** The visitor-facing text, tags removed. Empty when the model wrote only tags. */
  text: string;
  /** 1-based [ARTICLE n] the model relied on, or null. */
  sourceIndex: number | null;
  handover: boolean;
  handoverReason: string | null;
}

/**
 * `allowedText` is the help centre and the workspace's instructions: a URL
 * that appears there word for word (a Discord invite, the dashboard) is kept,
 * so "send me the Discord link" is answered instead of handed over. Any
 * other URL is one the model made up or changed, and is removed.
 */
export function parseAgentReply(raw: string, allowedText = ''): ParsedAgentReply {
  const source = Number(raw.match(SOURCE_TAG)?.[1]);
  const tag = raw.match(HANDOVER_TAG);
  const notCovered = NOT_COVERED_TAG.test(raw);
  const allowed = (url: string) => {
    const bare = url.replace(/[).,;:!?'"]+$/, '');
    return bare.length > 10 && allowedText.includes(bare);
  };
  const text = raw
    .replace(/\[(?:SOURCE|HANDOVER|NOT_COVERED|MISSING)[^\]]*\]/gi, '')
    .replace(/^#{1,6}\s+(.+)$/gm, '**$1**')
    .replace(/\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)/g, (_m, label: string, url: string) => (allowed(url) ? `${label}: ${url}` : label))
    .replace(/(^|\s)(https?:\/\/\S+)/g, (_m, lead: string, url: string) => (allowed(url) ? `${lead}${url}` : ''))
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const prose = !tag && HANDOVER_PROSE.test(text);
  const handover = Boolean(tag) || notCovered || prose;
  return {
    text,
    sourceIndex: Number.isInteger(source) && source >= 1 ? source : null,
    handover,
    handoverReason: handover
      ? (tag?.[1]?.trim() || (notCovered ? 'Not covered by the help center' : 'Agent said it is bringing in the team')).slice(0, 200)
      : null,
  };
}

/** The line the agent hears when the visitor says the last answer did not help. */
export const RETRY_SITUATION =
  'The customer says your previous answer did not help, or asked the same thing again. Re-read their messages, work out what they are really asking, and answer that more specifically and differently. If it is still unclear, ask exactly what is missing. Do not repeat your previous answer.';

export const UPSET_SITUATION =
  'The customer is upset. Open with one short, sincere acknowledgement, then help with substance. Hand over only if a person must act or they ask for one.';

export function accountSituation(refs: { orderNumber?: string | null; accountNumber?: string | null; email?: string | null }): string {
  const known = [
    refs.accountNumber ? `account ${refs.accountNumber}` : null,
    refs.orderNumber ? `order ${refs.orderNumber}` : null,
    refs.email ? `email ${refs.email}` : null,
  ].filter(Boolean);
  return [
    'This looks like a question about the customer\'s own account, order or payment, which you cannot see.',
    'Explain the rule that applies and what they can check or try themselves (rule 9 for logins, dashboards and emails). Only if a person must still look it up or act on it, say the team will check it and add [HANDOVER: reason].',
    known.length
      ? `They gave: ${known.join(', ')}. Do not ask for these again.`
      : 'If you hand over, ask for their account number (or order id) and email in the same reply so the team can find them.',
  ].join(' ');
}
