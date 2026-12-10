// CI 闸：把「清单外 4 类」里能机检的 2 类搬到源码上跑。
//
// 背景：`fiber.ts` 近 12 个月 11 条 fix 里，6 条修的是 27 条清单外的东西（4 类）。
// 补清单（定理 7）后，只有 2 类能上闸：
//   INV-1 别名      ctx.fiber 必须恒等于 fiber 自身（状态只有一个属主）
//   INV-2 epoch 键  epoch 必须是 (revision, impl uids) 的函数
// INV-3 转交归属需要 loader 装置，本机没有；INV-4 拒绝逃逸见下面两条（计数器 + 真场景）。
//
// INV-1 为什么不是「方法体里没有裸 this._」：`fiber.ts` 用
// `parent.extend({ fiber: this })` 建自己的 ctx，所以 `ctx.fiber === self` 由构造保证，
// 裸 `this._` 无害。真正的失效模式是别处覆写 `ctx.fiber`，那由
// `verify/tools/gate-inv-gap.py` 的赋值点闸管；这里管**运行时**是否真的恒等。
import { Context } from '../src/index.ts'
import { expect, describe, it } from 'vitest'

const sleep = (ms = 80) => new Promise((r) => setTimeout(r, ms))

function allFibers(root: Context) {
  const out: any[] = []
  for (const rt of root.registry.values()) for (const f of rt.fibers) out.push(f)
  return out
}

describe('zz inv gap', () => {
  it('INV-1: 每个 fiber 的 ctx.fiber 指回自己', async () => {
    const root = new Context()
    root.use((ctx) => { ctx.provide('a', 1) })
    root.use((ctx) => { ctx.inject(['a'], () => {}) })
    root.use((ctx) => { ctx.plugin((x: any) => { x.provide('b', 2) }) })
    await sleep(120)
    const all = allFibers(root)
    // 先证明装置能读到 1：至少有一个 fiber 被检查
    expect(all.length).toBeGreaterThan(0)
    const divergent = all.filter((f) => f.ctx && f.ctx.fiber !== f)
    expect(divergent.length).toBe(0)
  })

  it('INV-1: isolate 出来的 fiber 同样满足 ctx.fiber === self', async () => {
    // 边界：上面只覆盖 root/provide/inject/plugin，没覆盖 isolate。
    // 用法注意：isolate(<服务名>)，传不存在的名字会让子 context 的 provide 与 root 冲突。
    const root = new Context()
    root.use((ctx) => { ctx.provide('a', 1) })
    await sleep()
    const iso = root.isolate('a')
    iso.use((ctx) => { ctx.provide('a', 2) })
    iso.use((ctx) => { ctx.inject(['a'], () => {}) })
    await sleep(150)
    const all = allFibers(root)
    expect(all.length).toBeGreaterThanOrEqual(2)  // 至少 root 的 + isolate 的
    const failed = all.filter((f) => f.state === 3)
    expect(failed.length).toBe(0)                 // 场景本身不能是坏的
    const divergent = all.filter((f) => f.ctx && f.ctx.fiber !== f)
    expect(divergent.length).toBe(0)
  })

  it('INV-2: 换 provider 后 epoch 必须变（(revision, uids) 的函数）', async () => {
    const root = new Context()
    const p = root.use((ctx) => { ctx.provide('a', { gen: 1 }) })
    await sleep()
    let child: any
    root.use((ctx) => { child = ctx.inject(['a'], () => {}) })
    await sleep()
    const before = child._runner.epoch
    p.dispose()
    await sleep()
    root.use((ctx) => { ctx.provide('a', { gen: 2 }) })
    await sleep(120)
    const after = child._runner.epoch
    expect(before).not.toBe(after)
  })

  it('INV-4 装置自证：计数器能数到 1', () => {
    // 不制造真的未处理拒绝（会让整个 test run 红），只验监听器接线。
    let n = 0
    const h = () => { n++ }
    process.on('unhandledRejection', h)
    process.emit('unhandledRejection', new Error('zz probe: instrument'), Promise.resolve())
    process.off('unhandledRejection', h)
    expect(n).toBe(1)
  })

  it('INV-4: disposer 返回 rejected promise 时不得逃到进程层', async () => {
    let escaped = 0
    const h = () => { escaped++ }
    process.on('unhandledRejection', h)
    const root = new Context()
    root.use((ctx) => {
      ctx.effect(() => () => Promise.reject(new Error('zz probe: disposer rejects')))
    })
    await sleep()
    for (const f of allFibers(root)) { try { f.dispose() } catch {} }
    await sleep(200)
    process.off('unhandledRejection', h)
    expect(escaped).toBe(0)
  })
})
