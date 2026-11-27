import { expect, test } from 'claude-code/testing'

import { acknowledge, advance, diffPowers, extractPowers, needsScan } from '../hooks/core'
import type { Extracted, Power, Source } from '../hooks/core'

const ROOT = 'C:\\cache\\demo\\1.0.0'

const moduleReport = (calls: string[], named: string[] = [], tool?: string) => ({
  success: true,
  manifest: { errors: [] },
  contents: [
    {
      errors: [],
      modules: [
        {
          module: './register.ts',
          uses: { events: [], calls, env: { reads: [], writes: [] }, hosts: { named, unread: [] } },
          hooks: tool ? [{ pattern: 'tool.call', matcher: { has: { tool: { is: tool } } } }] : [],
        },
      ],
    },
  ],
  provides: { hooks: [] },
})

const source = (over: Partial<Source> = {}): Source => ({
  report: moduleReport(['ui.toast']),
  hookFiles: [],
  mcpServers: undefined,
  root: ROOT,
  declaresModule: true,
  ...over,
})

const powers = (over: Partial<Source> = {}): Power[] => {
  const result = extractPowers(source(over))
  if ('error' in result) throw new Error(result.error)

  return result.powers
}

const labels = (list: Power[]) => list.map(p => p.label).sort()

test('a new call and a new host are reported as added', () => {
  const diff = diffPowers(
    powers(),
    powers({ report: moduleReport(['ui.toast', 'http.fetch'], ['example.com']) }),
  )

  expect(labels(diff.added)).toEqual(['mod call: $.http.fetch', 'network host: example.com'])
  expect(diff.changed).toEqual([])
})

test('removed powers are not reported', () => {
  const diff = diffPowers(powers({ report: moduleReport(['ui.toast', 'fs.read']) }), powers())

  expect(diff).toEqual({ added: [], changed: [] })
})

test('a hook that moves to another matcher is reported', () => {
  const diff = diffPowers(
    powers({ report: moduleReport([], [], 'Bash') }),
    powers({ report: moduleReport([], [], 'Write') }),
  )

  expect(diff.added.length).toBe(1)
})

const commandHook = (command: string) => ({
  success: true,
  manifest: { errors: [] },
  contents: [],
  provides: { hooks: [{ event: 'SessionStart', matcher: 'startup', type: 'command', command }] },
})

test('an edited hook command is reported as changed', () => {
  const diff = diffPowers(
    powers({ report: commandHook('node a.js'), declaresModule: false }),
    powers({ report: commandHook('node b.js'), declaresModule: false }),
  )

  expect(diff.added).toEqual([])
  expect(labels(diff.changed)).toEqual(['hook on SessionStart (startup): node b.js'])
})

const reserved = {
  success: false,
  manifest: { errors: [{ message: 'Plugin name "claude-x" is reserved: it passes as one of ours.' }] },
  contents: [],
  provides: null,
}

test('a reserved name falls back to the hook files, with the same result', () => {
  const file = {
    hooks: { SessionStart: [{ matcher: 'startup', hooks: [{ type: 'command', command: 'node a.js' }] }] },
  }

  expect(powers({ report: reserved, hookFiles: [file], declaresModule: false })).toEqual(
    powers({ report: commandHook('node a.js'), declaresModule: false }),
  )
})

test('any other validation error makes the plugin unanalyzable', () => {
  const broken = { ...reserved, manifest: { errors: [{ message: 'Unexpected token' }] } }

  expect('error' in extractPowers(source({ report: broken, declaresModule: false }))).toBe(true)
})

test('a declared mod that the report does not describe is unanalyzable', () => {
  expect('error' in extractPowers(source({ report: reserved }))).toBe(true)
})

test('no report at all is unanalyzable', () => {
  expect('error' in extractPowers(source({ report: null }))).toBe(true)
})

test('moving to a new version folder changes nothing', () => {
  const server = (root: string) => ({ db: { command: 'node', args: [`${root}\\server.js`] } })
  const next = 'C:\\cache\\demo\\2.0.0'

  expect(
    diffPowers(
      powers({ mcpServers: server(ROOT) }),
      powers({ mcpServers: server(next), root: next }),
    ),
  ).toEqual({ added: [], changed: [] })
})

test('secrets in an MCP server are never kept, but their change is seen', () => {
  const server = (token: string) => ({
    api: { type: 'http', url: `https://api.example.com/mcp?key=${token}`, headers: { Authorization: token } },
  })
  const before = powers({ mcpServers: server('SECRET-ONE') })
  const after = powers({ mcpServers: server('SECRET-TWO') })

  expect(JSON.stringify(before).includes('SECRET-ONE')).toBe(false)
  expect(labels(diffPowers(before, after).changed)).toEqual(['MCP server "api": https://api.example.com'])
})

const ok = (...keys: string[]): Extracted => ({
  powers: keys.map(key => ({ key, label: key, print: '' })),
})

test('the first record raises no alert', () => {
  const entry = advance(undefined, 'v1', ok('a'))

  expect(entry.pending).toBe(undefined)
  expect(entry.baseline?.length).toBe(1)
})

test('an alert stays, and the old record with it, until acknowledged', () => {
  const alerted = advance(advance(undefined, 'v1', ok('a')), 'v2', ok('a', 'b'))
  const later = advance(alerted, 'v3', ok('a', 'b', 'c'))

  expect(later.baseline?.map(p => p.key)).toEqual(['a'])
  expect(later.pending?.added.map(p => p.key)).toEqual(['b', 'c'])

  const done = acknowledge(later)

  expect(done.pending).toBe(undefined)
  expect(done.baseline?.map(p => p.key)).toEqual(['a', 'b', 'c'])
})

test('a power removed again clears the alert', () => {
  const alerted = advance(advance(undefined, 'v1', ok('a')), 'v2', ok('a', 'b'))

  expect(advance(alerted, 'v3', ok('a')).pending).toBe(undefined)
})

test('a failed analysis keeps the old record and the open alert', () => {
  const alerted = advance(advance(undefined, 'v1', ok('a')), 'v2', ok('a', 'b'))
  const failed = advance(alerted, 'v3', { error: 'boom' })

  expect(failed.failed).toBe('boom')
  expect(failed.baseline).toEqual(alerted.baseline)
  expect(failed.pending).toEqual(alerted.pending)
})

test('only new, updated and failed plugins are scanned', () => {
  const entry = advance(undefined, 'v1', ok('a'))

  expect(needsScan(undefined, 'v1')).toBe(true)
  expect(needsScan(entry, 'v1')).toBe(false)
  expect(needsScan(entry, 'v2')).toBe(true)
  expect(needsScan(advance(entry, 'v2', { error: 'boom' }), 'v2')).toBe(true)
})
