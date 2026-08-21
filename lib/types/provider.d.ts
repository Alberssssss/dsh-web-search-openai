/** OpenAI Responses native web-search provider for the DSH web capability. */
import type { WebSearchProvider, WebSearchRequest, WebSearchResult } from '@deepseek-ai/dsh-web';
import type { CredentialRef } from '@deepseek-ai/dsh-credentials';
import type { OpenAIResponse } from './types.ts';
/** Stable id registered in the DSH web provider registry. */
export declare const OPENAI_PROVIDER_ID = "openai-responses";
/** Official OpenAI API base used when a deployment does not override it. */
export declare const OPENAI_DEFAULT_BASE_URL = "https://api.openai.com/v1";
/** Default generated-token cap for the auxiliary Responses request. */
export declare const OPENAI_DEFAULT_MAX_OUTPUT_TOKENS = 4096;
/** Exact secret-free request recorded before one auxiliary search dispatch. */
export interface OpenAISearchLlmRequest {
    /** Fully resolved Responses endpoint. */
    readonly endpoint: string;
    /** Exact JSON body sent to the endpoint. */
    readonly body: {
        readonly model: string;
        readonly input: string;
        readonly tools: readonly [{
            readonly type: 'web_search';
        }];
        readonly max_output_tokens: number;
    };
}
declare module '@deepseek-ai/dsh-session/types' {
    interface SessionEventMap {
        /** Secret-free auxiliary OpenAI Responses web-search request recorded before dispatch. */
        'web/openai-search-llm-request': OpenAISearchLlmRequest;
    }
}
/** Resolved options snapshotted once for each search operation. */
export interface OpenAISearchProviderOptions {
    /** Literal API key; when present it wins over {@link resolveApiKey}. */
    apiKey?: string;
    /** Resolve the current credential for one search. */
    resolveApiKey?: () => Promise<string | undefined>;
    /** Credential reference named by missing-credential diagnostics. */
    apiKeyEnv?: CredentialRef;
    /** Endpoint base; `/responses` is appended. */
    baseURL: string;
    /** Responses model with native Web Search support. */
    model: string;
    /** Upper bound on generated output tokens. */
    maxOutputTokens: number;
    /** Record the secret-free request immediately before dispatch. */
    recordRequest?: (request: OpenAISearchLlmRequest) => void;
}
/**
 * Map completed Responses output to DSH content and deduplicated URL citations.
 * @param response - parsed Responses envelope.
 * @returns generated answer content and citeable sources.
 * @throws {@link WebError} when native search or URL citations are absent.
 */
export declare function mapOpenAIResponse(response: OpenAIResponse): WebSearchResult;
/** OpenAI Responses-backed search provider; credential-bearing redirects are rejected. */
export declare class OpenAISearchProvider implements WebSearchProvider {
    private readonly resolveOptions;
    readonly id = "openai-responses";
    /**
     * @param resolveOptions - options for the next operation; one call uses one snapshot.
     */
    constructor(resolveOptions: () => OpenAISearchProviderOptions);
    available(): boolean;
    search(request: WebSearchRequest, signal?: AbortSignal): Promise<WebSearchResult>;
    /** Resolve one operation's key without retaining it between searches. */
    private apiKey;
}
