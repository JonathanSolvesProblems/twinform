// One chat interface for the agent loop, in the shape Forge LLM uses (@forge/llm chat()):
//   messages: [{ role: system|user|assistant|tool, content, tool_calls?, tool_call_id? }]
//   tools:    [{ type: 'function', function: { name, description, parameters } }]
//   response: { choices: [{ finish_reason, message: { role, content, tool_calls } }], usage }
//
// In the app the transport is Forge LLM. For development runs and the measured ablation
// outside Forge, the same requests go to the Anthropic Messages API through the official SDK;
// the adapter keeps each assistant turn's raw content blocks so thinking blocks are passed
// back unchanged, as the API requires.

export const DEFAULT_MODEL = 'claude-opus-5-5';

// Several agent runs can be in flight at once. A rate limit (429) or a server error (5xx) from
// Forge LLM is retried with backoff; anything else (a bad request, a refusal) is not.
const RETRIES = 4;
export const retryableLlmError = (e) => e?.status === 429 || (e?.status >= 500 && e?.status < 600);

export function forgeTransport(modelId = DEFAULT_MODEL, { sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let chatFn = null;
  return {
    name: `forge-llm:${modelId}`,
    async chat({ messages, tools, maxTokens = 8000 }) {
      if (!chatFn) ({ chat: chatFn } = await import('@forge/llm'));
      for (let attempt = 0; ; attempt++) {
        try {
          return await chatFn({ model: modelId, messages: messages.map(stripPrivate), tools, max_completion_tokens: maxTokens });
        } catch (e) {
          if (attempt >= RETRIES || !retryableLlmError(e)) throw e;
          await sleep(2000 * 2 ** attempt + Math.floor(Math.random() * 1000));
        }
      }
    },
  };
}

const stripPrivate = (m) => {
  const { _raw, ...rest } = m;
  return rest;
};

export function anthropicTransport(modelId = DEFAULT_MODEL, { effort = 'medium' } = {}) {
  let client = null;
  return {
    name: `anthropic:${modelId}`,
    async chat({ messages, tools, maxTokens = 16000 }) {
      if (!client) {
        const { default: Anthropic } = await import('@anthropic-ai/sdk');
        client = new Anthropic();
      }
      const system = messages.filter((m) => m.role === 'system').map((m) => textOf(m.content)).join('\n\n');
      const apiMessages = [];
      for (const m of messages) {
        if (m.role === 'system') continue;
        if (m.role === 'user') apiMessages.push({ role: 'user', content: textOf(m.content) });
        else if (m.role === 'assistant') {
          if (m._raw) apiMessages.push({ role: 'assistant', content: m._raw });
          else {
            const content = [];
            if (textOf(m.content)) content.push({ type: 'text', text: textOf(m.content) });
            for (const tc of m.tool_calls || []) content.push({ type: 'tool_use', id: tc.id, name: tc.function.name, input: tc.function.arguments });
            apiMessages.push({ role: 'assistant', content });
          }
        } else if (m.role === 'tool') {
          const block = { type: 'tool_result', tool_use_id: m.tool_call_id, content: textOf(m.content) };
          if (m.is_error) block.is_error = true;
          const last = apiMessages[apiMessages.length - 1];
          // All results of one assistant turn go back in one user message.
          if (last && last.role === 'user' && Array.isArray(last.content) && last.content.every((b) => b.type === 'tool_result')) last.content.push(block);
          else apiMessages.push({ role: 'user', content: [block] });
        }
      }
      const apiTools = (tools || []).map((t, i, all) => ({
        name: t.function.name,
        description: t.function.description,
        input_schema: t.function.parameters,
        ...(i === all.length - 1 ? { cache_control: { type: 'ephemeral' } } : {}),
      }));
      const stream = client.messages.stream({
        model: modelId,
        max_tokens: maxTokens,
        system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
        messages: apiMessages,
        tools: apiTools,
        tool_choice: { type: 'auto' },
        output_config: { effort },
      });
      const res = await stream.finalMessage();
      const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
      const toolCalls = res.content.filter((b) => b.type === 'tool_use').map((b, index) => ({ id: b.id, type: 'function', index, function: { name: b.name, arguments: b.input } }));
      return {
        choices: [{ finish_reason: res.stop_reason, message: { role: 'assistant', content: text, tool_calls: toolCalls, _raw: res.content } }],
        usage: {
          input_tokens: res.usage.input_tokens,
          output_tokens: res.usage.output_tokens,
          cache_read_input_tokens: res.usage.cache_read_input_tokens || 0,
          cache_creation_input_tokens: res.usage.cache_creation_input_tokens || 0,
        },
        stopDetails: res.stop_details || null,
      };
    },
  };
}

// The loop is driven by the stop reason alone. Forge LLM reports OpenAI-style reasons;
// the Messages API reports its own. Both map onto: tool_use | end_turn | max_tokens | refusal.
export function stopReasonOf(res) {
  const r = res?.choices?.[0]?.finish_reason;
  if (r === 'tool_use' || r === 'tool_calls') return 'tool_use';
  if (r === 'end_turn' || r === 'stop' || r === 'stop_sequence') return 'end_turn';
  if (r === 'max_tokens' || r === 'length') return 'max_tokens';
  if (r === 'refusal' || r === 'content_filter') return 'refusal';
  return r || 'unknown';
}

function textOf(content) {
  if (content == null) return '';
  if (typeof content === 'string') return content;
  return content.map((p) => p.text || '').join('');
}

// $ per million tokens on the Anthropic API (cached 2026-11-03), for the run ledger.
export const PRICES = {
  'claude-opus-5-5': { in: 4, out: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-sonnet-5-5': { in: 2, out: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-haiku-5-5': { in: 0.1, out: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};

export function costOf(modelId, usage) {
  const p = PRICES[modelId];
  if (!p || !usage) return null;
  return ((usage.input_tokens || 0) * p.in + (usage.output_tokens || 0) * p.out +
    (usage.cache_read_input_tokens || 0) * p.cacheRead + (usage.cache_creation_input_tokens || 0) * p.cacheWrite) / 1e6;
}
