/** OpenAI Responses native web-search provider for the DSH web capability. */

import { WebError } from '@deepseek-ai/dsh-web'
import type {
  WebSearchProvider,
  WebSearchRequest,
  WebSearchResult,
  WebSearchSource,
} from '@deepseek-ai/dsh-web'
import type { CredentialRef } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-session'
import type { OpenAIErrorResponse, OpenAIResponse } from './types.ts'

/** Stable id registered in the DSH web provider registry. */
export const OPENAI_PROVIDER_ID = 'openai-responses'

/** Official OpenAI API base used when a deployment does not override it. */
export const OPENAI_DEFAULT_BASE_URL = 'https://api.openai.com/v1'

/** Default generated-token cap for the auxiliary Responses request. */
export const OPENAI_DEFAULT_MAX_OUTPUT_TOKENS = 4096

/** Attribution header sent on every provider request. */
const USER_AGENT = 'dsh-web-search-openai/0.1.1'

/** Exact secret-free request recorded before one auxiliary search dispatch. */
export interface OpenAISearchLlmRequest {
  /** Fully resolved Responses endpoint. */
  readonly endpoint: string
  /** Exact JSON body sent to the endpoint. */
  readonly body: {
    readonly model: string
    readonly input: string
    readonly tools: readonly [{ readonly type: 'web_search' }]
    readonly max_output_tokens: number
  }
}

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /** Secret-free auxiliary OpenAI Responses web-search request recorded before dispatch. */
    'web/openai-search-llm-request': OpenAISearchLlmRequest
  }
}

