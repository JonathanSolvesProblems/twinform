// The agent loop for one catalog item. The model decides, per parity difference, whether to
// rework the form, carry a script over as a creation-time rule, or flag it for a person; the
// loop runs its tool calls and stops when the model ends its turn. Whether the item may be
// published is decided afterwards, in code, from the parity result (see statusOf).

import { baselinePlan } from '../core/convert/baseline.js';
import { STRUCTURAL_KINDS } from '../core/parity/run.js';
import { SYSTEM_PROMPT, itemBrief } from './brief.js';
import { TOOLS, createSession, runTool, paritySummary } from './tools.js';
import { stopReasonOf } from './model.js';

// Message content is a string (Messages API adapter) or a list of parts (Forge LLM).
export function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter((p) => p && (p.type === 'text' || typeof p.text === 'string')).map((p) => p.text).join('\n').trim();
}

// The plan the agent starts from: the literal translation, with the losses the scenarios
// cannot see kept as flags and the rest moved to notes, for the agent to settle itself.
export function agentStartPlan(item) {
  const plan = baselinePlan(item);
  plan.by = 'agent';
  plan.notes = plan.flags.filter((f) => !STRUCTURAL_KINDS.has(f.kind));
  plan.flags = plan.flags.filter((f) => STRUCTURAL_KINDS.has(f.kind));
  return plan;
}

export async function rebuildItem(item, transport, options = {}) {
  const plan = agentStartPlan(item);
  const session = createSession(item, plan);
  const start = paritySummary(session.parity, 12);
  return runLoop({
    session,
    system: SYSTEM_PROMPT,
    user: itemBrief(item, { ...plan, flags: [...plan.flags, ...plan.notes] }, start),
    tools: TOOLS,
    run: runTool,
  }, transport, options);
}

// The loop itself, shared with a person's decision (decision.js): the model picks a tool, the tool
// runs, its result goes back, until the model ends its turn.
export async function runLoop({ session, system, user, tools, run }, transport, { maxTurns = 40, budgetMs = Infinity, log = () => {} } = {}) {
  const messages = [{ role: 'system', content: system }, { role: 'user', content: user }];
  const trace = [];
  const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  let outcome = 'end_turn';
  let summary = '';
  const t0 = Date.now();
  for (let turn = 1; ; turn++) {
    if (turn > maxTurns) { outcome = 'turn_cap'; break; } // safety nets only: the
    if (Date.now() - t0 > budgetMs) { outcome = 'time_budget'; break; } // model's end_turn is the stop
    let res;
    try {
      res = await transport.chat({ messages, tools });
    } catch (e) {
      outcome = 'model_error';
      trace.push({ turn, error: String(e.message || e).slice(0, 300) });
      break;
    }
    for (const k of Object.keys(usage)) usage[k] += res.usage?.[k] || 0;
    const msg = res.choices[0].message;
    messages.push(msg);
    const stop = stopReasonOf(res);
    if (stop === 'tool_use') {
      for (const call of msg.tool_calls || []) {
        const name = call.function.name;
        let args = call.function.arguments;
        if (typeof args === 'string') { try { args = JSON.parse(args); } catch { args = null; } }
        // A malformed call (a string where the schema wants an array) is the model's to fix, so
        // it comes back as a tool error instead of ending a run whose turns are already paid.
        let result;
        try {
          result = args ? run(session, name, args) : { isError: true, errorCategory: 'validation', isRetryable: true, description: 'Arguments were not valid JSON.' };
        } catch (e) {
          result = { isError: true, errorCategory: 'validation', isRetryable: true, description: `These arguments could not be used (${String(e.message || e).slice(0, 160)}). Check each field's type against the tool's schema and call it again.` };
        }
        trace.push({ turn, tool: name, ok: !result.isError, ms: Date.now() - t0, status: session.parity.status });
        log(`  turn ${turn} ${name}${result.isError ? ` ERROR ${result.description}` : ''} -> ${session.parity.status}`);
        messages.push({ role: 'tool', tool_call_id: call.id, name, content: JSON.stringify(result), is_error: !!result.isError });
      }
      continue;
    }
    summary = textOf(msg.content);
    outcome = stop; // end_turn is done; max_tokens and refusal are recorded as not done
    break;
  }
  const final = session.rerun();
  return {
    plan: session.plan,
    parity: final,
    decisions: session.decisions,
    trace,
    usage,
    outcome,
    summary,
    model: transport.name,
    ms: Date.now() - t0,
  };
}
