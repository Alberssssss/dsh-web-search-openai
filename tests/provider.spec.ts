import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import CredentialProvider, { credentialRef } from '@deepseek-ai/dsh-credentials'
import type { CredentialInfo, CredentialRef, ResolvedCredential } from '@deepseek-ai/dsh-credentials'
import WebRuntime from '@deepseek-ai/dsh-web'
import * as openAIPlugin from '../src/index.ts'
import {
  mapOpenAIResponse,
  OpenAISearchProvider,
  OPENAI_PROVIDER_ID,
  type OpenAISearchProviderOptions,
} from '../src/index.ts'
import type { OpenAIResponse } from '../src/types.ts'

const options: OpenAISearchProviderOptions = {
  apiKey: 'test-key',
  baseURL: 'https://responses.test/v1',
  model: 'gpt-search-test',
  maxOutputTokens: 512,
}

function provider(value: OpenAISearchProviderOptions = options): OpenAISearchProvider {
  return new OpenAISearchProvider(() => value)
}

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
    ...init,
  })
}

function successfulResponse(): OpenAIResponse {
  return {
    status: 'completed',
    output: [
      { type: 'reasoning' },
      { type: 'web_search_call' },
      {
        type: 'message',
        content: [{
          type: 'output_text',
          text: 'A cited answer.',
          annotations: [
            { type: 'url_citation', url: 'https://a.test/page', title: 'Source A' },
            { type: 'url_citation', url: 'https://b.test/page', title: 'Source B' },
          ],
        }],
      },
    ],
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete process.env.GPT_API_KEY
})

describe('Responses citation mapping', () => {
  it('returns generated content and deduplicated URL citations', () => {
    const response = successfulResponse()
    response.output?.push({
      type: 'message',
      content: [{
        type: 'output_text',
        text: 'Second paragraph.',
        annotations: [
          { type: 'url_citation', url: 'https://a.test/page', title: 'Duplicate' },
          { type: 'url_citation', url: 'http://c.test/', title: '' },
        ],
      }],
    })
    expect(mapOpenAIResponse(response)).toEqual({
      content: 'A cited answer.\nSecond paragraph.',
      sources: [
        { url: 'https://a.test/page', title: 'Source A' },
        { url: 'https://b.test/page', title: 'Source B' },
        { url: 'http://c.test/' },
      ],
      truncated: false,
    })
  })

  it('ignores malformed blocks, non-URL annotations, and unsupported schemes', () => {
    const response = {
      output: [
        null,
        { type: 'web_search_call' },
        { type: 'message', content: null },
        {
          type: 'message',
          content: [
            null,
            { type: 'image', annotations: [] },
            { type: 'output_text', text: '  ' },
            {
              type: 'output_text',
              text: '  ',
              annotations: [
                null,
                { type: 'other', url: 'https://ignored.test' },
                { type: 'url_citation' },
                { type: 'url_citation', url: 'not a url' },
                { type: 'url_citation', url: 'file:///tmp/private' },
                { type: 'url_citation', url: 'https://valid.test', title: '  Valid  ' },
              ],
            },
          ],
        },
      ],
    } as unknown as OpenAIResponse
    expect(mapOpenAIResponse(response)).toEqual({
      sources: [{ url: 'https://valid.test', title: 'Valid' }],
      truncated: false,
    })
  })

  it.each([
    [{ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [] }, 'reason: max_output_tokens'],
    [{ status: 'failed', incomplete_details: null, output: [] }, 'status: failed'],
    [{ status: 'completed', output: [{ type: 'message', content: [] }] }, 'no web_search_call'],
    [{ status: 'completed', output: [{ type: 'web_search_call' }] }, 'no usable URL citations'],
    [{ output: undefined }, 'no web_search_call'],
  ] as const)('rejects an unusable response %#', (response, message) => {
    expect(() => mapOpenAIResponse(response as OpenAIResponse)).toThrow(
      expect.objectContaining({ code: 'WEB_PROVIDER_ERROR', message: expect.stringContaining(message) }),
    )
  })
})

