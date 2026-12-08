import type { Dict } from 'cosmokit'

/**
 * The four states a fiber is in, plus the three transitional ones.
 *
 * Defined here rather than in `fiber.ts` so that the pure functions below can
 * name it without importing the fiber module. `fiber.ts` re-exports it, so the
 * public API does not change.
 */
export const enum FiberState {
  /** Waiting for required services to become available. */
  PENDING,
  /** Executing the component callback or constructor and its initialization effect. */
  LOADING,
  /** Loaded and providing its services. */
  ACTIVE,
  /** Failed during configuration resolution, loading or updating; recovers via `restart()`, `update()` or `registry.replace()`. */
  FAILED,
  /** Permanently disposed; cannot be restarted or updated. */
  DISPOSED,
  /** Waiting for dependent fibers to unload and running registered disposers. */
  UNLOADING,
  /** Applying an update through `internal/update` while continuing to provide its services. */
  UPDATING,
}

/** The epoch of a fiber that has no complete set of providers. */
export const INACTIVE = '__INACTIVE__'

/** The part of an impl that `resolve()` reads: identity for the epoch string. */
export interface Resolvable {
  uid: number
}

/**
 * Compute the epoch of a fiber from the values it reads.
 *
 * This is the S-phase function: it may look at a whole snapshot of the store,
 * which is exactly what the T phase must not do. Keeping it here — with no
 * `this` and no field writes — is what lets the boundary be checked by a type
 * or a linter instead of by reading the call order.
 */
export function resolve(inject: Dict<any>, store: Dict<Resolvable>, revision: number): string {
  let epoch = `${revision}`
  for (const name of Object.keys(inject)) {
    const impl = store[name]
    if (!impl) return INACTIVE
    epoch += ':' + impl.uid
  }
  return epoch
}

/**
 * Decide the state of a fiber from its identity, failure and epoch.
 *
 * Also pure: no `this`, no writes. The order of the checks is the state
 * machine's, not a preference — DISPOSED wins over FAILED, FAILED over ACTIVE.
 */
export function state(uid: number | null, failure: unknown, epoch: string): FiberState {
  if (uid === null) return FiberState.DISPOSED
  if (failure) return FiberState.FAILED
  if (epoch !== INACTIVE) return FiberState.ACTIVE
  return FiberState.PENDING
}
