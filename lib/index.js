import z from "@deepseek-ai/schemastery";
import { credentialRef } from "@deepseek-ai/dsh-credentials";
import { launchEnvironmentOf } from "@deepseek-ai/dsh-launch-environment";
import { WebError } from "@deepseek-ai/dsh-web";
//#region src/provider.ts
/** OpenAI Responses native web-search provider for the DSH web capability. */
/** Stable id registered in the DSH web provider registry. */
const OPENAI_PROVIDER_ID = "openai-responses";
/** Official OpenAI API base used when a deployment does not override it. */
const OPENAI_DEFAULT_BASE_URL = "https://api.openai.com/v1";
/** Default generated-token cap for the auxiliary Responses request. */
const OPENAI_DEFAULT_MAX_OUTPUT_TOKENS = 4096;
/** Attribution header sent on every provider request. */
const USER_AGENT = "dsh-web-search-openai/0.1.1";
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function nonBlank(value) {
	return typeof value === "string" && value.trim().length > 0 ? value.trim() : void 0;
}
function citeableUrl(value) {
	const candidate = nonBlank(value);
	if (candidate === void 0 || !URL.canParse(candidate)) return void 0;
	const protocol = new URL(candidate).protocol;
	return protocol === "https:" || protocol === "http:" ? candidate : void 0;
}
/**
* Map completed Responses output to DSH content and deduplicated URL citations.
* @param response - parsed Responses envelope.
* @returns generated answer content and citeable sources.
* @throws {@link WebError} when native search or URL citations are absent.
*/
function mapOpenAIResponse(response) {
	if (response.status !== void 0 && response.status !== "completed") {
		const reason = nonBlank(response.incomplete_details?.reason);
		throw new WebError(`OpenAI Responses search did not complete (status: ${response.status}${reason === void 0 ? "" : `; reason: ${reason}`})`, "WEB_PROVIDER_ERROR");
	}
	const output = Array.isArray(response.output) ? response.output : [];
	if (!output.some((item) => isRecord(item) && item.type === "web_search_call")) throw new WebError("OpenAI Responses returned no web_search_call; the endpoint may not support native Web Search", "WEB_PROVIDER_ERROR");
	const textParts = [];
	const sources = [];
	const seen = /* @__PURE__ */ new Set();
	for (const item of output) {
		if (!isRecord(item) || item.type !== "message" || !Array.isArray(item.content)) continue;
		for (const block of item.content) {
			if (!isRecord(block) || block.type !== "output_text") continue;
			const text = nonBlank(block.text);
			if (text !== void 0) textParts.push(text);
			if (!Array.isArray(block.annotations)) continue;
			for (const annotation of block.annotations) {
				if (!isRecord(annotation) || annotation.type !== "url_citation") continue;
				const url = citeableUrl(annotation.url);
				if (url === void 0 || seen.has(url)) continue;
				seen.add(url);
				const title = nonBlank(annotation.title);
				sources.push({
					url,
					...title === void 0 ? {} : { title }
				});
			}
		}
	}
	if (sources.length === 0) throw new WebError("OpenAI Responses native Web Search returned no usable URL citations", "WEB_PROVIDER_ERROR");
	const content = textParts.join("\n").trim();
	return {
		...content.length === 0 ? {} : { content },
		sources,
		truncated: false
	};
}
/** OpenAI Responses-backed search provider; credential-bearing redirects are rejected. */
var OpenAISearchProvider = class {
	resolveOptions;
	id = OPENAI_PROVIDER_ID;
	/**
	* @param resolveOptions - options for the next operation; one call uses one snapshot.
	*/
	constructor(resolveOptions) {
		this.resolveOptions = resolveOptions;
	}
	available() {
		const options = this.resolveOptions();
		return ((options.apiKey?.length ?? 0) > 0 || options.resolveApiKey !== void 0) && URL.canParse(options.baseURL) && options.model.trim().length > 0 && isPositiveInteger(options.maxOutputTokens);
	}
	async search(request, signal) {
		const options = this.resolveOptions();
		const apiKey = await this.apiKey(options, signal);
		throwIfSearchAborted(signal);
		const endpoint = responsesEndpoint(options.baseURL);
		const body = {
			model: options.model,
			input: `Search the web for the following query and cite the sources you use:\n${request.query}`,
			tools: [{ type: "web_search" }],
			max_output_tokens: options.maxOutputTokens
		};
		options.recordRequest?.({
			endpoint,
			body
		});
		throwIfSearchAborted(signal);
		let response;
		try {
			response = await fetch(endpoint, {
				method: "POST",
				redirect: "error",
				headers: {
					"authorization": `Bearer ${apiKey}`,
					"content-type": "application/json",
					"accept": "application/json",
					"user-agent": USER_AGENT
				},
				body: JSON.stringify(body),
				...signal === void 0 ? {} : { signal }
			});
		} catch (error) {
			if (signal?.aborted === true || isAbortError(error)) throw searchAborted(signal, error);
			throw new WebError(`OpenAI Responses search request failed: ${String(error)}`, "WEB_PROVIDER_ERROR", { cause: error });
		}
		if (!response.ok) {
			let message = `OpenAI Responses API error (HTTP ${response.status})`;
			try {
				const parsed = await response.json();
				const detail = typeof parsed.error === "string" ? parsed.error : parsed.error?.message ?? parsed.message;
				if (detail !== void 0 && detail.length > 0) message = detail;
			} catch (error) {
				if (signal?.aborted === true || isAbortError(error)) throw searchAborted(signal, error);
			}
			throw new WebError(message, "WEB_PROVIDER_ERROR");
		}
		try {
			return mapOpenAIResponse(await response.json());
		} catch (error) {
			if (signal?.aborted === true || isAbortError(error)) throw searchAborted(signal, error);
			if (error instanceof WebError) throw error;
			throw new WebError(`OpenAI Responses returned an unprocessable response body: ${String(error)}`, "WEB_PROVIDER_ERROR", { cause: error });
		}
	}
	/** Resolve one operation's key without retaining it between searches. */
	async apiKey(options, signal) {
		throwIfSearchAborted(signal);
		if (options.apiKey !== void 0 && options.apiKey.length > 0) return options.apiKey;
		let resolved;
		try {
			resolved = await abortable(options.resolveApiKey?.() ?? Promise.resolve(void 0), signal);
		} catch (error) {
			if (signal?.aborted === true || isAbortError(error)) throw searchAborted(signal, error);
			throw new WebError(`OpenAI search credential resolution failed: ${String(error)}`, "WEB_PROVIDER_ERROR", { cause: error });
		}
		if (resolved !== void 0 && resolved.length > 0) return resolved;
		const ref = options.apiKeyEnv ?? "GPT_API_KEY";
		throw new WebError(`OpenAI Responses search has no API key for "${ref}"; store it through the DSH credentials service, export it in the launching environment, or set a literal "apiKey" in this plugin config`, "WEB_PROVIDER_CREDENTIAL_MISSING");
	}
};
function responsesEndpoint(baseURL) {
	return new URL("responses", baseURL.endsWith("/") ? baseURL : `${baseURL}/`).toString();
}
function abortable(operation, signal) {
	if (signal === void 0) return operation;
	if (signal.aborted) return Promise.reject(searchAborted(signal));
	return new Promise((resolve, reject) => {
		const onAbort = () => {
			reject(searchAborted(signal));
		};
		signal.addEventListener("abort", onAbort, { once: true });
		operation.then((value) => {
			signal.removeEventListener("abort", onAbort);
			resolve(value);
		}, (error) => {
			signal.removeEventListener("abort", onAbort);
			reject(new Error(String(error).replace(/^Error: /u, ""), { cause: error }));
		});
	});
}
function throwIfSearchAborted(signal) {
	if (signal?.aborted === true) throw searchAborted(signal);
}
function searchAborted(signal, fallback) {
	return new WebError("OpenAI Responses search aborted", "WEB_ABORTED", { cause: signal?.aborted === true ? signal.reason : fallback });
}
function isAbortError(error) {
	return error instanceof DOMException && error.name === "AbortError";
}
function isPositiveInteger(value) {
	return Number.isInteger(value) && value > 0;
}
//#endregion
//#region src/index.ts
/** Cordis plugin name used by loader diagnostics. */
const name = "web-search-openai";
/** The web capability this provider registers into. */
const inject = ["web"];
const DEFAULT_API_KEY_ENV = "GPT_API_KEY";
const Config = z.object({
	apiKey: z.string().role("secret"),
	apiKeyEnv: z.string().role("credential-ref").default(DEFAULT_API_KEY_ENV),
	baseURL: z.string().default(OPENAI_DEFAULT_BASE_URL),
	model: z.string().required(),
	maxOutputTokens: z.number().step(1).min(1).default(OPENAI_DEFAULT_MAX_OUTPUT_TOKENS)
});
function resolveOptions(ctx, config) {
	const apiKeyEnv = credentialRef(config.apiKeyEnv ?? DEFAULT_API_KEY_ENV);
	const literalApiKey = config.apiKey !== void 0 && config.apiKey.length > 0 ? config.apiKey : void 0;
	return {
		...literalApiKey === void 0 ? {} : { apiKey: literalApiKey },
		resolveApiKey: async () => {
			const credentials = ctx.get("credentials");
			if (credentials !== void 0) return (await credentials.resolve(apiKeyEnv))?.value;
			const ambient = launchEnvironmentOf(ctx).get(apiKeyEnv);
			return ambient !== void 0 && ambient.value.length > 0 ? ambient.value : void 0;
		},
		apiKeyEnv,
		baseURL: config.baseURL ?? "https://api.openai.com/v1",
		model: config.model,
		maxOutputTokens: config.maxOutputTokens ?? 4096,
		recordRequest: (request) => {
			ctx.get("agents")?.currentInitiator()?.session.append("web/openai-search-llm-request", request);
		}
	};
}
/** Register the provider; the Cordis fiber owns its registry contribution. */
function apply(ctx, config) {
	ctx.web.registerSearchProvider(new OpenAISearchProvider(() => resolveOptions(ctx, config)));
}
//#endregion
export { Config, OPENAI_DEFAULT_BASE_URL, OPENAI_DEFAULT_MAX_OUTPUT_TOKENS, OPENAI_PROVIDER_ID, OpenAISearchProvider, apply, inject, mapOpenAIResponse, name };
