/**
 * Local language models for the "local" provider.
 *
 *  - openai-compatible: Ollama (http://127.0.0.1:11434/v1) or the OpenJarvis
 *    server (`jarvis serve`, /v1/chat/completions) — Jarvis 01's engine.
 *  - claude-code: your Claude Code login through the Claude Agent SDK — what
 *    the Jarvis 02 bridge used. Tools are disabled inside Claude Code; Jarvis's
 *    own tools are offered through a small text protocol instead, so every
 *    action still goes through the Jarvis approval flow.
 */
import { PolicyError } from './policy.mjs'

const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\//

export async function chat(cfg, body) {
  const engine = cfg.llm?.engine || 'openai-compatible'
  if (!Array.isArray(body?.messages)) throw new PolicyError('messages must be a list.', 400)
  if (engine === 'claude-code') return claudeCode(cfg, body)
  const base = String(cfg.llm.baseUrl || '').replace(/\/?$/, '/')
  if (!LOCAL.test(base)) throw new PolicyError('The local model URL must be on this computer.', 400)
  const res = await fetch(base + 'chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: body.model || cfg.llm.model,
      messages: body.messages,
      tools: body.tools?.length ? body.tools : undefined,
      temperature: body.temperature ?? 0.7,
      stream: false,
    }),
    signal: AbortSignal.timeout(300000),
  }).catch((e) => {
    throw new PolicyError(`Local model server not reachable at ${base} (${e.message}). Is Ollama or OpenJarvis running?`, 502)
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || !data?.choices?.[0]?.message) {
    throw new PolicyError(`Local model error ${res.status}: ${JSON.stringify(data?.error ?? data).slice(0, 300)}`, 502)
  }
  return data.choices[0].message
}

export async function models(cfg) {
  if ((cfg.llm?.engine || 'openai-compatible') === 'claude-code') return ['claude-code']
  const base = String(cfg.llm.baseUrl || '').replace(/\/?$/, '/')
  if (!LOCAL.test(base)) return []
  try {
    const res = await fetch(base + 'models', { signal: AbortSignal.timeout(5000) })
    const data = await res.json()
    return (data.data || []).map((m) => m.id)
  } catch {
    return []
  }
}

function toolProtocol(tools) {
  if (!tools?.length) return ''
  const list = tools.map((t) => `- ${t.function.name}: ${t.function.description} Parameters: ${JSON.stringify(t.function.parameters)}`).join('\n')
  return `\n\nYou can call these tools. To call one, reply with ONLY lines of the form\n<tool_call name="TOOL_NAME">{JSON arguments}</tool_call>\nand nothing else. You will receive results in a following message.\n${list}`
}

async function claudeCode(cfg, body) {
  let sdk
  try {
    sdk = await import('@anthropic-ai/claude-agent-sdk')
  } catch {
    throw new PolicyError('Claude Code engine needs: cd agent && npm install @anthropic-ai/claude-agent-sdk (and the `claude` CLI logged in).', 501)
  }
  const [system, ...rest] = body.messages
  const transcript = rest
    .map((m) => {
      if (m.role === 'tool') return `TOOL RESULT (${m.tool_call_id}): ${m.content}`
      if (m.role === 'assistant' && m.tool_calls?.length) {
        return `ASSISTANT: ${m.content || ''}\n` + m.tool_calls.map((t) => `<tool_call name="${t.function.name}" id="${t.id}">${t.function.arguments}</tool_call>`).join('\n')
      }
      return `${m.role.toUpperCase()}: ${m.content}`
    })
    .join('\n\n')
  let text = ''
  const q = sdk.query({
    prompt: `${transcript}\n\nASSISTANT:`,
    options: {
      systemPrompt: system.content + toolProtocol(body.tools),
      model: body.model && body.model !== 'claude-code' ? body.model : undefined,
      maxTurns: 1,
      allowedTools: [],
      disallowedTools: ['Bash', 'Read', 'Write', 'Edit', 'MultiEdit', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'Task', 'Agent', 'NotebookEdit', 'TodoWrite'],
      canUseTool: async () => ({ behavior: 'deny', message: 'Tools are handled by Jarvis.' }),
      settingSources: [],
      mcpServers: {},
    },
  })
  for await (const msg of q) {
    if (msg.type === 'result' && typeof msg.result === 'string') text = msg.result
  }
  const calls = []
  text = text.replace(/<tool_call name="([\w-]+)"[^>]*>([\s\S]*?)<\/tool_call>/g, (_, name, json) => {
    let args = {}
    try {
      args = JSON.parse(json.trim() || '{}')
    } catch {
      /* ignore malformed */
    }
    calls.push({ id: 'cc_' + Math.random().toString(36).slice(2, 10), type: 'function', function: { name, arguments: JSON.stringify(args) } })
    return ''
  })
  return { role: 'assistant', content: text.trim(), tool_calls: calls.length ? calls : undefined }
}
