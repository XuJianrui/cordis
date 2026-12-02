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

/** A backend and the URL prefix it serves. */
export interface Route {
  /** Such as `s3://bucket/` or `memory://app/`. Longest match wins. */
  prefix: string
  provider: FsProvider
}

export interface Config extends BaseFs.Config {
  routes: Route[]
}

/**
 * A broker that routes every call to one backend by URL prefix.
 *
 * This is the smallest form of the "transparent proxy" that 13.3 决定 3 asks for:
 * consumers keep using `ctx.fs` unchanged, and the broker only picks a backend.
 * It declares no capability of its own — the effective capabilities are those
 * of the routed backend, which `@cordisjs/fs-conformance` can check when the
 * broker is added as a fifth call site.
 */
export class Broker extends BaseFs {
  private routes: Route[]

  constructor(ctx: Context, config: Config) {
    super(ctx, config)
    this.routes = [...config.routes].sort((a, b) => b.prefix.length - a.prefix.length)
  }

  private pick(url: URL): FsProvider {
    const href = url.href
    for (const route of this.routes) {
      if (href.startsWith(route.prefix)) return route.provider
    }
    throw new Error(`no route for ${href}`)
  }

  read(url: URL, options: ReadOptions): Promise<ReadResult> {
    const provider = this.pick(url)
    if (!provider.read) throw new Error(`backend cannot read ${url.href}`)
    return provider.read(url, options)
  }

  write(
    url: URL,
    body: ReadableStream<Uint8Array>,
    options: Required<Pick<WriteOptions, 'exclusive' | 'atomic'>> & Pick<WriteOptions, 'mode' | 'ifMatch'>,
  ): Promise<WriteResult> {
    const provider = this.pick(url)
    if (!provider.write) throw new Error(`backend cannot write ${url.href}`)
    return provider.write(url, body, options)
  }

  access(url: URL, mode: AccessMode): Promise<void> {
    const provider = this.pick(url)
    if (!provider.access) throw new Error(`backend cannot access ${url.href}`)
    return provider.access(url, mode)
  }

  rename(src: URL, dest: URL): Promise<void> {
    const provider = this.pick(src)
    if (!provider.rename) throw new Error(`backend cannot rename ${src.href}`)
    return provider.rename(src, dest)
  }

  remove(url: URL, options: Required<Omit<RemoveOptions, 'force'>>): Promise<void> {
    const provider = this.pick(url)
    if (!provider.remove) throw new Error(`backend cannot remove ${url.href}`)
    return provider.remove(url, options)
  }

  stat(url: URL, options: Required<StatOptions>): Promise<Stats> {
    const provider = this.pick(url)
    if (!provider.stat) throw new Error(`backend cannot stat ${url.href}`)
    return provider.stat(url, options)
  }

  readdir(url: URL): AsyncIterable<DirEntry> {
    const provider = this.pick(url)
    if (!provider.readdir) throw new Error(`backend cannot readdir ${url.href}`)
    return provider.readdir(url)
  }

  mkdir(url: URL, options: Required<MkdirOptions>): Promise<void> {
    const provider = this.pick(url)
    if (!provider.mkdir) throw new Error(`backend cannot mkdir ${url.href}`)
    return provider.mkdir(url, options)
  }

  copy(src: URL, dest: URL, options: Required<Pick<WriteOptions, 'exclusive' | 'atomic'>>): Promise<void> {
    const provider = this.pick(src)
    if (!provider.copy) throw new Error(`backend cannot copy ${src.href}`)
    return provider.copy(src, dest, options)
  }

  symlink(target: string, url: URL): Promise<void> {
    const provider = this.pick(url)
    if (!provider.symlink) throw new Error(`backend cannot symlink ${url.href}`)
    return provider.symlink(target, url)
  }

  readlink(url: URL): Promise<ReadlinkResult> {
    const provider = this.pick(url)
    if (!provider.readlink) throw new Error(`backend cannot readlink ${url.href}`)
    return provider.readlink(url)
  }

  realpath(url: URL): Promise<RealpathResult> {
    const provider = this.pick(url)
    if (!provider.realpath) throw new Error(`backend cannot realpath ${url.href}`)
    return provider.realpath(url)
  }

  watch(watcher: Watcher): () => Awaitable<void> {
    const provider = this.pick(watcher.url)
    if (!provider.watch) throw new Error(`backend cannot watch ${watcher.url.href}`)
    return provider.watch(watcher)
  }
}

export default Broker
