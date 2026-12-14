// Model clients. No dependencies: Node 18+ fetch only.
//
//   ollama  (default) local models via http://localhost:11434, free, no key
//   openai  any OpenAI-compatible /chat/completions endpoint (OpenAI, OpenRouter,
//           LM Studio, vLLM, or Ollama's own /v1). Key from LIVE_API_KEY.
//
// Each client is: async ({ messages, temperature, seed, json }) => reply text.

export function createProvider({ provider = 'ollama', model, host, apiKey, timeoutMs = 120_000 }) {
  if (!model) throw new Error('No model set. Pass --model or set LIVE_MODEL.');
  if (provider === 'ollama') return ollama({ model, host: host || 'http://localhost:11434', timeoutMs });
  if (provider === 'openai') return openaiCompatible({ model, host: host || 'https://api.openai.com/v1', apiKey, timeoutMs });
  throw new Error(`Unknown provider "${provider}". Use ollama or openai.`);
}

async function postJson(url, body, headers, timeoutMs) {
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new Error(`Could not reach ${url}: ${err.cause?.code || err.message}`);
  }
  const text = await res.text();
  if (!res.ok) throw new Error(`${url} answered ${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

function ollama({ model, host, timeoutMs }) {
  const url = `${host.replace(/\/$/, '')}/api/chat`;
  return async ({ messages, temperature, seed, json }) => {
    const data = await postJson(url, {
      model, messages, stream: false,
      ...(json ? { format: 'json' } : {}),
      options: { temperature, ...(seed != null ? { seed } : {}) },
    }, {}, timeoutMs);
    return data.message?.content ?? '';
  };
}

function openaiCompatible({ model, host, apiKey, timeoutMs }) {
  const url = `${host.replace(/\/$/, '')}/chat/completions`;
  return async ({ messages, temperature, seed, json }) => {
    const data = await postJson(url, {
      model, messages, temperature,
      ...(seed != null ? { seed } : {}),
      ...(json ? { response_format: { type: 'json_object' } } : {}),
    }, apiKey ? { authorization: `Bearer ${apiKey}` } : {}, timeoutMs);
    return data.choices?.[0]?.message?.content ?? '';
  };
}
