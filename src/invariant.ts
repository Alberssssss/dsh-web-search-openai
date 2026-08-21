/** Package-owned invariant companion for `dsh-web-search-openai`. */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = 'dsh-web-search-openai'

/** Cordis companion plugin name. */
export const name = 'web-search-openai-invariant'
/** Service required before the companion reserves package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: the provider owns no authoritative post-dispatch event to relate to its
 * pre-dispatch request event; exact envelope equality is enforced at the provider boundary.
 */
const install: InvariantInstaller = () => {}

/** Register this package's invariant companion. */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
