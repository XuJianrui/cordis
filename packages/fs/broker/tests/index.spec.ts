import { Context } from '../../../core/src/index.ts'
import { Fs } from '../../core/src/index.ts'
import { Broker } from '../src/index.ts'
import { expect, describe, it } from 'vitest'

interface MockProvider {
  name: string
  files: Map<string, string>
  reads: number
  writes: number
  read(url: URL, options: any): Promise<{ stream: ReadableStream<Uint8Array> }>
  write(url: URL, body: ReadableStream<Uint8Array>, options: any): Promise<{}>
  stat(url: URL, options: any): Promise<any>
  access(url: URL, mode: any): Promise<void>
}

function mock(name: string, files: Record<string, string> = {}): MockProvider {
  const store = new Map(Object.entries(files))
  return {
    name,
    files: store,
    reads: 0,
    writes: 0,
    async read(url) {
      this.reads++
      const text = store.get(url.pathname)
      if (text === undefined) throw new Error(`${name}: NotFound ${url.pathname}`)
      return { stream: new Blob([text]).stream() }
    },
    async write(url, body) {
      this.writes++
      store.set(url.pathname, await new Response(body).text())
      return {}
    },
    async stat(url) {
      const text = store.get(url.pathname)
      if (text === undefined) throw new Error(`${name}: NotFound ${url.pathname}`)
      return { type: 'file', size: text.length, mtime: new Date(0) }
    },
    async access(url) {
      if (!store.has(url.pathname)) throw new Error(`${name}: NotFound ${url.pathname}`)
    },
  }
}

async function textOf(result: { stream: ReadableStream<Uint8Array> }) {
  return new Response(result.stream).text()
}

function setup(routes: any[]) {
  const root = new Context()
  root.plugin(Fs)
  const broker = new Broker(root, { mount: 'broker://', routes })
  return { root, broker }
}

describe('fs broker', () => {
  it('primary 命中时不回退', async () => {
    const a = mock('a', { '/f.txt': 'from-a' })
    const b = mock('b', { '/f.txt': 'from-b' })
    const { broker } = setup([{ prefix: 'broker://x/', providers: [a, b] }])

    const result = await broker.read(new URL('broker://x/f.txt'), {})
    expect(await textOf(result)).toBe('from-a')
    expect(a.reads).toBe(1)
    expect(b.reads).toBe(0)
  })

  it('primary 拒绝时回退到 fallback', async () => {
    const a = mock('a', {})
    const b = mock('b', { '/f.txt': 'from-b' })
    const { broker } = setup([{ prefix: 'broker://x/', providers: [a, b] }])

    const result = await broker.read(new URL('broker://x/f.txt'), {})
    expect(await textOf(result)).toBe('from-b')
    expect(a.reads).toBe(1)
    expect(b.reads).toBe(1)
  })

  it('write 只写 primary，不扇出', async () => {
    const a = mock('a', {})
    const b = mock('b', {})
    const { broker } = setup([{ prefix: 'broker://x/', providers: [a, b] }])

    await broker.write(new URL('broker://x/new.txt'), new Blob(['hello']).stream(), {
      exclusive: false, atomic: false,
    } as any)

    expect(a.files.get('/new.txt')).toBe('hello')
    expect(b.files.has('/new.txt')).toBe(false)
    expect(a.writes).toBe(1)
    expect(b.writes).toBe(0)
  })

  it('round-robin 让读轮询', async () => {
    const a = mock('a', { '/f.txt': 'from-a' })
    const b = mock('b', { '/f.txt': 'from-b' })
    const { broker } = setup([{ prefix: 'broker://x/', providers: [a, b], strategy: 'round-robin' }])

    const first = await textOf(await broker.read(new URL('broker://x/f.txt'), {}))
    const second = await textOf(await broker.read(new URL('broker://x/f.txt'), {}))
    expect([first, second].sort()).toEqual(['from-a', 'from-b'])
  })

  it('没有匹配前缀时拒绝', async () => {
    const a = mock('a', {})
    const { broker } = setup([{ prefix: 'broker://x/', providers: [a] }])
    await expect(broker.read(new URL('broker://y/f.txt'), {})).rejects.toThrow('no route')
  })
})
