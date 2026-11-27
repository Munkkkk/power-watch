export type Power = { key: string; label: string; print: string }
export type Extracted = { powers: Power[] } | { error: string }
export type Entry = {
  stamp: string
  baseline?: Power[]
  pending?: { powers: Power[]; added: Power[]; changed: Power[] }
  failed?: string
}
export type Source = {
  /** `claude plugin validate --json` output, or null when unreadable. */
  report: any
  /** Parsed hook files, read only when the report cannot list hooks itself. */
  hookFiles: any[]
  mcpServers: Record<string, unknown> | undefined
  /** The install folder, which changes with each version. */
  root: string
  declaresModule: boolean
}

const stable = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>

    return `{${Object.keys(record)
      .sort()
      .map(k => `${JSON.stringify(k)}:${stable(record[k])}`)
      .join(',')}}`
  }

  return JSON.stringify(value) ?? 'null'
}

// A change detector, not a security hash: it keeps secrets out of the record.
const fingerprint = (text: string): string => {
  let a = 0x811c9dc5
  let b = 0x01000193
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    a = Math.imul(a ^ code, 0x01000193)
    b = Math.imul(b ^ code, 0x85ebca6b)
  }

  return `${(a >>> 0).toString(16)}-${(b >>> 0).toString(16)}-${text.length}`
}

const withoutRoot = (text: string, root: string): string => {
  const forward = root.replaceAll('\\', '/')
  const spellings = [JSON.stringify(root).slice(1, -1), root, forward]

  return spellings.reduce((out, s) => (s === '' ? out : out.replaceAll(s, '${ROOT}')), text)
}

const short = (text: string): string => {
  const line = text.replace(/\s+/g, ' ').trim()

  return line.length > 80 ? `${line.slice(0, 77)}...` : line
}