describe('provider availability and requests', () => {
  it('checks credentials, endpoint, model, and token limit locally', () => {
    expect(provider().available()).toBe(true)
    expect(provider({ ...options, apiKey: '' }).available()).toBe(false)
    expect(provider({ ...options, apiKey: '', resolveApiKey: async () => 'resolved' }).available()).toBe(true)
    expect(provider({ ...options, baseURL: 'not a url' }).available()).toBe(false)
    expect(provider({ ...options, model: '   ' }).available()).toBe(false)
    expect(provider({ ...options, maxOutputTokens: 0 }).available()).toBe(false)
    expect(provider({ ...options, maxOutputTokens: 1.5 }).available()).toBe(false)
  })

  it('records and posts the exact secret-free Responses request', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(successfulResponse()))
    const recordRequest = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const controller = new AbortController()
    const result = await provider({ ...options, baseURL: 'https://responses.test/v1/', recordRequest })
      .search({ query: 'drug label facts', maxResults: 2 }, controller.signal)
    expect(result.sources).toHaveLength(2)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://responses.test/v1/responses')
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', signal: controller.signal })
    expect(init.headers).toMatchObject({
      authorization: 'Bearer test-key',
      'content-type': 'application/json',
      accept: 'application/json',
      'user-agent': 'dsh-web-search-openai/0.1.1',
    })
    const body = {
      model: 'gpt-search-test',
      input: 'Search the web for the following query and cite the sources you use:\ndrug label facts',
      tools: [{ type: 'web_search' }],
      max_output_tokens: 512,
    }
    expect(JSON.parse(init.body as string)).toEqual(body)
    expect(recordRequest).toHaveBeenCalledWith({ endpoint: url, body })
    expect(recordRequest.mock.invocationCallOrder[0]).toBeLessThan(fetchMock.mock.invocationCallOrder[0] ?? 0)
  })

  it('uses one option snapshot while an asynchronous credential resolves', async () => {
    const before = { ...options, apiKey: '', baseURL: 'https://before.test/v1', model: 'before' }
    const after = { ...options, apiKey: '', baseURL: 'https://after.test/v1', model: 'after' }
    let current = before
    let release = () => {}
    const resolveApiKey = () => new Promise<string>((resolve) => {
      release = () => { current = after; resolve('resolved-key') }
    })
    const fetchMock = vi.fn(async () => jsonResponse(successfulResponse()))
    vi.stubGlobal('fetch', fetchMock)
    const search = new OpenAISearchProvider(() => ({ ...current, resolveApiKey })).search({ query: 'q' })
    await vi.waitFor(() => { expect(typeof release).toBe('function') })
    release()
    await search
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://before.test/v1/responses')
    expect(init.headers).toMatchObject({ authorization: 'Bearer resolved-key' })
    expect(JSON.parse(init.body as string)).toMatchObject({ model: 'before' })
  })
})

