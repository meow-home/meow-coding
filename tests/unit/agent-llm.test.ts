import { describe, expect, it, vi, beforeEach } from 'vitest'

const streamTextMock = vi.fn()
const { createOpenAICompatibleMock } = vi.hoisted(() => ({
  createOpenAICompatibleMock: vi.fn()
}))

vi.mock('ai', () => ({
  streamText: (...args: unknown[]) => streamTextMock(...args),
  jsonSchema: (s: unknown) => s,
  tool: (t: unknown) => t
}))

vi.mock('@ai-sdk/openai-compatible', () => ({
  createOpenAICompatible: (opts: unknown) => {
    createOpenAICompatibleMock(opts)
    return { chatModel: (modelId: string) => ({ provider: 'mock-openai-compatible', modelId }) }
  }
}))

import { createAnthropicLlm, createLlm, createOpenAICompatibleLlm, formatLlmError, sessionAffinity, toMessageTokens, withCacheBreakpoints } from '../../src/main/agent/llm'
import type { LlmStreamOptions, LlmStreamPart } from '../../src/main/agent/llm'
import type { ToolDefinition } from '../../src/main/agent/tools/types'

const BREAK = { anthropic: { cacheControl: { type: 'ephemeral' } } }

function stubTool(name: string): ToolDefinition {
  return { name, description: name, schema: {} as never, run: async () => ({}) }
}

function fakeFullStream(parts: Array<Record<string, unknown>>) {
  return {
    [Symbol.asyncIterator]: async function* () {
      for (const p of parts) yield p
    }
  }
}

beforeEach(() => {
  streamTextMock.mockReset()
  createOpenAICompatibleMock.mockReset()
})

