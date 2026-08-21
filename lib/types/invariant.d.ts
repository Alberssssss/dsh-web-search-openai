/** Package-owned invariant companion for `dsh-web-search-openai`. */
import type { Context } from '@deepseek-ai/cordis';
/** Cordis companion plugin name. */
export declare const name = "web-search-openai-invariant";
/** Service required before the companion reserves package ownership. */
export declare const inject: string[];
/** Register this package's invariant companion. */
export declare const apply: (ctx: Context) => Promise<() => void>;