describe('provider failures and cancellation', () => {
  it('fails with an actionable missing-credential code', async () => {
    await expect(provider({
      ...options,
      apiKey: '',
      apiKeyEnv: credentialRef('CUSTOM_GPT_KEY'),
    }).search({ query: 'q' })).rejects.toMatchObject({
      code: 'WEB_PROVIDER_CREDENTIAL_MISSING',
      message: expect.stringContaining('CUSTOM_GPT_KEY'),
    })
  })

  it('maps credential resolver and network failures', async () => {
    await expect(provider({
      ...options,
      apiKey: '',
      resolveApiKey: () => Promise.reject(new Error('vault unavailable')),
    }).search({ query: 'q' })).rejects.toMatchObject({
      code: 'WEB_PROVIDER_ERROR',
      message: expect.stringContaining('vault unavailable'),
    })
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('connection refused'))))
    await expect(provider().search({ query: 'q' })).rejects.toMatchObject({
      code: 'WEB_PROVIDER_ERROR',
      message: expect.stringContaining('connection refused'),
    })
  })

  it('uses the default credential reference when no resolver produces a key', async () => {
    await expect(provider({ ...options, apiKey: '' }).search({ query: 'q' })).rejects.toMatchObject({
      code: 'WEB_PROVIDER_CREDENTIAL_MISSING',
      message: expect.stringContaining('GPT_API_KEY'),
    })
  })

  it.each([
    [{ error: { message: 'rate limited' } }, 'rate limited'],
    [{ error: 'bad request' }, 'bad request'],
    [{ message: 'gateway detail' }, 'gateway detail'],
    [{}, 'OpenAI Responses API error (HTTP 429)'],
  ] as const)('maps JSON HTTP error %#', async (body, message) => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(body, { status: 429 })))
    await expect(provider().search({ query: 'q' })).rejects.toMatchObject({
      code: 'WEB_PROVIDER_ERROR',
      message,
    })
  })

  it('keeps the HTTP status when an error or success body is not JSON', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('upstream', { status: 503 })))
    await expect(provider().search({ query: 'q' })).rejects.toMatchObject({
      message: 'OpenAI Responses API error (HTTP 503)',
    })
    vi.stubGlobal('fetch', vi.fn(async () => new Response('not json', { status: 200 })))
    await expect(provider().search({ query: 'q' })).rejects.toMatchObject({
      code: 'WEB_PROVIDER_ERROR',
      message: expect.stringContaining('unprocessable response body'),
    })
  })

  it('stops before resolution or dispatch when already aborted', async () => {
    const resolveApiKey = vi.fn(async () => 'late-key')
    const recordRequest = vi.fn()
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const controller = new AbortController()
    controller.abort(new Error('caller stopped'))
    await expect(provider({ ...options, apiKey: '', resolveApiKey, recordRequest })
      .search({ query: 'q' }, controller.signal)).rejects.toMatchObject({ code: 'WEB_ABORTED' })
    expect(resolveApiKey).not.toHaveBeenCalled()
    expect(recordRequest).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('aborts pending credential resolution and fetch cancellation', async () => {
    const controller = new AbortController()
    const pending = provider({
      ...options,
      apiKey: '',
      resolveApiKey: () => new Promise<string>(() => {}),
    }).search({ query: 'q' }, controller.signal)
    controller.abort(new Error('timeout'))
    await expect(pending).rejects.toMatchObject({ code: 'WEB_ABORTED' })

    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new DOMException('aborted', 'AbortError'))))
    await expect(provider().search({ query: 'q' })).rejects.toMatchObject({ code: 'WEB_ABORTED' })
  })

  it('settles abortable credential success and failure with an active signal', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(successfulResponse())))
    const signal = new AbortController().signal
    await expect(provider({
      ...options,
      apiKey: '',
      resolveApiKey: () => Promise.resolve('resolved-key'),
    }).search({ query: 'q' }, signal)).resolves.toMatchObject({ truncated: false })
    await expect(provider({
      ...options,
      apiKey: '',
      resolveApiKey: () => Promise.reject(new Error('resolver rejected')),
    }).search({ query: 'q' }, signal)).rejects.toMatchObject({
      code: 'WEB_PROVIDER_ERROR',
      message: expect.stringContaining('resolver rejected'),
    })
  })

  it('observes cancellation triggered synchronously by credential resolution', async () => {
    const controller = new AbortController()
    await expect(provider({
      ...options,
      apiKey: '',
      resolveApiKey: () => {
        controller.abort(new Error('resolver cancelled'))
        return Promise.resolve('unused-key')
      },
    }).search({ query: 'q' }, controller.signal)).rejects.toMatchObject({ code: 'WEB_ABORTED' })
  })

  it('treats aborts while parsing both success and error bodies as cancellation', async () => {
    const success = {
      ok: true,
      status: 200,
      json: () => Promise.reject(new DOMException('aborted', 'AbortError')),
    }
    vi.stubGlobal('fetch', vi.fn(async () => success as Response))
    await expect(provider().search({ query: 'q' })).rejects.toMatchObject({ code: 'WEB_ABORTED' })
    const failure = {
      ok: false,
      status: 500,
      json: () => Promise.reject(new DOMException('aborted', 'AbortError')),
    }
    vi.stubGlobal('fetch', vi.fn(async () => failure as Response))
    await expect(provider().search({ query: 'q' })).rejects.toMatchObject({ code: 'WEB_ABORTED' })
  })
})

class MemoryCredentials extends CredentialProvider {
  constructor(ctx: Context, private readonly value: string) {
    super(ctx)
  }

  resolve(_ref: CredentialRef): Promise<ResolvedCredential | undefined> {
    return Promise.resolve({ value: this.value, source: 'test' })
  }

  describe(_ref: CredentialRef): Promise<CredentialInfo> {
    return Promise.resolve({ configured: true, source: 'test', writable: false })
  }

  set(_ref: CredentialRef, _value: string): Promise<void> {
    return Promise.reject(new Error('read only'))
  }

  unset(_ref: CredentialRef): Promise<void> {
    return Promise.reject(new Error('read only'))
  }
}

class InitiatorAgents extends Service {
  constructor(ctx: Context, readonly append: ReturnType<typeof vi.fn>) {
    super(ctx, 'agents')
  }

  currentInitiator(): { session: { append: ReturnType<typeof vi.fn> } } {
    return { session: { append: this.append } }
  }
}

