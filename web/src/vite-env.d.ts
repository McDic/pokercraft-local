/// <reference types="vite/client" />

declare const __GIT_HASH__: string
declare const __GIT_TIMESTAMP__: number

/**
 * `src/export/exportRuntime.ts`, bundled to a self-contained IIFE and handed over as
 * source text. See `exportRuntimePlugin` in vite.config.ts. Evaluating it defines
 * `PokercraftExport.mountSituation(root, payload)` and `PokercraftExport.mountDeepDive(root, payload)`.
 */
declare module 'virtual:export-runtime' {
  const source: string
  export default source
}
