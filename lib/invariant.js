//#region src/invariant.ts
const PACKAGE_NAME = "dsh-web-search-openai";
/** Cordis companion plugin name. */
const name = "web-search-openai-invariant";
/** Service required before the companion reserves package ownership. */
const inject = ["invariants"];
/**
* No runtime invariant: the provider owns no authoritative post-dispatch event to relate to its
* pre-dispatch request event; exact envelope equality is enforced at the provider boundary.
*/
const install = () => {};
/** Register this package's invariant companion. */
const apply = (ctx) => Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install));
//#endregion
export { apply, inject, name };
