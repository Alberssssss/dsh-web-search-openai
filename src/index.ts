/** Register an OpenAI Responses native Web Search provider in `ctx.web`. */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-agent'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { launchEnvironmentOf } from '@deepseek-ai/dsh-launch-environment'
import type {} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-web'
import {
  OpenAISearchProvider,
  OPENAI_DEFAULT_BASE_URL,
  OPENAI_DEFAULT_MAX_OUTPUT_TOKENS,
} from './provider.ts'
import type { OpenAISearchProviderOptions } from './provider.ts'

export {
  mapOpenAIResponse,
  OpenAISearchProvider,
  OPENAI_DEFAULT_BASE_URL,
  OPENAI_DEFAULT_MAX_OUTPUT_TOKENS,
  OPENAI_PROVIDER_ID,
} from './provider.ts'
export type { OpenAISearchLlmRequest, OpenAISearchProviderOptions } from './provider.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'web-search-openai'

/** The web capability this provider registers into. */
export const inject = ['web']

const DEFAULT_API_KEY_ENV = 'GPT_API_KEY'

/** Cordis plugin configuration. */
export interface Config {
  /** Literal API key; prefer {@link apiKeyEnv} so configuration files contain no secret. */
  apiKey?: string
  /** Credential reference resolved for each search. Defaults to `GPT_API_KEY`. */
  apiKeyEnv?: string
  /** Responses endpoint base; `/responses` is appended. */
  baseURL?: string
  /** Responses model that supports native Web Search. */
  model: string
  /** Upper bound on generated output tokens. Defaults to 4096. */
  maxOutputTokens?: number
}

export const Config: z<Config> = z.object({
  apiKey: z.string().role('secret'),
  apiKeyEnv: z.string().role('credential-ref').default(DEFAULT_API_KEY_ENV),
  baseURL: z.string().default(OPENAI_DEFAULT_BASE_URL),
  model: z.string().required(),
  maxOutputTokens: z.number().step(1).min(1).default(OPENAI_DEFAULT_MAX_OUTPUT_TOKENS),
})

function resolveOptions(ctx: Context, config: Config): OpenAISearchProviderOptions {
  const apiKeyEnv = credentialRef(config.apiKeyEnv ?? DEFAULT_API_KEY_ENV)
  const literalApiKey = config.apiKey !== undefined && config.apiKey.length > 0
    ? config.apiKey
    : undefined
  return {
    ...literalApiKey === undefined ? {} : { apiKey: literalApiKey },
    resolveApiKey: async () => {
      const credentials = ctx.get('credentials')
      if (credentials !== undefined) return (await credentials.resolve(apiKeyEnv))?.value
      const ambient = launchEnvironmentOf(ctx).get(apiKeyEnv)
      return ambient !== undefined && ambient.value.length > 0 ? ambient.value : undefined
    },
    apiKeyEnv,
    baseURL: config.baseURL ?? OPENAI_DEFAULT_BASE_URL,
    model: config.model,
    maxOutputTokens: config.maxOutputTokens ?? OPENAI_DEFAULT_MAX_OUTPUT_TOKENS,
    recordRequest: (request) => {
      ctx.get('agents')?.currentInitiator()?.session.append(
        'web/openai-search-llm-request',
        request,
      )
    },
  }
}

/** Register the provider; the Cordis fiber owns its registry contribution. */
export function apply(ctx: Context, config: Config): void {
  ctx.web.registerSearchProvider(new OpenAISearchProvider(() => resolveOptions(ctx, config)))
}
