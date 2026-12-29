import { expect, test } from 'claude-code/testing'

const BAND = {
  plugin: 'dodd',
  component: 'AbovePrompt',
  props: { hasSurvey: false },
} as const

const sessions = (rows: unknown) => () => ({
  value: { status: 200, ok: true, headers: {}, text: JSON.stringify(rows) },
})

const run = async (
  $: Parameters<Parameters<typeof test>[1]>[0],
  on: Parameters<Parameters<typeof test>[1]>[1],
  answer: () => unknown,
  port?: string,
) => {
  on('env.get', (_, e) => ({ value: e.name === 'DODD_DASHBOARD_PORT' ? port : undefined }))
  on('session.id', () => ({ value: 'me' }))
  on('http.fetch', answer as never)
  on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
}

test('a session the dashboard lists as tracked reads documented', async ($, on) => {
  await run($, on, sessions([{ sessionId: 'me', tracked: true }]))
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect((await ui.find({ type: 'Text', text: /documented/ }))?.text).toBe('● documented')
  await ui.unmount()
})

test('a session listed but not tracked reads not documented', async ($, on) => {
  await run($, on, sessions([{ sessionId: 'me', tracked: false }]))
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect((await ui.find({ type: 'Text', text: /documented/ }))?.text).toBe('● not documented')
  await ui.unmount()
})

test('a session the list does not show stays unknown', async ($, on) => {
  await run($, on, sessions([{ sessionId: 'someone-else', tracked: true }]))
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect((await ui.find({ type: 'Text', text: /unknown/ }))?.text).toBe('● unknown')
  await ui.unmount()
})

test('the band has the three buttons, named Summary, Handoff and Status', async ($, on) => {
  await run($, on, sessions([]))
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  const labels: Record<string, string> = { summarize: 'Summary', handoff: 'Handoff', status: 'Status' }
  for (const key of Object.keys(labels)) {
    const button = await ui.find({ type: 'Button', key })

    expect(button).toBeTruthy()
    expect(button?.text ?? button?.label).toBe(labels[key])
  }
  await ui.unmount()
})

test('the session lookup asks for this session only, junk sessions included', async ($, on) => {
  let asked = ''
  await run($, on, ((_: unknown, e: { url?: string }) => {
    asked = String(e.url ?? '')

    return sessions([])()
  }) as never)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: /unknown/ })).toBeTruthy()
  expect(asked).toContain('all=1')
  expect(asked).toContain('id=me')
  await ui.unmount()
})

test('the band asks the configured port', async ($, on) => {
  const asked: string[] = []
  const answer = ((_: unknown, e: { url?: string }) => {
    asked.push(new URL(String(e.url)).host)

    return sessions([])()
  }) as never

  await run($, on, answer, '40100')
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: /unknown/ })).toBeTruthy()
  expect([...new Set(asked)]).toEqual(['localhost:40100'])
  await ui.unmount()
})

test('without a configured port the band asks 38472', async ($, on) => {
  const asked: string[] = []
  await run($, on, ((_: unknown, e: { url?: string }) => {
    asked.push(new URL(String(e.url)).host)

    return sessions([])()
  }) as never)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: /unknown/ })).toBeTruthy()
  expect([...new Set(asked)]).toEqual(['localhost:38472'])
  await ui.unmount()
})

test('with a value that is no port the band asks nobody', async ($, on) => {
  const asked: string[] = []
  await run($, on, ((_: unknown, e: { url?: string }) => {
    asked.push(String(e.url))

    return sessions([])()
  }) as never, '40100/x')
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: /unknown/ })).toBeTruthy()
  expect(asked).toEqual([])
  await ui.unmount()
})

test('all three buttons run a skill as a command; nothing long is submitted as a prompt', async ($, on) => {
  const commands: { command: string; args: string }[] = []
  const prompts: string[] = []
  on('command.run', (_, e) => {
    commands.push({ command: e.command, args: e.args })

    return { text: '' }
  })
  on('prompt.submit', (_, e) => {
    prompts.push(e.text)

    return { text: e.text }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('clock.after', () => ({ value: undefined }))
  await run($, on, sessions([{ sessionId: 'me', tracked: false }]))
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  for (const key of ['summarize', 'handoff', 'status']) {
    await ui.press({ key })
  }

  expect(commands.map(c => c.command)).toEqual([
    'dodd:session-summary',
    'dodd:handoff',
    'dodd:status',
  ])
  // the status skill gets the band's state as its argument
  expect(commands[2].args).toBe('not documented')
  expect(prompts).toEqual([])
  await ui.unmount()
})

test('when the command cannot run, a button asks in one plain sentence, never starting with a slash', async ($, on) => {
  const prompts: string[] = []
  // no command.run stand-in: the call is refused, as when the engine cannot run it
  on('prompt.submit', (_, e) => {
    prompts.push(e.text)

    return { text: e.text }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('clock.after', () => ({ value: undefined }))
  await run($, on, sessions([]))
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  await ui.press({ key: 'handoff' })
  await ui.press({ key: 'status' })

  expect(prompts).toHaveLength(2)
  expect(prompts[0]).toBe('Run the dodd:handoff skill for this session.')
  expect(prompts[1]).toContain('status update')
  expect(prompts.some(p => p.startsWith('/'))).toBe(false)
  await ui.unmount()
})