describe('createAnthropicLlm', () => {
  it('maps text-delta and finish parts into LlmStreamPart', async () => {
    streamTextMock.mockReturnValue({
      fullStream: fakeFullStream([
        { type: 'text-delta', id: '1', text: 'hel' },
        { type: 'text-delta', id: '2', text: 'lo' },
        { type: 'finish', finishReason: 'stop' }
      ])
    })
    const llm = createAnthropicLlm('sk-test')
    const out: LlmStreamPart[] = []
    for await (const p of llm.stream({
      model: 'claude-x', system: 'sys', messages: [{ role: 'user', content: 'hi' }], tools: []
    })) {
      out.push(p)
    }
    expect(out).toEqual([
      { kind: 'text', text: 'hel' },
      { kind: 'text', text: 'lo' },
      { kind: 'finish', finishReason: 'stop' }
    ])
    const call = streamTextMock.mock.calls[0][0]
    expect(call.system).toEqual({ role: 'system', content: 'sys', providerOptions: BREAK })
    expect(call.abortSignal).toBeUndefined()
  })

  it('maps tool-call parts and passes the abort signal', async () => {
    streamTextMock.mockReturnValue({
      fullStream: fakeFullStream([
        { type: 'tool-call', toolCallId: 'tc1', toolName: 'read', input: { file_path: 'a.ts' } },
        { type: 'finish', finishReason: 'tool-calls' }
      ])
    })
    const llm = createAnthropicLlm('sk-test')
    const signal = new AbortController().signal
    const out: LlmStreamPart[] = []
    for await (const p of llm.stream({
      model: 'claude-x', system: 'sys',
      messages: [{ role: 'user', content: 'x' }],
      tools: [{ name: 'read', description: 'd', schema: {} as never, run: async () => ({}) }],
      signal
    })) {
      out.push(p)
    }
    expect(out[0]).toEqual({
      kind: 'tool-call', toolCallId: 'tc1', toolName: 'read', toolInput: { file_path: 'a.ts' }
    })
    const call = streamTextMock.mock.calls[0][0]
    expect(call.abortSignal).toBe(signal)
    expect(call.tools.read).toBeDefined()
  })

  it('maps error parts', async () => {
    streamTextMock.mockReturnValue({
      fullStream: fakeFullStream([{ type: 'error', error: new Error('boom') }])
    })
    const llm = createAnthropicLlm('sk-test')
    const out: LlmStreamPart[] = []
    for await (const p of llm.stream({ model: 'm', system: 's', messages: [], tools: [] })) {
      out.push(p)
    }
    expect(out).toEqual([{ kind: 'error', error: 'Error: boom', retryable: false }])
  })

  it('maps reasoning deltas and finish tokens', async () => {
    streamTextMock.mockReturnValue({
      fullStream: fakeFullStream([
        { type: 'reasoning-delta', id: 'r1', text: 'think ' },
        { type: 'reasoning-delta', id: 'r2', text: 'more' },
        { type: 'finish', finishReason: 'stop', totalUsage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } }
      ])
    })
    const llm = createAnthropicLlm('sk-test')
    const out: LlmStreamPart[] = []
    for await (const p of llm.stream({ model: 'm', system: 's', messages: [], tools: [] })) {
      out.push(p)
    }
    expect(out[0]).toEqual({ kind: 'reasoning', text: 'think ' })
    expect(out[1]).toEqual({ kind: 'reasoning', text: 'more' })
    expect(out[2]).toEqual({ kind: 'finish', finishReason: 'stop', tokens: { input: 10, output: 5, total: 15 } })
  })

  it('puts cache breakpoints on the last tool, the system message and the last user message', async () => {
    streamTextMock.mockReturnValue({
      fullStream: fakeFullStream([{ type: 'finish', finishReason: 'stop' }])
    })
    const llm = createAnthropicLlm('sk-test')
    const messages = [
      { role: 'user' as const, content: 'first' },
      { role: 'assistant' as const, content: [{ type: 'text' as const, text: 'working' }] },
      { role: 'user' as const, content: 'last' }
    ]
    for await (const p of llm.stream({
      model: 'claude-x', system: 'sys', messages,
      tools: [stubTool('read'), stubTool('bash')]
    })) {
      void p
    }
    const call = streamTextMock.mock.calls[0][0]
    expect(call.providerOptions).toBeUndefined()
    expect(call.system).toEqual({ role: 'system', content: 'sys', providerOptions: BREAK })
    expect(call.tools.read.providerOptions).toBeUndefined()
    expect(call.tools.bash.providerOptions).toEqual(BREAK)
    expect(call.messages[0].providerOptions).toBeUndefined()
    expect(call.messages[1].providerOptions).toBeUndefined()
    expect(call.messages[2].providerOptions).toEqual(BREAK)
  })

  it('adds two message breakpoints when the history ends with a tool result', async () => {
    streamTextMock.mockReturnValue({
      fullStream: fakeFullStream([{ type: 'finish', finishReason: 'stop' }])
    })
    const llm = createAnthropicLlm('sk-test')
    const messages = [
      { role: 'user' as const, content: 'question' },
      { role: 'assistant' as const, content: [{ type: 'tool-call' as const, toolCallId: 'tc1', toolName: 'read', input: {} }] },
      { role: 'tool' as const, content: [{ type: 'tool-result' as const, toolCallId: 'tc1', toolName: 'read', output: { type: 'text' as const, value: 'x' } }] }
    ]
    for await (const p of llm.stream({ model: 'claude-x', system: 'sys', messages, tools: [] })) {
      void p
    }
    const call = streamTextMock.mock.calls[0][0]
    expect(call.messages[0].providerOptions).toEqual(BREAK)
    expect(call.messages[1].providerOptions).toBeUndefined()
    expect(call.messages[2].providerOptions).toEqual(BREAK)
    expect(call.system).toEqual({ role: 'system', content: 'sys', providerOptions: BREAK })
  })

  it('adds a single message breakpoint for one user message and passes variant options at the top level', async () => {
    streamTextMock.mockReturnValue({
      fullStream: fakeFullStream([{ type: 'finish', finishReason: 'stop' }])
    })
    const llm = createAnthropicLlm('sk-test')
    const messages = [{ role: 'user' as const, content: 'only' }]
    for await (const p of llm.stream({
      model: 'claude-x', system: 'sys', messages, tools: [],
      variantOptions: { anthropic: { thinking: { type: 'enabled', budgetTokens: 1024 } } }
    })) {
      void p
    }
    const call = streamTextMock.mock.calls[0][0]
    expect(call.providerOptions).toEqual({ anthropic: { thinking: { type: 'enabled', budgetTokens: 1024 } } })
    expect(call.messages).toHaveLength(1)
    expect(call.messages[0].providerOptions).toEqual(BREAK)
    expect(call.tools).toEqual({})
  })

  it('leaves an empty system prompt as a plain string without a breakpoint', async () => {
    streamTextMock.mockReturnValue({
      fullStream: fakeFullStream([{ type: 'finish', finishReason: 'stop' }])
    })
    const llm = createAnthropicLlm('sk-test')
    const messages = [{ role: 'user' as const, content: 'hi' }]
    for await (const p of llm.stream({ model: 'claude-x', system: '', messages, tools: [] })) {
      void p
    }
    const call = streamTextMock.mock.calls[0][0]
    expect(call.system).toBe('')
    expect(call.messages[0].providerOptions).toEqual(BREAK)
  })

  it('does not add cache breakpoints for openai-compatible providers', async () => {
    streamTextMock.mockReturnValue({
      fullStream: fakeFullStream([{ type: 'finish', finishReason: 'stop' }])
    })
    const llm = createOpenAICompatibleLlm({ apiKey: 'k', baseUrl: 'http://localhost:11434/v1' })
    const messages = [
      { role: 'user' as const, content: 'first' },
      { role: 'user' as const, content: 'last' }
    ]
    for await (const p of llm.stream({
      model: 'llama3', system: 's', messages, tools: [stubTool('read'), stubTool('bash')]
    })) {
      void p
    }
    const call = streamTextMock.mock.calls[0][0]
    expect(call.providerOptions).toBeUndefined()
    expect(call.system).toBe('s')
    expect(call.tools.read.providerOptions).toBeUndefined()
    expect(call.tools.bash.providerOptions).toBeUndefined()
    expect(call.messages).toEqual(messages)
    expect(call.messages[0].providerOptions).toBeUndefined()
    expect(call.messages[1].providerOptions).toBeUndefined()
  })
})

