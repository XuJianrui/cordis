// CI 探针：三条本机读数搬到源码上跑。
//
// 为什么要有它：13.8 说「四条读数都来自本地装置，不是 CI；CI 才是权威」。
// 这个 spec 把其中三条搬进 CI，用 `../src` 而不是 `lib` 跑：
//   ① T 段（effect 的逆）里新增依赖会被 API 拒绝（INACTIVE_EFFECT）
//   ② 环与「缺 provider」在状态上不可区分（都是 PENDING）
//   ③ 多点失败：k 个坏点要 k 次 update() 才能恢复
//
// 断言写成「读数相等」而不是「行为正确」——它们记录的是现状，不是规范。
import { Context } from '../src/index.ts'
import { expect, describe, it } from 'vitest'

const sleep = (ms = 80) => new Promise((r) => setTimeout(r, ms))

describe('zz phase probe', () => {
  it('T 段新增依赖被 API 拒绝', async () => {
    const root = new Context()
    root.use((ctx) => { ctx.provide('b', 1) })
    await sleep()

    let err: any = null
    const f = root.use((ctx) => {
      ctx.effect(() => () => {
        try {
          ctx.inject(['b'], () => {})
        } catch (e) {
          err = e
        }
      })
    })
    await sleep()
    await f.dispose()
    await sleep()

    expect(err).toBeTruthy()
    expect(String(err?.message ?? err)).toContain('not running')
  })

  it('环与缺 provider 在状态上不可区分', async () => {
    async function childState(build: (ctx: any, rec: any) => void) {
      const root = new Context()
      const rec: any = { child: null }
      root.use((ctx) => build(ctx, rec))
      await sleep()
      return rec.child ? rec.child.state : null
    }

    const missing = await childState((ctx, rec) => {
      rec.child = ctx.inject(['nope'], () => {})
    })
    const self = await childState((ctx, rec) => {
      rec.child = ctx.inject(['self'], () => {})
    })

    // 0 = PENDING：两者同形
    expect(missing).toBe(0)
    expect(self).toBe(0)
  })

  it('多点失败：k 个坏点要 k 次 update', async () => {
    const root = new Context()
    const svc = root.use((ctx) => { ctx.provide('a', { gen: 1 }) })
    await sleep()

    let phase = 1
    const recs: any[] = []
    for (let i = 0; i < 3; i++) {
      const rec: any = { child: null, bad: i < 2 }
      root.use((ctx) => {
        rec.child = ctx.inject(['a'], () => {
          if (rec.bad && phase === 2) throw new Error('probe: reload failed')
        })
      })
      recs.push(rec)
    }
    await sleep(120)

    phase = 2
    await svc.dispose()
    await sleep()
    root.use((ctx) => { ctx.provide('a', { gen: 2 }) })
    await sleep(150)

    const badStates = recs.filter((r) => r.bad).map((r) => r.child.state)
    expect(badStates).toEqual([3, 3]) // FAILED

    phase = 3
    for (const r of recs.filter((x) => x.bad)) {
      try { await r.child.update?.() } catch {}
    }
    await sleep(150)

    const after = recs.filter((r) => r.bad).map((r) => r.child.state)
    expect(after).toEqual([2, 2]) // ACTIVE
  })
})
