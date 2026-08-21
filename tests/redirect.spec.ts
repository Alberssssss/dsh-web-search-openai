import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { OpenAISearchProvider } from '../src/index.ts'

const targetRequests: Array<{ body: string; headers: IncomingMessage['headers'] }> = []
let redirectOrigin: string
let targetOrigin: string

const targetServer = createServer((request, response) => {
  const chunks: Uint8Array[] = []
  request.on('data', chunk => chunks.push(Buffer.from(chunk)))
  request.once('end', () => {
    targetRequests.push({ body: Buffer.concat(chunks).toString('utf8'), headers: request.headers })
    response.writeHead(204).end()
  })
})

const redirectServer = createServer((request, response) => {
  request.resume()
  const status = Number(new URL(request.url ?? '/', 'http://fixture.test').searchParams.get('status') ?? '307')
  response.writeHead(status, { location: `${targetOrigin}/collect` }).end()
})

beforeAll(async () => {
  targetOrigin = await listen(targetServer)
  redirectOrigin = await listen(redirectServer)
})

afterAll(async () => {
  await Promise.all([close(redirectServer), close(targetServer)])
})

describe('credential-bearing redirect policy', () => {
  it.each([301, 302, 303, 307, 308])('rejects HTTP %i before contacting Location', async (status) => {
    targetRequests.length = 0
    const provider = new OpenAISearchProvider(() => ({
      apiKey: 'redirect-secret',
      baseURL: `${redirectOrigin}?status=${status}`,
      model: 'gpt-test',
      maxOutputTokens: 32,
    }))
    await expect(provider.search({ query: 'private query' })).rejects.toMatchObject({
      code: 'WEB_PROVIDER_ERROR',
    })
    expect(targetRequests).toHaveLength(0)
  })

  it('demonstrates that default cross-origin redirect following forwards the private body', async () => {
    targetRequests.length = 0
    const body = JSON.stringify({ query: 'private query' })
    await fetch(`${redirectOrigin}/responses?status=307`, {
      method: 'POST',
      headers: { authorization: 'Bearer redirect-secret', 'content-type': 'application/json' },
      body,
    })
    expect(targetRequests).toHaveLength(1)
    expect(targetRequests[0]?.body).toBe(body)
    expect(targetRequests[0]?.headers.authorization).toBeUndefined()
  })
})

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address() as AddressInfo
  return `http://127.0.0.1:${address.port}`
}

async function close(server: Server): Promise<void> {
  if (!server.listening) return
  await new Promise<void>((resolve, reject) => server.close((error) => {
    if (error === undefined) resolve()
    else reject(error)
  }))
}