describe('formatLlmError', () => {
  it('extracts the response body message for an API call error', () => {
    const err = {
      name: 'APICallError',
      statusCode: 401,
      url: 'https://api.deepseek.com/chat/completions',
      responseBody: '{"error":{"message":"Authentication Fails, Your api key is invalid"}}'
    }
    expect(formatLlmError(err)).toBe('Authentication Fails, Your api key is invalid')
  })

  it('falls back to a concise status line when the body is not JSON', () => {
    const err = { name: 'APICallError', statusCode: 429, responseBody: 'rate limited' }
    expect(formatLlmError(err)).toBe('rate limited')
  })

  it('unwraps a RetryError to surface the underlying API error', () => {
    const err = {
      name: 'AI_RetryError',
      lastError: {
        name: 'APICallError',
        statusCode: 401,
        url: 'https://api.deepseek.com/chat/completions',
        responseBody: '{"error":{"message":"Authentication Fails, Your api key is invalid"}}'
      }
    }
    expect(formatLlmError(err)).toBe('Authentication Fails, Your api key is invalid')
  })

  it('reports a 401 with a raw non-JSON body like DeepSeek governance errors', () => {
    const err = {
      name: 'APICallError',
      statusCode: 401,
      url: 'https://api.deepseek.com/chat/completions',
      responseBody: 'Authentication Fails (governor)'
    }
    expect(formatLlmError(err)).toContain('Authentication Fails (governor)')
  })

  it('returns the raw string for plain errors', () => {
    expect(formatLlmError('boom')).toBe('boom')
  })

  it('renders a bare SSE error object ({ message, type, code }) readably', () => {
    // OpenAI-compatible providers may stream an SSE error chunk with no name/
    // statusCode — e.g. `{ message, type, code }`. These must not collapse to
    // "[object Object]".
    const err = { message: 'Provider request failed.', type: 'rate_limit_error', code: 'RATE_LIMIT' }
    expect(formatLlmError(err)).toBe('Provider request failed. (rate_limit_error RATE_LIMIT)')
  })

  it('surfaces the message of a nested { error: { message } } object', () => {
    const err = { error: { message: 'Provider request failed.', type: 'rate_limit_error', code: 'RATE_LIMIT' } }
    expect(formatLlmError(err)).toContain('Provider request failed.')
  })

  it('keeps a bare message with no type/code as-is', () => {
    expect(formatLlmError({ message: 'boom' })).toBe('boom')
  })
})

