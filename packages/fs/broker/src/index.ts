import type {
  AccessMode,
  DirEntry,
  FsProvider,
  MkdirOptions,
  ReadlinkResult,
  ReadOptions,
  ReadResult,
  RealpathResult,
  RemoveOptions,
  StatOptions,
  Stats,
  Watcher,
  WriteOptions,
  WriteResult,
} from '@cordisjs/fs'
import { BaseFs } from '@cordisjs/fs'
import { Context } from 'cordis'
import type { Awaitable } from 'cosmokit'

/**
 * How a route with more than one provider picks one.
 *
 * - `primary`: the first provider receives writes; reads fall back to the
 *   next one when the first rejects. This is the shape of a rolling update:
 *   the new backend is first, the old one stays readable until it is removed.
 * - `round-robin`: reads rotate over the providers; writes still go to the
 *   first. This is the shape of load balancing over equivalent backends.
 */
export type Strategy = 'primary' | 'round-robin'

/** A prefix and the providers that serve it. */
export interface Route {
  /** Such as `s3://bucket/` or `memory://app/`. Longest match wins. */
  prefix: string
  /** At least one. The first receives writes. */
  providers: FsProvider[]
  /** Defaults to `primary`. */
  strategy?: Strategy
}

export interface Config {
  /** Such as `broker:` or `broker://host/`. */
  mount: string
  routes: Route[]
}

/**
 * A broker that serves one prefix from several providers.
 *
 * This is the fs-side form of the "service multiplexing" that 13.3 决定 3
 * asks for: consumers keep using `ctx.fs` unchanged, and the broker only picks
 * a provider. It declares no capability of its own — the effective capability
 * of a route is what its first provider declares.
 *
 * Boundaries, stated rather than hidden:
 * - A failure that surfaces only after `read()` resolved (a stream that errors
 *   later) cannot fall back; the consumer owns the stream by then.
 * - `watch` is served by the first provider only; a write to another provider
 *   is not reported through it.
 * - Writes never fan out: a route has one writer by construction.
 */
export class Broker extends BaseFs {
  private routes: Route[]
  private cursor = new Map<Route, number>()

  constructor(ctx: Context, config: Config) {
    super(ctx, config)
    this.routes = [...config.routes].sort((a, b) => b.prefix.length - a.prefix.length)
    for (const route of this.routes) {
      if (!route.providers.length) throw new Error(`route ${route.prefix} has no provider`)
      this.cursor.set(route, 0)
    }
  }

  private routeOf(url: URL): Route {
    const href = url.href
    for (const route of this.routes) {
      if (href.startsWith(route.prefix)) return route
    }
    throw new Error(`no route for ${href}`)
  }

  /** The writer of a route; every mutating call goes here. */
  private writer(url: URL): FsProvider {
    return this.routeOf(url).providers[0]
  }

  /** Providers to try for a read: primary order, or a rotation. */
  private readers(url: URL): FsProvider[] {
    const route = this.routeOf(url)
    if ((route.strategy ?? 'primary') === 'primary') return route.providers
    const start = this.cursor.get(route) ?? 0
    this.cursor.set(route, (start + 1) % route.providers.length)
    return [...route.providers.slice(start), ...route.providers.slice(0, start)]
  }

  /** Try each reader until one resolves; the last error is rethrown. */
  private async first<T>(url: URL, call: (provider: FsProvider) => Promise<T> | undefined): Promise<T> {
    let last: unknown
    for (const provider of this.readers(url)) {
      const result = call(provider)
      if (result === undefined) continue
      try {
        return await result
      } catch (error) {
        last = error
      }
    }
    throw last ?? new Error(`no provider can serve ${url.href}`)
  }

  read(url: URL, options: ReadOptions): Promise<ReadResult> {
    return this.first(url, (provider) => provider.read?.(url, options))
  }

  write(
    url: URL,
    body: ReadableStream<Uint8Array>,
    options: Required<Pick<WriteOptions, 'exclusive' | 'atomic'>> & Pick<WriteOptions, 'mode' | 'ifMatch'>,
  ): Promise<WriteResult> {
    const provider = this.writer(url)
    if (!provider.write) throw new Error(`backend cannot write ${url.href}`)
    return provider.write(url, body, options)
  }

  access(url: URL, mode: AccessMode): Promise<void> {
    return this.first(url, (provider) => provider.access?.(url, mode))
  }

  rename(src: URL, dest: URL): Promise<void> {
    const provider = this.writer(src)
    if (!provider.rename) throw new Error(`backend cannot rename ${src.href}`)
    return provider.rename(src, dest)
  }

  remove(url: URL, options: Required<Omit<RemoveOptions, 'force'>>): Promise<void> {
    const provider = this.writer(url)
    if (!provider.remove) throw new Error(`backend cannot remove ${url.href}`)
    return provider.remove(url, options)
  }

  stat(url: URL, options: Required<StatOptions>): Promise<Stats> {
    return this.first(url, (provider) => provider.stat?.(url, options))
  }

  readdir(url: URL): AsyncIterable<DirEntry> {
    const provider = this.routeOf(url).providers[0]
    if (!provider.readdir) throw new Error(`backend cannot readdir ${url.href}`)
    return provider.readdir(url)
  }

  mkdir(url: URL, options: Required<MkdirOptions>): Promise<void> {
    const provider = this.writer(url)
    if (!provider.mkdir) throw new Error(`backend cannot mkdir ${url.href}`)
    return provider.mkdir(url, options)
  }

  copy(src: URL, dest: URL, options: Required<Pick<WriteOptions, 'exclusive' | 'atomic'>>): Promise<void> {
    const provider = this.writer(src)
    if (!provider.copy) throw new Error(`backend cannot copy ${src.href}`)
    return provider.copy(src, dest, options)
  }

  symlink(target: string, url: URL): Promise<void> {
    const provider = this.writer(url)
    if (!provider.symlink) throw new Error(`backend cannot symlink ${url.href}`)
    return provider.symlink(target, url)
  }

  readlink(url: URL): Promise<ReadlinkResult> {
    return this.first(url, (provider) => provider.readlink?.(url))
  }

  realpath(url: URL): Promise<RealpathResult> {
    return this.first(url, (provider) => provider.realpath?.(url))
  }

  watch(watcher: Watcher): () => Awaitable<void> {
    const provider = this.routeOf(watcher.url).providers[0]
    if (!provider.watch) throw new Error(`backend cannot watch ${watcher.url.href}`)
    return provider.watch(watcher)
  }
}

export default Broker
