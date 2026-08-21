import { readFile } from 'node:fs/promises'
import { Context } from '@deepseek-ai/cordis'
import InvariantRegistry from '@deepseek-ai/dsh-invariants'
import { describe, expect, it } from 'vitest'
import * as invariantPlugin from '../src/invariant.ts'

describe('bundle metadata', () => {
  it('selects the OpenAI provider while preserving the shared web service row', async () => {
    const patch = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
    expect(patch).toContain("name: '@deepseek-ai/dsh-web'")
    expect(patch).toContain('searchProvider: openai-responses')
    expect(patch).toContain('name: dsh-web-search-openai')
    expect(patch).toContain('apiKeyEnv: GPT_API_KEY')
    expect(patch).toContain('baseURL: https://llmapi.imedloop.com/v1')
    expect(patch).toContain('model: gpt-5.6-sol')
    expect(patch).toContain('maxOutputTokens: 4096')
  })

  it('ships built Git-install entries without install-time scripts', async () => {
    const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as {
      main: string
      files: string[]
      scripts: Record<string, string>
      dsh: { bundle: { patch: string } }
    }
    expect(manifest.main).toBe('lib/index.js')
    expect(manifest.files).toContain('lib/index.js')
    expect(manifest.scripts).not.toHaveProperty('prepare')
    expect(manifest.scripts).not.toHaveProperty('preinstall')
    expect(manifest.dsh.bundle.patch).toBe('./cordis.patch.yml')
  })
})

describe('invariant companion', () => {
  it('registers and disposes its package reservation', async () => {
    const ctx = new Context()
    await ctx.plugin(InvariantRegistry)
    const fiber = await ctx.plugin(invariantPlugin)
    await fiber.dispose()
    await ctx.fiber.dispose()
  })
})