describe('createOpenAICompatibleLlm', () => {
  it('passes baseUrl and apiKey to the provider factory', async () => {
    streamTextMock.mockReturnValue({
      fullStream: fakeFullStream([{ type: 'finish', finishReason: 'stop' }])
    })
    const llm = createOpenAICompatibleLlm({ apiKey: 'k', baseUrl: 'http://localhost:11434/v1' })
    const out: LlmStreamPart[] = []
    for await (const p of llm.stream({ model: 'llama3', system: 's', messages: [], tools: [] })) {
      out.push(p)
    }
    expect(out).toEqual([{ kind: 'finish', finishReason: 'stop' }])
    const opts = createOpenAICompatibleMock.mock.calls[0][0]
    expect(opts.baseURL).toBe('http://localhost:11434/v1')
    expect(opts.apiKey).toBe('k')
    expect(opts.includeUsage).toBe(true)
  })

  it('yields a readable error instead of streaming with a non-ASCII API key', async () => {
    const llm = createOpenAICompatibleLlm({ apiKey: 'sk-or-v1-ểabc' })
    const out: LlmStreamPart[] = []
    for await (const p of llm.stream({ model: 'llama3', system: 's', messages: [], tools: [] })) {
      out.push(p)
    }
    expect(out).toHaveLength(1)
    expect(out[0].kind).toBe('error')
    expect((out[0] as { error?: string }).error).toMatch(/non-ASCII/)
    expect(streamTextMock).not.toHaveBeenCalled()
  })
})

describe('toolImageForm', () => {
  it('uses the tool result only where the provider converter keeps images', () => {
    expect(createLlm('anthropic', 'k').toolImageForm).toBe('tool-result')
    expect(createLlm('google', 'k').toolImageForm).toBe('tool-result')
    expect(createLlm('openai', 'k').toolImageForm).toBe('user-message')
  })
})

describe('echoAllReasoning', () => {
  it('is on for a DeepSeek endpoint under a generic OpenAI-compatible provider id', () => {
    expect(createLlm('openai', 'k', 'https://api.deepseek.com').echoAllReasoning!('deepseek-flash')).toBe(true)
  })

  it('is on for DeepSeek models served through another gateway', () => {
    expect(createLlm('ollama-cloud', 'k', 'https://ollama.com/v1').echoAllReasoning!('deepseek-v4.1-flash')).toBe(true)
  })

  it('is off for other models and for Anthropic/Google', () => {
    expect(createLlm('ollama-cloud', 'k', 'https://ollama.com/v1').echoAllReasoning!('glm-5')).toBe(false)
    expect(createLlm('anthropic', 'k').echoAllReasoning!('claude-opus-5-5')).toBe(false)
  })
})

