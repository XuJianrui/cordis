import { readFileSync } from 'node:fs'
import { Context } from '../src/index.ts'
import { FiberState, INACTIVE, resolve, state } from '../src/resolve.ts'
import { expect, describe, it } from 'vitest'

const sleep = (ms = 60) => new Promise((r) => setTimeout(r, ms))

describe('resolve shadow', () => {
  it('resolve() 与运行时 epoch 一致（独立拼串，不复用实现）', async () => {
    const root = new Context()
    root.use((ctx) => { ctx.provide('a', 1) })
    await sleep()

    let child: any
    root.use((ctx) => { child = ctx.inject(['a'], () => {}) })
    await sleep()

    // 独立拼：revision:impl.uid。若 resolve() 与 _refresh 的拼法分家，这里会红。
    const expected = `${child._revision}:${child._store['a'].uid}`
    expect(child._runner.epoch).toBe(expected)
    expect(resolve(child.inject, child._store, child._revision)).toBe(expected)
  })

  it('缺 provider 时 resolve 返回 INACTIVE，且 state 是 PENDING', async () => {
    const root = new Context()
    let child: any
    root.use((ctx) => { child = ctx.inject(['nope'], () => {}) })
    await sleep()

    expect(resolve(child.inject, child._store, child._revision)).toBe(INACTIVE)
    expect(state(child.uid, child._failure, child._runner.epoch)).toBe(FiberState.PENDING)
    expect(child.state).toBe(FiberState.PENDING)
  })

  it('state() 与运行时状态一致', async () => {
    const root = new Context()
    root.use((ctx) => { ctx.provide('a', 1) })
    await sleep()

    let child: any
    root.use((ctx) => { child = ctx.inject(['a'], () => {}) })
    await sleep()

    expect(state(child.uid, child._failure, child._runner.epoch)).toBe(child.state)
  })

  it('dispose 后 state() 返回 DISPOSED，且优先于 FAILED', async () => {
    const root = new Context()
    const fiber = root.use(() => {})
    await sleep()
    await fiber.dispose()
    await sleep()
    // uid 为 null 时 DISPOSED 胜出，即使 failure 存在
    expect(state(null, { error: new Error('x') }, INACTIVE)).toBe(FiberState.DISPOSED)
    expect(state(null, undefined, '0:1')).toBe(FiberState.DISPOSED)
  })

  it('类型闸：resolve.ts 不 import ./fiber', () => {
    const src = readFileSync(new URL('../src/resolve.ts', import.meta.url), 'utf8')
    // 反向臂：加一行 `import { FiberState } from './fiber.ts'`，这条会红
    expect(src).not.toMatch(/from\s+['"]\.\/fiber(\.ts)?['"]/)
  })
})
