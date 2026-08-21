/** Provider-private types for the OpenAI Responses API fields consumed by this package. */
/** One URL citation annotation attached to an output-text block. */
export interface OpenAIUrlCitation {
    type: 'url_citation';
    url?: string;
    title?: string | null;
}
/** One assistant output-text block and its source annotations. */
export interface OpenAIOutputText {
    type: 'output_text';
    text?: string | null;
    annotations?: OpenAIUrlCitation[];
}
/** One assistant message returned in a Responses output array. */
export interface OpenAIResponseMessage {
    type: 'message';
    content?: OpenAIOutputText[];
}
/** One server-side web-search call returned in a Responses output array. */
export interface OpenAIWebSearchCall {
    type: 'web_search_call';
}
/** Output entries not consumed by this provider, including reasoning blocks. */
export interface OpenAIOtherOutput {
    type: string;
}
/** Any output entry relevant to tolerant Responses parsing. */
export type OpenAIOutput = OpenAIResponseMessage | OpenAIWebSearchCall | OpenAIOtherOutput;
/** Successful Responses envelope fields consumed by the provider. */
export interface OpenAIResponse {
    status?: string;
    incomplete_details?: {
        reason?: string;
    } | null;
    output?: OpenAIOutput[];
}
/** Error envelope returned by OpenAI-compatible Responses endpoints. */
export interface OpenAIErrorResponse {
    error?: {
        message?: string;
    } | string;
    message?: string;
}