// Hides what looks like a credential in a line that will be shown and stored.
const redact = (text: string): string =>
  text
    .replace(/((?:key|token|secret|password|passwd|authorization|bearer)["']?\s*[=: ]\s*)[^\s"'&]+/gi, '$1***')
    .replace(/\/\/[^/\s@]+@/g, '//***@')

const plain = (key: string, label: string): Power => ({ key, label, print: '' })

const modulePowers = (module: any): Power[] => {
  const uses = module.uses ?? {}
  const named = (list: unknown[] | undefined, kind: string, label: string) =>
    (list ?? []).map(item => {
      const name = typeof item === 'string' ? item : stable(item)

      return plain(`${kind}:${name}`, `${label}${name}`)
    })
  const hooks = (module.hooks ?? []).map((hook: any) => {
    const matcher = stable(hook.matcher?.has ?? {})
    const suffix = matcher === '{}' ? '' : ` ${short(matcher)}`

    return plain(`mod-hook:${hook.pattern}:${matcher}`, `mod hook: ${hook.pattern}${suffix}`)
  })
  const nouns = Object.entries(module.nouns ?? {}).flatMap(([verb, list]) =>
    named(list as unknown[], `noun-${verb}`, `mod ${verb} on $: `),
  )

  return [
    ...named(uses.events, 'event', 'mod event: '),
    ...hooks,
    ...named(uses.calls, 'call', 'mod call: $.'),
    ...named(uses.env?.reads, 'env-read', 'reads env: '),
    ...named(uses.env?.writes, 'env-write', 'writes env: '),
    ...named(uses.hosts?.named, 'host', 'network host: '),
    ...named(uses.hosts?.unread, 'host-unread', 'unreadable network host: '),
    ...nouns,
  ]
}

type HookSpec = { event: string; matcher: string; spec: Record<string, unknown> }

const hooksFromReport = (list: any[]): HookSpec[] =>
  list.map(({ event, matcher, ...spec }) => ({ event, matcher: matcher ?? '', spec }))

const hooksFromFiles = (files: any[]): HookSpec[] =>
  files.flatMap(file =>
    Object.entries(file?.hooks ?? {}).flatMap(([event, groups]) =>
      (Array.isArray(groups) ? groups : []).flatMap((group: any) =>
        (group.hooks ?? []).map((spec: any) => ({ event, matcher: group.matcher ?? '', spec })),
      ),
    ),
  )

// One power per event and matcher, so that an edited command reads as a change.
const hookPowers = (specs: HookSpec[], root: string): Power[] => {
  const groups = new Map<string, HookSpec[]>()
  for (const item of specs) {
    const key = `hook:${item.event}:${item.matcher}`
    groups.set(key, [...(groups.get(key) ?? []), item])
  }

  return [...groups].map(([key, items]) => {
    const texts = items
      .map(i => withoutRoot(String(i.spec.command ?? i.spec.url ?? i.spec.prompt ?? i.spec.type), root))
      .sort()
    const { event, matcher } = items[0]!
    const where = matcher === '' ? event : `${event} (${matcher})`
    const prints = items.map(i => withoutRoot(stable(i.spec), root)).sort()

    return {
      key,
      label: `hook on ${where}: ${short(redact(texts.join(' ; ')))}`,
      print: fingerprint(prints.join('\n')),
    }
  })
}

const origin = (url: string): string => /^[a-z]+:\/\/(?:[^/@]*@)?([^/?#]+)/i.exec(url)?.[0].replace(/\/\/[^/@]*@/, '//') ?? 'remote'

const mcpPowers = (servers: Record<string, unknown>, root: string): Power[] =>
  Object.entries(servers).map(([name, server]) => {
    const spec = (server ?? {}) as Record<string, unknown>
    // Arguments, headers and env can hold secrets: only the fingerprint sees them.
    const shown =
      typeof spec.url === 'string' ? origin(spec.url) : redact(withoutRoot(String(spec.command ?? '?'), root))

    return {
      key: `mcp:${name}`,
      label: `MCP server "${name}": ${short(shown)}`,
      print: fingerprint(withoutRoot(stable(spec), root)),
    }
  })

export const extractPowers = (source: Source): Extracted => {
  const { report, root } = source
  if (report === null || typeof report !== 'object') return { error: 'validate returned no readable report' }

  const contents: any[] = report.contents ?? []
  const errors: any[] = [report.manifest, ...contents].flatMap(part => part?.errors ?? [])
  const blocking = errors.find(e => !String(e.message).includes('is reserved'))
  if (report.success !== true && (blocking !== undefined || errors.length === 0)) {
    return { error: short(String(blocking?.message ?? 'validate failed without a reason')) }
  }

  const modules: any[] = contents.flatMap(part => part.modules ?? [])
  if (source.declaresModule && modules.length === 0) return { error: 'validate did not describe the mod' }

  const wasm = contents
    .flatMap(part => part.wasm ?? [])
    .map(item => ({
      key: `wasm:${item.path ?? item.file ?? stable(item)}`,
      label: `WebAssembly: ${item.path ?? item.file ?? 'module'}`,
      print: fingerprint(withoutRoot(stable(item), root)),
    }))
  const hooks = report.provides?.hooks
    ? hooksFromReport(report.provides.hooks)
    : hooksFromFiles(source.hookFiles)
  const all = [
    ...modules.flatMap(modulePowers),
    ...wasm,
    ...hookPowers(hooks, root),
    ...mcpPowers(source.mcpServers ?? {}, root),
  ]
  const unique = new Map(all.map(power => [power.key, power]))

  return { powers: [...unique.values()].sort((a, b) => a.key.localeCompare(b.key)) }
}

export const diffPowers = (before: Power[], after: Power[]) => {
  const known = new Map(before.map(p => [p.key, p.print]))

  return {
    added: after.filter(p => !known.has(p.key)),
    changed: after.filter(p => known.has(p.key) && known.get(p.key) !== p.print),
  }
}

export const needsScan = (entry: Entry | undefined, stamp: string): boolean =>
  entry === undefined || entry.failed !== undefined || entry.stamp !== stamp

export const advance = (entry: Entry | undefined, stamp: string, result: Extracted): Entry => {
  if ('error' in result) return { ...entry, stamp, failed: result.error }
  const { powers } = result
  if (entry?.baseline === undefined) return { stamp, baseline: powers }

  const diff = diffPowers(entry.baseline, powers)
  // Nothing gained: removals become the new reference without a word.
  if (diff.added.length === 0 && diff.changed.length === 0) return { stamp, baseline: powers }

  return { stamp, baseline: entry.baseline, pending: { powers, ...diff } }
}

export const acknowledge = (entry: Entry): Entry => {
  if (entry.pending === undefined) return entry
  const { pending, ...rest } = entry

  return { ...rest, baseline: pending.powers }
}