/** Resolved options snapshotted once for each search operation. */
export interface OpenAISearchProviderOptions {
  /** Literal API key; when present it wins over {@link resolveApiKey}. */
  apiKey?: string
  /** Resolve the current credential for one search. */
  resolveApiKey?: () => Promise<string | undefined>
  /** Credential reference named by missing-credential diagnostics. */
  apiKeyEnv?: CredentialRef
  /** Endpoint base; `/responses` is appended. */
  baseURL: string
  /** Responses model with native Web Search support. */
  model: string
  /** Upper bound on generated output tokens. */
  maxOutputTokens: number
  /** Record the secret-free request immediately before dispatch. */
  recordRequest?: (request: OpenAISearchLlmRequest) => void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonBlank(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

function citeableUrl(value: unknown): string | undefined {
  const candidate = nonBlank(value)
  if (candidate === undefined || !URL.canParse(candidate)) return undefined
  const protocol = new URL(candidate).protocol
  return protocol === 'https:' || protocol === 'http:' ? candidate : undefined
}

/**
 * Map completed Responses output to DSH content and deduplicated URL citations.
 * @param response - parsed Responses envelope.
 * @returns generated answer content and citeable sources.
 * @throws {@link WebError} when native search or URL citations are absent.
 */
export function mapOpenAIResponse(response: OpenAIResponse): WebSearchResult {
  if (response.status !== undefined && response.status !== 'completed') {
    const reason = nonBlank(response.incomplete_details?.reason)
    throw new WebError(
      `OpenAI Responses search did not complete (status: ${response.status}${
        reason === undefined ? '' : `; reason: ${reason}`})`,
      'WEB_PROVIDER_ERROR',
    )
  }
  const output: unknown[] = Array.isArray(response.output) ? response.output : []
  if (!output.some(item => isRecord(item) && item.type === 'web_search_call')) {
    throw new WebError(
      'OpenAI Responses returned no web_search_call; the endpoint may not support native Web Search',
      'WEB_PROVIDER_ERROR',
    )
  }

  const textParts: string[] = []
  const sources: WebSearchSource[] = []
  const seen = new Set<string>()
  for (const item of output) {
    if (!isRecord(item) || item.type !== 'message' || !Array.isArray(item.content)) continue
    for (const block of item.content) {
      if (!isRecord(block) || block.type !== 'output_text') continue
      const text = nonBlank(block.text)
      if (text !== undefined) textParts.push(text)
      if (!Array.isArray(block.annotations)) continue
      for (const annotation of block.annotations) {
        if (!isRecord(annotation) || annotation.type !== 'url_citation') continue
        const url = citeableUrl(annotation.url)
        if (url === undefined || seen.has(url)) continue
        seen.add(url)
        const title = nonBlank(annotation.title)
        sources.push({ url, ...title === undefined ? {} : { title } })
      }
    }
  }
  if (sources.length === 0) {
    throw new WebError(
      'OpenAI Responses native Web Search returned no usable URL citations',
      'WEB_PROVIDER_ERROR',
    )
  }
  const content = textParts.join('\n').trim()
  return {
    ...content.length === 0 ? {} : { content },
    sources,
    truncated: false,
  }
}

/** OpenAI Responses-backed search provider; credential-bearing redirects are rejected. */
export class OpenAISearchProvider implements WebSearchProvider {
  readonly id = OPENAI_PROVIDER_ID

  /**
   * @param resolveOptions - options for the next operation; one call uses one snapshot.
   */
  constructor(private readonly resolveOptions: () => OpenAISearchProviderOptions) {}

  available(): boolean {
    const options = this.resolveOptions()
    return ((options.apiKey?.length ?? 0) > 0 || options.resolveApiKey !== undefined)
      && URL.canParse(options.baseURL)
      && options.model.trim().length > 0
      && isPositiveInteger(options.maxOutputTokens)
  }

  async search(request: WebSearchRequest, signal?: AbortSignal): Promise<WebSearchResult> {
    const options = this.resolveOptions()
    const apiKey = await this.apiKey(options, signal)
    throwIfSearchAborted(signal)
    const endpoint = responsesEndpoint(options.baseURL)
    const body: OpenAISearchLlmRequest['body'] = {
      model: options.model,
      input: `Search the web for the following query and cite the sources you use:\n${request.query}`,
      tools: [{ type: 'web_search' }],
      max_output_tokens: options.maxOutputTokens,
    }
    options.recordRequest?.({ endpoint, body })
    throwIfSearchAborted(signal)

    let response: Response
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'authorization': `Bearer ${apiKey}`,
          'content-type': 'application/json',
          'accept': 'application/json',
          'user-agent': USER_AGENT,
        },
        body: JSON.stringify(body),
        ...signal === undefined ? {} : { signal },
      })
    } catch (error: unknown) {
      if (signal?.aborted === true || isAbortError(error)) throw searchAborted(signal, error)
      throw new WebError(`OpenAI Responses search request failed: ${String(error)}`, 'WEB_PROVIDER_ERROR', { cause: error })
    }

    if (!response.ok) {
      const status = response.status
      let message = `OpenAI Responses API error (HTTP ${status})`
      try {
        const parsed = await response.json() as OpenAIErrorResponse
        const detail = typeof parsed.error === 'string' ? parsed.error : parsed.error?.message ?? parsed.message
        if (detail !== undefined && detail.length > 0) message = detail
      } catch (error: unknown) {
        if (signal?.aborted === true || isAbortError(error)) throw searchAborted(signal, error)
      }
      throw new WebError(message, 'WEB_PROVIDER_ERROR')
    }

    try {
      return mapOpenAIResponse(await response.json() as OpenAIResponse)
    } catch (error: unknown) {
      if (signal?.aborted === true || isAbortError(error)) throw searchAborted(signal, error)
      if (error instanceof WebError) throw error
      throw new WebError(
        `OpenAI Responses returned an unprocessable response body: ${String(error)}`,
        'WEB_PROVIDER_ERROR',
        { cause: error },
      )
    }
  }

  /** Resolve one operation's key without retaining it between searches. */
  private async apiKey(options: OpenAISearchProviderOptions, signal?: AbortSignal): Promise<string> {
    throwIfSearchAborted(signal)
    if (options.apiKey !== undefined && options.apiKey.length > 0) return options.apiKey
    let resolved: string | undefined
    try {
      resolved = await abortable(options.resolveApiKey?.() ?? Promise.resolve(undefined), signal)
    } catch (error: unknown) {
      if (signal?.aborted === true || isAbortError(error)) throw searchAborted(signal, error)
      throw new WebError(
        `OpenAI search credential resolution failed: ${String(error)}`,
        'WEB_PROVIDER_ERROR',
        { cause: error },
      )
    }
    if (resolved !== undefined && resolved.length > 0) return resolved
    const ref = options.apiKeyEnv ?? 'GPT_API_KEY'
    throw new WebError(
      `OpenAI Responses search has no API key for "${ref}"; store it through the DSH credentials service,`
      + ' export it in the launching environment, or set a literal "apiKey" in this plugin config',
      'WEB_PROVIDER_CREDENTIAL_MISSING',
    )
  }
}

function responsesEndpoint(baseURL: string): string {
  return new URL('responses', baseURL.endsWith('/') ? baseURL : `${baseURL}/`).toString()
}

function abortable<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal === undefined) return operation
  if (signal.aborted) return Promise.reject(searchAborted(signal))
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => { reject(searchAborted(signal)) }
    signal.addEventListener('abort', onAbort, { once: true })
    void operation.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(new Error(String(error).replace(/^Error: /u, ''), { cause: error }))
      },
    )
  })
}

function throwIfSearchAborted(signal?: AbortSignal): void {
  if (signal?.aborted === true) throw searchAborted(signal)
}

function searchAborted(signal?: AbortSignal, fallback?: unknown): WebError {
  return new WebError('OpenAI Responses search aborted', 'WEB_ABORTED', {
    cause: signal?.aborted === true ? signal.reason : fallback,
  })
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

function isPositiveInteger(value: number): boolean {
  return Number.isInteger(value) && value > 0
}