describe('DeepSeek usage capture', () => {
  async function streamOnce(llm: ReturnType<typeof createLlm>) {
    const out: LlmStreamPart[] = []
    for await (const p of llm.stream({ model: 'deepseek-chat', system: 's', messages: [], tools: [] })) {
      out.push(p)
    }
    return out
  }

  it('requests stream usage for the official api.deepseek.com endpoint', async () => {
    streamTextMock.mockReturnValue({
      fullStream: fakeFullStream([{ type: 'finish', finishReason: 'stop' }])
    })
    await streamOnce(createLlm('deepseek', 'k', 'https://api.deepseek.com'))
    const opts = createOpenAICompatibleMock.mock.calls[0][0]
    expect(opts.includeUsage).toBe(true)
    expect(typeof opts.convertUsage).toBe('function')
  })

  it('detects DeepSeek by baseUrl hostname even with a custom provider id', async () => {
    streamTextMock.mockReturnValue({
      fullStream: fakeFullStream([{ type: 'finish', finishReason: 'stop' }])
    })
    await streamOnce(createLlm('my-gateway', 'k', 'https://api.deepseek.com/v1'))
    const opts = createOpenAICompatibleMock.mock.calls[0][0]
    expect(opts.includeUsage).toBe(true)
  })

  it('requests stream usage for other OpenAI-compatible endpoints without the DeepSeek converter', async () => {
    streamTextMock.mockReturnValue({
      fullStream: fakeFullStream([{ type: 'finish', finishReason: 'stop' }])
    })
    await streamOnce(createLlm('ollama-cloud', 'k', 'https://ollama.com/v1'))
    const opts = createOpenAICompatibleMock.mock.calls[0][0]
    expect(opts.includeUsage).toBe(true)
    expect(opts.convertUsage).toBeUndefined()
  })

  it('sends an x-opencode-session header for the opencode-go endpoint (Bug 2)', async () => {
    streamTextMock.mockReturnValue({
      fullStream: fakeFullStream([{ type: 'finish', finishReason: 'stop' }])
    })
    await streamOnce(createLlm('opencode-go', 'k', 'https://opencode.ai/zen/go/v1'))
    const opts = createOpenAICompatibleMock.mock.calls[0][0]
    expect(opts.headers?.['x-opencode-session']).toMatch(/^ses_/)
  })

  it('detects opencode by baseUrl hostname even with a custom provider id', async () => {
    streamTextMock.mockReturnValue({
      fullStream: fakeFullStream([{ type: 'finish', finishReason: 'stop' }])
    })
    await streamOnce(createLlm('my-gateway', 'k', 'https://opencode.ai/zen/go/v1'))
    const opts = createOpenAICompatibleMock.mock.calls[0][0]
    expect(opts.headers?.['x-opencode-session']).toMatch(/^ses_/)
  })

  it('does not send an x-opencode-session header for non-opencode endpoints', async () => {
    streamTextMock.mockReturnValue({
      fullStream: fakeFullStream([{ type: 'finish', finishReason: 'stop' }])
    })
    await streamOnce(createLlm('ollama', 'k', 'http://localhost:11434/v1'))
    expect(createOpenAICompatibleMock.mock.calls[0][0].headers).toBeUndefined()
  })

  it('maps prompt_cache_hit_tokens into cacheRead and reasoning tokens', async () => {
    streamTextMock.mockReturnValue({
      fullStream: fakeFullStream([{ type: 'finish', finishReason: 'stop' }])
    })
    await streamOnce(createLlm('deepseek', 'k', 'https://api.deepseek.com'))
    const convert = createOpenAICompatibleMock.mock.calls[0][0].convertUsage
    expect(convert({
      prompt_tokens: 1000,
      completion_tokens: 200,
      prompt_cache_hit_tokens: 700,
      completion_tokens_details: { reasoning_tokens: 50 }
    })).toEqual({
      inputTokens: { total: 1000, noCache: 300, cacheRead: 700, cacheWrite: undefined },
      outputTokens: { total: 200, text: 150, reasoning: 50 }
    })
  })

  it('surfaces streamed usage as tokens end-to-end', async () => {
    streamTextMock.mockReturnValue({
      fullStream: fakeFullStream([
        { type: 'finish', finishReason: 'stop', totalUsage: {
          inputTokens: 1000,
          outputTokens: 200,
          totalTokens: 1200,
          inputTokenDetails: { noCacheTokens: 300, cacheReadTokens: 700, cacheWriteTokens: undefined },
          reasoningTokens: 50
        } }
      ])
    })
    const out = await streamOnce(createLlm('deepseek', 'k', 'https://api.deepseek.com'))
    expect(out).toEqual([{ kind: 'finish', finishReason: 'stop', tokens: {
      input: 300, output: 200, total: 1200, reasoning: 50, cacheRead: 700, cacheWrite: undefined
    } }])
  })
})

describe('toMessageTokens', () => {
  it('maps the full AI SDK usage breakdown', () => {
    expect(toMessageTokens({
      inputTokens: 100, outputTokens: 20, totalTokens: 130,
      reasoningTokens: 8, cachedInputTokens: 500
    })).toEqual({ input: 100, output: 20, total: 130, reasoning: 8, cacheRead: 500, cacheWrite: undefined })
  })

  it('maps SDK v6 inputTokenDetails (noCache/cacheRead/cacheWrite) and cache creation', () => {
    expect(toMessageTokens({
      inputTokens: 130, outputTokens: 20, totalTokens: 150,
      cacheCreationInputTokens: 30,
      inputTokenDetails: { noCacheTokens: 100, cacheReadTokens: 500, cacheWriteTokens: 30 }
    })).toEqual({ input: 100, output: 20, total: 150, reasoning: undefined, cacheRead: 500, cacheWrite: 30 })
  })

  it('defaults missing counters to 0 and leaves optional fields undefined', () => {
    expect(toMessageTokens({})).toEqual({ input: 0, output: 0, total: 0, reasoning: undefined, cacheRead: undefined, cacheWrite: undefined })
  })

  it('returns undefined when the provider reports no usage', () => {
    expect(toMessageTokens(undefined)).toBeUndefined()
  })
})