describe('Cordis plugin registration', () => {
  it('resolves the DSH credential, records the request, and disposes the provider', async () => {
    const ctx = new Context()
    await ctx.plugin(WebRuntime, { searchProvider: OPENAI_PROVIDER_ID })
    await ctx.plugin(MemoryCredentials, 'stored-key')
    const append = vi.fn()
    await ctx.plugin(InitiatorAgents, append)
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(successfulResponse())))
    const fiber = await ctx.plugin(openAIPlugin, {
      apiKeyEnv: 'GPT_API_KEY',
      baseURL: 'https://proxy.test/v1',
      model: 'gpt-search-test',
      maxOutputTokens: 256,
    })
    await expect(ctx.web.search({ query: 'q' })).resolves.toMatchObject({ truncated: false })
    expect(append).toHaveBeenCalledWith(
      'web/openai-search-llm-request',
      expect.objectContaining({ endpoint: 'https://proxy.test/v1/responses' }),
    )
    await fiber.dispose()
    await expect(ctx.web.search({ query: 'q' })).rejects.toMatchObject({
      code: 'WEB_PROVIDER_CONFIGURED_MISSING',
    })
    await ctx.fiber.dispose()
  })

  it('uses launch environment fallback and schema defaults without a credentials service', async () => {
    process.env.GPT_API_KEY = 'ambient-key'
    const ctx = new Context()
    await ctx.plugin(WebRuntime, { searchProvider: OPENAI_PROVIDER_ID })
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(successfulResponse())))
    await ctx.plugin(openAIPlugin, { model: 'gpt-search-test' })
    await ctx.web.search({ query: 'q' })
    const fetchMock = vi.mocked(globalThis.fetch)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.openai.com/v1/responses')
    expect(init.headers).toMatchObject({ authorization: 'Bearer ambient-key' })
    expect(JSON.parse(init.body as string)).toMatchObject({ max_output_tokens: 4096 })
    await ctx.fiber.dispose()
  })

  it('supports direct apply defaults, an empty literal, and missing ambient credentials', async () => {
    process.env.GPT_API_KEY = 'ambient-direct-key'
    const ctx = new Context()
    await ctx.plugin(WebRuntime, { searchProvider: OPENAI_PROVIDER_ID })
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(successfulResponse())))
    openAIPlugin.apply(ctx, {
      model: 'gpt-search-test',
      apiKey: '',
    })
    await expect(ctx.web.search({ query: 'q' })).resolves.toMatchObject({ truncated: false })
    await ctx.fiber.dispose()

    delete process.env.GPT_API_KEY
    const missing = new Context()
    await missing.plugin(WebRuntime, { searchProvider: OPENAI_PROVIDER_ID })
    openAIPlugin.apply(missing, { model: 'gpt-search-test' })
    await expect(missing.web.search({ query: 'q' })).rejects.toMatchObject({
      code: 'WEB_PROVIDER_CREDENTIAL_MISSING',
    })
    await missing.fiber.dispose()
  })

  it('supports direct apply with a literal key and explicit transport values', async () => {
    const ctx = new Context()
    await ctx.plugin(WebRuntime, { searchProvider: OPENAI_PROVIDER_ID })
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(successfulResponse())))
    openAIPlugin.apply(ctx, {
      apiKey: 'literal-key',
      apiKeyEnv: 'CUSTOM_KEY',
      baseURL: 'https://explicit.test/v2',
      model: 'explicit-model',
      maxOutputTokens: 77,
    })
    await ctx.web.search({ query: 'q' })
    const [url, init] = vi.mocked(globalThis.fetch).mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://explicit.test/v2/responses')
    expect(init.headers).toMatchObject({ authorization: 'Bearer literal-key' })
    expect(JSON.parse(init.body as string)).toMatchObject({ model: 'explicit-model', max_output_tokens: 77 })
    await ctx.fiber.dispose()
  })

  it('contains a provider-level strict mapping failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({
      status: 'completed',
      output: [{ type: 'message', content: [{ type: 'output_text', text: 'prose only' }] }],
    })))
    await expect(provider().search({ query: 'q' })).rejects.toMatchObject({ code: 'WEB_PROVIDER_ERROR' })
  })

  it('rejects invalid required model and token config', async () => {
    const ctx = new Context()
    await ctx.plugin(WebRuntime, { searchProvider: OPENAI_PROVIDER_ID })
    await expect(ctx.plugin(openAIPlugin, {} as openAIPlugin.Config)).rejects.toThrow(/model missing required value/)
    await expect(ctx.plugin(openAIPlugin, { model: 'gpt', maxOutputTokens: 0 })).rejects.toThrow(/maxOutputTokens/)
    await ctx.fiber.dispose()
  })
})
