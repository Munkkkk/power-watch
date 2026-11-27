import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { View } from '../types'
import { acknowledge, advance, extractPowers, needsScan } from './core'
import type { Entry, Extracted, Power } from './core'

type Installed = {
  id: string
  version?: string
  scope?: string
  projectPath?: string
  installPath: string
  /** Set when the plugin runs from a local folder instead of its installed copy. */
  readFromFolder?: string
  folderVersion?: string
  lastUpdated?: string
  mcpServers?: Record<string, unknown>
}
type Records = Record<string, Entry & { id: string }>

const BAND_LINES = 4
const EMPTY: View = { alerts: [], failed: [] }
const view = atom({ plugin: 'power-watch', key: 'view' } as const, EMPTY)

const claude = async ($: EngineInterface, args: string[]) => {
  const bin = (await $.env.get('CLAUDE_CODE_EXECPATH')) ?? 'claude'

  return $.process.run([bin, 'plugin', ...args], { timeoutMs: 60_000 })
}

const readJson = async ($: EngineInterface, path: string): Promise<any> =>
  (await $.fs.exists(path)) ? JSON.parse(await $.fs.read(path)) : undefined

const analyze = async ($: EngineInterface, plugin: Installed): Promise<Extracted> => {
  try {
    const root = plugin.readFromFolder ?? plugin.installPath
    const manifestPath = `${root}/.claude-plugin/plugin.json`
    const manifest = await readJson($, manifestPath)
    // Given a folder that also holds a marketplace file, validate skips the mod.
    const { stdout } = await claude($, ['validate', '--json', manifest ? manifestPath : root])
    const report = JSON.parse(stdout)

    const hookFiles: any[] = [await readJson($, `${root}/hooks/hooks.json`)]
    for (const item of [manifest?.hooks ?? []].flat()) {
      hookFiles.push(typeof item === 'string' ? await readJson($, `${root}/${item}`) : { hooks: item.hooks ?? item })
    }

    return extractPowers({
      report,
      hookFiles: hookFiles.filter(Boolean),
      mcpServers: plugin.mcpServers,
      root,
      declaresModule: hookFiles.some(file => (file?.modules?.length ?? 0) > 0),
    })
  } catch (error) {
    return { error: String(error).slice(0, 120) }
  }
}

const lines = (added: Power[], changed: Power[]) => [
  ...added.map(p => `+ ${p.label}`),
  ...changed.map(p => `~ ${p.label}`),
]

const toView = (records: Records): View => {
  const entries = Object.values(records)

  return {
    alerts: entries.flatMap(e =>
      e.pending ? [{ id: e.id, lines: lines(e.pending.added, e.pending.changed) }] : [],
    ),
    failed: entries.filter(e => e.failed !== undefined).map(e => e.id),
  }
}

const load = async ($: EngineInterface) => (await $.store.get('records')) as Records | undefined

const save = async ($: EngineInterface, records: Records) => {
  await $.store.set('records', records)
  await update($, view, () => toView(records))
}

const scan = async ($: EngineInterface) => {
  const listed = await claude($, ['list', '--json'])
  if (listed.exitCode !== 0) throw new Error('claude plugin list failed')
  const installed = JSON.parse(listed.stdout) as Installed[]
  const previous = await load($)
  const records: Records = {}

  for (const plugin of installed) {
    const key = [plugin.id, plugin.scope, plugin.projectPath].filter(Boolean).join('|')
    const stamp = [
      plugin.version,
      plugin.lastUpdated,
      plugin.installPath,
      plugin.readFromFolder,
      plugin.folderVersion,
    ].join('|')
    const entry = previous?.[key]
    records[key] =
      entry && !needsScan(entry, stamp)
        ? entry
        : { ...advance(entry, stamp, await analyze($, plugin)), id: plugin.id }
  }

  await save($, records)
  if (previous === undefined) {
    const count = installed.length
    $.ui.toast(`power-watch: now watching ${count} plugin${count === 1 ? '' : 's'}`)
  }
}

const report = (shown: View) => {
  const alerts = shown.alerts.flatMap(a => [
    `${a.id}`,
    ...a.lines.map(line => `  ${line}`),
    `  Disable: claude plugin disable ${a.id}`,
  ])
  const failed = shown.failed.map(id => `Could not analyze ${id}: its previous record is kept.`)
  if (alerts.length === 0 && failed.length === 0) return 'No pending change.'
  const accept = alerts.length > 0 ? ['Accept these changes: /power-watch ok'] : []

  return [...alerts, ...failed, ...accept].join('\n')
}

export const register: Register = on => {
  let problem: string | undefined
  let queue: Promise<unknown> = Promise.resolve()
  // The scan and the command both rewrite the records: one at a time.
  const inTurn = <T,>(work: () => Promise<T>): Promise<T> => {
    const result = queue.then(work)
    queue = result.catch(() => undefined)

    return result
  }

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'power-watch',
      description: 'Shows what plugin updates added. "/power-watch ok" accepts the changes.',
    })
    // In the background: the session does not wait for the scan.
    $.clock.after(0, () =>
      inTurn(() => scan($)).then(
        () => {
          problem = undefined
        },
        error => {
          problem = `power-watch: could not check your plugins (${String(error).slice(0, 120)})`
          $.ui.toast(problem)
        },
      ),
    )

    return next(e)
  })

  on('command.run', { command: 'power-watch' }, ($, e) =>
    inTurn(async () => {
      const records = (await load($)) ?? {}
      if (e.args.trim() !== 'ok') {
        return { text: problem ?? report(toView(records)) }
      }
      const count = toView(records).alerts.length
      if (count === 0) return { text: 'Nothing to accept.' }
      const accepted: Records = {}
      for (const [key, entry] of Object.entries(records)) {
        accepted[key] = { ...acknowledge(entry), id: entry.id }
      }
      await save($, accepted)

      return { text: `Accepted changes for ${count} plugin${count === 1 ? '' : 's'}.` }
    }),
  )

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const { alerts, failed } = await read($, view)
    if (e.props.hasSurvey || (alerts.length === 0 && failed.length === 0)) return next(e)
    const { Box, Text } = $.ui.resolve(e)

    return (
      <Box flexDirection="column">
        {alerts.flatMap(alert => [
          <Text bold>power-watch: {alert.id} gained or changed powers</Text>,
          ...alert.lines.slice(0, BAND_LINES).map(line => <Text>  {line}</Text>),
          ...(alert.lines.length > BAND_LINES
            ? [<Text dimColor>  {alert.lines.length - BAND_LINES} more: /power-watch</Text>]
            : []),
          <Text dimColor>  Disable: claude plugin disable {alert.id}</Text>,
        ])}
        {failed.map(id => (
          <Text>power-watch: Could not analyze {id}</Text>
        ))}
        {alerts.length > 0 && <Text dimColor>Accept: /power-watch ok</Text>}
      </Box>
    )
  })
}