describe('createLlm retry', () => {
  it('retries a 429 from the provider stream and yields the successful attempt', async () => {
    streamTextMock
      .mockReturnValueOnce({ fullStream: fakeFullStream([{ type: 'error', error: { statusCode: 429, message: 'rate limited' } }]) })
      .mockReturnValueOnce({ fullStream: fakeFullStream([{ type: 'text-delta', id: '1', text: 'ok' }, { type: 'finish', finishReason: 'stop' }]) })
    const llm = createLlm('openai', 'sk-test', undefined, { sleep: async () => {} })
    const out: LlmStreamPart[] = []
    for await (const p of llm.stream({ model: 'm', system: 's', messages: [], tools: [] })) out.push(p)
    expect(streamTextMock).toHaveBeenCalledTimes(2)
    expect(out.map(p => p.kind)).toEqual(['text', 'finish'])
  })

  it('does not retry a 401 and surfaces the error once', async () => {
    streamTextMock.mockReturnValue({
      fullStream: fakeFullStream([{ type: 'error', error: { statusCode: 401, message: 'bad key' } }])
    })
    const llm = createLlm('openai', 'sk-test', undefined, { sleep: async () => {} })
    const out: LlmStreamPart[] = []
    for await (const p of llm.stream({ model: 'm', system: 's', messages: [], tools: [] })) out.push(p)
    expect(streamTextMock).toHaveBeenCalledTimes(1)
    expect(out).toHaveLength(1)
    expect(out[0].kind).toBe('error')
  })

  it('does not retry the non-ASCII api key guard', async () => {
    const llm = createLlm('openai', 'sk-tęst', undefined, { sleep: async () => {} })
    const out: LlmStreamPart[] = []
    for await (const p of llm.stream({ model: 'm', system: 's', messages: [], tools: [] })) out.push(p)
    expect(streamTextMock).not.toHaveBeenCalled()
    expect(out).toHaveLength(1)
    expect(out[0].error).toMatch(/non-ASCII/)
  })
})

describe('output token budget', () => {
  it('passes maxOutputTokens through to streamText', async () => {
    streamTextMock.mockReturnValue({ fullStream: fakeFullStream([{ type: 'finish', finishReason: 'stop' }]) })
    const llm = createLlm('openai', 'sk-test')
    for await (const _ of llm.stream({ model: 'm', system: 's', messages: [], tools: [], maxOutputTokens: 8000 })) { /* drain */ }
    expect((streamTextMock.mock.calls[0][0] as { maxOutputTokens?: number }).maxOutputTokens).toBe(8000)
  })

  it('leaves maxOutputTokens unset when the caller does not ask for one', async () => {
    streamTextMock.mockReturnValue({ fullStream: fakeFullStream([{ type: 'finish', finishReason: 'stop' }]) })
    const llm = createLlm('openai', 'sk-test')
    for await (const _ of llm.stream({ model: 'm', system: 's', messages: [], tools: [] })) { /* drain */ }
    expect((streamTextMock.mock.calls[0][0] as Record<string, unknown>)).not.toHaveProperty('maxOutputTokens')
  })
})

