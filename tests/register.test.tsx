import { expect, mock, test } from 'claude-code/testing'

// One fake plugin whose version and powers the test changes between sessions.
const world = (on: any) => {
  const state = { version: '1.0.0', calls: ['ui.toast'], broken: false, listFails: false, folder: '' }
  const read: string[] = []
  const toasts: string[] = []
  const clock = mock.clock(on)
  mock.store(on)
  mock.env(on, {})
  on('command.register', () => ({ value: { command: 'power-watch' } }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('ui.toast', (_: any, e: any) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)

    return <Text>engine</Text>
  })
  on('fs.exists', () => ({ value: true }))
  on('fs.read', (_: any, e: any) => {
    read.push(String(e.path).split('\\').join('/'))

    return {
      value: String(e.path).endsWith('hooks.json') ? '{"modules":["./register.ts"]}' : '{"name":"demo"}',
    }
  })
  on('process.run', (_: any, e: any) => {
    const isList = e.argv[2] === 'list'
    const list = [
      { id: 'demo@market', version: state.version, scope: 'user', installPath: `/cache/demo/${state.version}`, lastUpdated: state.folder ? 'same' : state.version,
        ...(state.folder ? { version: '1.0.0', installPath: '/cache/demo/1.0.0', readFromFolder: '/src/demo', folderVersion: state.folder } : {}) },
    ]
    const report = {
      success: true,
      manifest: { errors: [] },
      contents: [
        { errors: [], modules: [{ module: './register.ts', uses: { calls: state.calls }, hooks: [] }] },
      ],
      provides: { hooks: [] },
    }
    const stdout = isList ? JSON.stringify(list) : state.broken ? 'boom' : JSON.stringify(report)

    return {
      value: {
        exitCode: isList && state.listFails ? 1 : 0,
        stdout: isList && state.listFails ? '' : stdout,
        stderr: '',
        isStdoutTruncated: false,
        isStderrTruncated: false,
      },
    }
  })

  return { state, toasts, clock, read }
}

const BAND = {
  plugin: 'power-watch',
  component: 'AbovePrompt',
  requestId: 'above-prompt',
  props: { hasSurvey: false, bodyColumns: 80 },
} as const

const start = async ($: any, clock: { advance: (ms: number) => Promise<void> }) => {
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(1)
}

const bandText = async ($: any, surface: 'terminal' | 'desktop') => {
  const ui = await $.ui.mount({ ...BAND, surface })
  const text = (await ui.findAll({ type: 'Text' })).map((n: any) => n.text).join('\n')
  await ui.unmount()

  return text
}

const run = ($: any, args: string) =>
  $.command.run({ command: 'power-watch', args })

test('the first session records plugins and raises no alert', async ($, on) => {
  const { toasts, clock } = world(on)

  await start($, clock)

  expect(toasts).toEqual(['power-watch: now watching 1 plugin'])
  expect(await bandText($, 'terminal')).toBe('engine')
})

test('an update that adds a call raises an alert that stays', async ($, on) => {
  const { state, clock } = world(on)
  await start($, clock)

  state.version = '2.0.0'
  state.calls = ['ui.toast', 'http.fetch']
  await start($, clock)
  await start($, clock)

  for (const surface of ['terminal', 'desktop'] as const) {
    const text = await bandText($, surface)
    expect(text).toContain('demo@market')
    expect(text).toContain('+ mod call: $.http.fetch')
    expect(text).toContain('claude plugin disable demo@market')
    expect(text).toContain('/power-watch ok')
  }
})

test('acknowledging clears the alert for good', async ($, on) => {
  const { state, clock } = world(on)
  await start($, clock)
  state.version = '2.0.0'
  state.calls = ['ui.toast', 'http.fetch']
  await start($, clock)

  const answer = await run($, 'ok')
  await start($, clock)

  expect(answer.text).toContain('Accepted')
  expect(await bandText($, 'desktop')).toBe('engine')
})

test('the command lists every pending power', async ($, on) => {
  const { state, clock } = world(on)
  await start($, clock)
  state.version = '2.0.0'
  state.calls = ['ui.toast', 'a.one', 'a.two', 'a.three', 'a.four', 'a.five']
  await start($, clock)

  expect(await bandText($, 'desktop')).toContain('1 more')
  expect((await run($, '')).text).toContain('+ mod call: $.a.two')
})

test('a plugin that cannot be analyzed is named, never passed over', async ($, on) => {
  const { state, clock } = world(on)
  await start($, clock)
  state.version = '2.0.0'
  state.broken = true
  await start($, clock)

  expect(await bandText($, 'desktop')).toContain('Could not analyze demo@market')
  expect((await run($, '')).text).toContain('Could not analyze demo@market')
})

test('a failure to list plugins is said out loud', async ($, on) => {
  const { state, toasts, clock } = world(on)
  state.listFails = true

  await start($, clock)

  expect(toasts[0]).toContain('could not check your plugins')
  expect((await run($, '')).text).toContain('could not check your plugins')
})

test('a plugin read from its folder is checked there when its version moves', async ($, on) => {
  const { state, clock, read } = world(on)
  state.folder = '1.0.0'
  await start($, clock)

  state.folder = '1.1.0'
  state.calls = ['ui.toast', 'http.fetch']
  await start($, clock)

  expect(read.some(path => path.includes('/src/demo/hooks/hooks.json'))).toBe(true)
  expect(read.some(path => path.includes('/cache/demo'))).toBe(false)
  expect(await bandText($, 'desktop')).toContain('+ mod call: $.http.fetch')
})

test('command answers carry no prefix, since the engine adds one', async ($, on) => {
  const { clock } = world(on)
  await start($, clock)

  for (const args of ['', 'ok']) {
    expect((await run($, args)).text.startsWith('power-watch')).toBe(false)
  }
})
