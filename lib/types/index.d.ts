/** Register an OpenAI Responses native Web Search provider in `ctx.web`. */
import type { Context } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
export { mapOpenAIResponse, OpenAISearchProvider, OPENAI_DEFAULT_BASE_URL, OPENAI_DEFAULT_MAX_OUTPUT_TOKENS, OPENAI_PROVIDER_ID, } from './provider.ts';
export type { OpenAISearchLlmRequest, OpenAISearchProviderOptions } from './provider.ts';
/** Cordis plugin name used by loader diagnostics. */
export declare const name = "web-search-openai";
/** The web capability this provider registers into. */
export declare const inject: string[];
/** Cordis plugin configuration. */
export interface Config {
    /** Literal API key; prefer {@link apiKeyEnv} so configuration files contain no secret. */
    apiKey?: string;
    /** Credential reference resolved for each search. Defaults to `GPT_API_KEY`. */
    apiKeyEnv?: string;
    /** Responses endpoint base; `/responses` is appended. */
    baseURL?: string;
    /** Responses model that supports native Web Search. */
    model: string;
    /** Upper bound on generated output tokens. Defaults to 4096. */
    maxOutputTokens?: number;
}
export declare const Config: z<Config>;
/** Register the provider; the Cordis fiber owns its registry contribution. */
export declare function apply(ctx: Context, config: Config): void;