describe('withCacheBreakpoints', () => {
  it('marks the last user message and the last message for anthropic', () => {
    const messages = [
      { role: 'user' as const, content: 'What did we do so far?' },
      { role: 'assistant' as const, content: [{ type: 'text' as const, text: 'the summary' }] },
      { role: 'user' as const, content: 'next question' },
      { role: 'assistant' as const, content: [{ type: 'text' as const, text: 'working' }] },
      { role: 'tool' as const, content: [{ type: 'tool-result' as const, toolCallId: 'tc1', toolName: 'read', output: { type: 'text' as const, value: 'x' } }] }
    ]
    const out = withCacheBreakpoints(messages, 'anthropic')
    expect(out[2].providerOptions).toEqual(BREAK)
    expect(out[4].providerOptions).toEqual(BREAK)
    expect(out.filter(m => m.providerOptions)).toHaveLength(2)
  })

  it('marks only the last message when it is a user message', () => {
    const messages = [
      { role: 'user' as const, content: 'first' },
      { role: 'user' as const, content: 'mid' },
      { role: 'user' as const, content: 'last' }
    ]
    const out = withCacheBreakpoints(messages, 'anthropic')
    expect(out[0].providerOptions).toBeUndefined()
    expect(out[1].providerOptions).toBeUndefined()
    expect(out[2].providerOptions).toEqual(BREAK)
  })

  it('marks a single user message once', () => {
    const out = withCacheBreakpoints([{ role: 'user' as const, content: 'only' }], 'anthropic')
    expect(out).toHaveLength(1)
    expect(out[0].providerOptions).toEqual(BREAK)
  })

  it('returns messages unchanged for other providers and empty histories', () => {
    const messages = [{ role: 'user' as const, content: 'hi' }]
    expect(withCacheBreakpoints(messages, 'openai')).toBe(messages)
    expect(withCacheBreakpoints([], 'anthropic')).toEqual([])
  })
})

describe('sampling and invalid tool calls', () => {
  const finishOnly = () => ({ fullStream: fakeFullStream([{ type: 'finish', finishReason: 'stop' }]) })
  const drain = async (llm: ReturnType<typeof createLlm>, opts: Partial<Parameters<ReturnType<typeof createLlm>['stream']>[0]> = {}) => {
    const out: LlmStreamPart[] = []
    for await (const p of llm.stream({ model: 'glm-5.1', system: 's', messages: [], tools: [], ...opts })) out.push(p)
    return out
  }

  it('sends the family preset on the OpenAI-compatible branch', async () => {
    streamTextMock.mockReturnValue(finishOnly())
    await drain(createLlm('ollama-cloud', 'k', 'https://ollama.com/v1'))
    const call = streamTextMock.mock.calls[0][0] as Record<string, unknown>
    expect(call.temperature).toBe(1.0)
    expect(call.topP).toBe(0.95)
    expect(call).not.toHaveProperty('frequencyPenalty')
  })

  it('sends nothing for an unknown model', async () => {
    streamTextMock.mockReturnValue(finishOnly())
    await drain(createLlm('openai', 'k'), { model: 'llama3' })
    const call = streamTextMock.mock.calls[0][0] as Record<string, unknown>
    expect(call).not.toHaveProperty('temperature')
    expect(call).not.toHaveProperty('topP')
  })

  it('applies meow.json overrides passed to createLlm', async () => {
    streamTextMock.mockReturnValue(finishOnly())
    await drain(createLlm('ollama-cloud', 'k', undefined, undefined, undefined, { 'glm-*': { temperature: 0.7 } }))
    expect((streamTextMock.mock.calls[0][0] as Record<string, unknown>).temperature).toBe(0.7)
  })

  it('adds the anti-repetition penalty only when asked', async () => {
    streamTextMock.mockReturnValue(finishOnly())
    await drain(createLlm('ollama-cloud', 'k'), { antiRepetition: true })
    expect((streamTextMock.mock.calls[0][0] as Record<string, unknown>).frequencyPenalty).toBe(0.5)
  })

  it('never sends sampling to anthropic, even on an anti-repetition retry', async () => {
    streamTextMock.mockReturnValue(finishOnly())
    await drain(createLlm('anthropic', 'k'), { model: 'claude-opus-4.6', antiRepetition: true })
    const call = streamTextMock.mock.calls[0][0] as Record<string, unknown>
    expect(call).not.toHaveProperty('temperature')
    expect(call).not.toHaveProperty('frequencyPenalty')
  })

  it('hands the SDK a repair hook so malformed arguments can be fixed before validation', async () => {
    streamTextMock.mockReturnValue(finishOnly())
    await drain(createLlm('ollama-cloud', 'k'), { model: 'deepseek-v4.1-flash' })
    const call = streamTextMock.mock.calls[0][0] as Record<string, unknown>
    expect(typeof call.experimental_repairToolCall).toBe('function')
  })

  it('marks an SDK-invalid tool call with its reason', async () => {
    streamTextMock.mockReturnValue({
      fullStream: fakeFullStream([
        { type: 'tool-call', toolCallId: 't1', toolName: 'nope', input: {}, dynamic: true, invalid: true, error: new Error('Model tried to call unavailable tool nope') },
        { type: 'finish', finishReason: 'tool-calls' }
      ])
    })
    const out = await drain(createLlm('openai', 'k'), { model: 'llama3' })
    expect(out[0]).toEqual({
      kind: 'tool-call', toolName: 'nope', toolCallId: 't1', toolInput: {},
      invalid: true, invalidReason: 'Model tried to call unavailable tool nope'
    })
  })

  it('does not mark a valid tool call', async () => {
    streamTextMock.mockReturnValue({
      fullStream: fakeFullStream([{ type: 'tool-call', toolCallId: 't1', toolName: 'read', input: { file_path: 'a' } }])
    })
    const out = await drain(createLlm('openai', 'k'), { model: 'llama3' })
    expect(out[0]).not.toHaveProperty('invalid')
  })
})

