// The Dodd band: a mod of the dodd plugin (hooks.json `modules`) that draws a row above
// the prompt with whether this session is documented in Dodd, and three buttons that
// run dodd:session-summary, dodd:handoff and dodd:status. docs/widget.md.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Tracked } from '../types'

// The dashboard's API port, always local: the band works with or without a custom domain.
// DODD_DASHBOARD_PORT moves it, as for `dodd start`; a `--port` given to one start isn't saved, so the band can't know it.
// all=1 asks for the full list: the default one hides sessions whose first prompt is
// short (under 30 characters) or missing, which would read as "unknown" here.
// id= asks for this session's row only; a dashboard older than that filter ignores it and
// sends the whole list, which the find below still handles.
const DEFAULT_PORT = '38472'
const sessionsUrl = (port: string, id: string) =>
  `http://localhost:${port}/api/sessions?since=1d&limit=300&all=1&id=${encodeURIComponent(id)}`
// The state changes only when a summary is written, and Summary rechecks on its own:
// every open session polls, so once in five minutes is enough.
const CHECK_EVERY_MS = 5 * 60_000
// The dashboard caches its session list for 30 seconds; look again just after that.
const RECHECK_AFTER_SUMMARY_MS = 35_000

// The widget's colors for the two pieces of text a mod can color: the name and the state.
// The band's own background and outline, and the buttons, are drawn by the desktop app
// and cannot be recolored from a mod (tried in 0.5.0: only the inner Box took a color).
const CORAL = '#ff8f6b'
const STATE = { yes: '#3ddc84', no: '#ffb224', unknown: '#6b7385' } as const

// The two skill buttons run the skill as a command (`$.command.run`), as if its slash
// command were typed: the skill already says where its files go and what it does (the
// summary skill also commits its file), so a paragraph
// repeating that only adds noise to the chat. A prompt starting with "/" is not an
// option: the host refuses `$.prompt.submit` for it. If the command cannot be run, the
// fallback is a plain sentence asking for the skill.
const SUMMARY = {
  command: 'dodd:session-summary',
  fallback: 'Run the dodd:session-summary skill for this session.',
} as const
const HANDOFF = {
  command: 'dodd:handoff',
  fallback: 'Run the dodd:handoff skill for this session.',
} as const

// Status is a skill of this plugin (skills/status/SKILL.md): its instructions live in the
// file, not in the chat, and the band's state goes in as the command's argument.
const STATUS = {
  command: 'dodd:status',
  fallback:
    'Give me a status update on this session: what is done, what we are working on now, and the open action items for you and for me. Then say whether this session is documented in Dodd and up to date. Report only.',
} as const

const runSkill = async (
  $: EngineInterface,
  skill: { command: string; fallback: string },
  args?: string,
) => {
  try {
    await $.command.run(args ? { command: skill.command, args } : { command: skill.command })
  } catch {
    void $.prompt.submit({ text: skill.fallback })
  }
}

const tracked = atom({ plugin: 'dodd', key: 'tracked' } as const, 'unknown' as Tracked)

type SessionRow = { sessionId?: string; tracked?: boolean }

// Whether the dashboard lists this session as tracked, that is documented by a
// session summary. A session the list does not show yet stays unknown, not "no".
const refresh = async ($: EngineInterface) => {
  let result: Tracked = 'unknown'

  try {
    const id = await $.session.id()
    const port = (await $.env.get('DODD_DASHBOARD_PORT')) ?? DEFAULT_PORT
    // `dodd start` refuses such a value too: no dashboard to ask, so the state stays unknown
    if (!/^\d+$/.test(port)) throw new Error('invalid port')
    const res = await $.http.fetch(sessionsUrl(port, id))

    if (res.ok) {
      const row = (JSON.parse(res.text) as SessionRow[]).find(r => r.sessionId === id)

      result = row ? (row.tracked ? 'yes' : 'no') : 'unknown'
    }
  } catch {
    // a refused connection, a policy refusal or a bad body all read as unknown
  }

  await update($, tracked, () => result)
}

// session.start can fire again in the same environment (an enable, a worker respawn):
// the old interval is cancelled first, so one session never polls twice.
let poll: { cancel: () => void } | undefined

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    void refresh($)
    poll?.cancel()
    poll = $.clock.every(CHECK_EVERY_MS, () => void refresh($))

    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) {
      return next(e)
    }

    const state = await read($, tracked)
    const { Box, Button, Text } = $.ui.resolve(e)

    const label =
      state === 'yes' ? '● documented' : state === 'no' ? '● not documented' : '● unknown'

    // The toast comes first: a skill can run for a while, and the press should answer at once.
    const runWithToast = (skill: typeof SUMMARY | typeof HANDOFF, toast: string) => async () => {
      $.ui.toast(toast)
      await runSkill($, skill)
    }

    // The name and the state on the left, the buttons on the right.
    return (
      <Box justifyContent="space-between" alignItems="center" width="100%">
        <Box gap="md" alignItems="center">
          <Text color={CORAL}>Dodd</Text>
          <Text color={STATE[state]}>{label}</Text>
        </Box>
        <Box gap="md" alignItems="center">
          <Button
            key="summarize"
            label="Summary"
            onPress={async () => {
              $.clock.after(RECHECK_AFTER_SUMMARY_MS, () => void refresh($))
              await runWithToast(SUMMARY, 'Dodd: session summary requested')()
            }}
          />
          <Button key="handoff" label="Handoff" onPress={runWithToast(HANDOFF, 'Dodd: handoff requested')} />
          <Button
            key="status"
            label="Status"
            onPress={async () => {
              $.ui.toast('Dodd: status update requested')
              await runSkill($, STATUS, label.replace('● ', ''))
            }}
          />
        </Box>
      </Box>
    )
  })
}