describe('sessionAffinity', () => {
  it('is a stable ses_ id that differs per session and does not contain the session id', () => {
    const a = sessionAffinity('session-alpha-123')
    expect(a).toMatch(/^ses_[0-9a-f]{26}$/)
    expect(sessionAffinity('session-alpha-123')).toBe(a)
    expect(sessionAffinity('session-beta-456')).not.toBe(a)
    expect(a).not.toContain('session-alpha-123')
  })
})

describe('session affinity headers', () => {
  const affinity = sessionAffinity('session-1')
  const base: LlmStreamOptions = { model: 'm', system: 's', messages: [], tools: [] }

  async function streamCall(llm: ReturnType<typeof createLlm>, opts: LlmStreamOptions) {
    streamTextMock.mockReturnValue({ fullStream: fakeFullStream([{ type: 'finish', finishReason: 'stop' }]) })
    for await (const p of llm.stream(opts)) void p
    return streamTextMock.mock.calls[streamTextMock.mock.calls.length - 1][0] as { headers?: Record<string, string> }
  }

  it('sends x-session-affinity and X-Session-Id to a generic OpenAI-compatible endpoint', async () => {
    const call = await streamCall(createOpenAICompatibleLlm({ apiKey: 'k', baseUrl: 'https://api.example.com/v1' }), { ...base, affinity })
    expect(call.headers).toEqual({ 'x-session-affinity': affinity, 'X-Session-Id': affinity })
  })

  it('also sends the affinity as x-opencode-session on an opencode endpoint, overriding the client default', async () => {
    const call = await streamCall(createLlm('opencode-go', 'k', 'https://opencode.ai/zen/go/v1'), { ...base, affinity })
    expect(call.headers).toEqual({
      'x-session-affinity': affinity,
      'X-Session-Id': affinity,
      'x-opencode-session': affinity
    })
    const clientOpts = createOpenAICompatibleMock.mock.calls[0][0]
    expect(clientOpts.headers['x-opencode-session']).toMatch(/^ses_/)
    expect(clientOpts.headers['x-opencode-session']).not.toBe(affinity)
  })

  it('keeps the client default x-opencode-session for a request without an affinity', async () => {
    const call = await streamCall(createLlm('opencode-go', 'k', 'https://opencode.ai/zen/go/v1'), base)
    expect(call.headers).toBeUndefined()
  })

  it('sends no per-request headers to a generic endpoint without an affinity', async () => {
    const call = await streamCall(createOpenAICompatibleLlm({ apiKey: 'k', baseUrl: 'https://api.example.com/v1' }), base)
    expect(call.headers).toBeUndefined()
  })

  it('leaves Anthropic and Google requests unchanged even with an affinity', async () => {
    expect((await streamCall(createAnthropicLlm('k'), { ...base, affinity })).headers).toBeUndefined()
    expect((await streamCall(createLlm('google', 'k'), { ...base, affinity })).headers).toBeUndefined()
  })
})
