// The `transceiver` pane: one view at a time when narrow (rooms → chat, "New chat", "Settings"); when wide the
// rooms rail and the chat, and a project room's details beside it once asked for. Pure:
// register.tsx's render hook hands in the element table, the model and the handlers.
import type { ElementTable, RenderElement, RenderSurface } from 'claude-code'

import type { PaneHandlers } from './actions'
import { HomeButton } from './kit/home'
import { RoomInfo } from './pane-aside'
import { ChatView } from './pane-chat'
import { AddView, SettingsView } from './pane-forms'
import { Meta, pxOf, type Ctx } from './pane-kit'
import { RoomsColumn } from './pane-list'
import { Sentence, Title } from './pane-type'
import type { PaneModel } from './state-types'
import { lookOf } from './theme'
import { paneWords } from './words-pane'

// From this many cells the rooms stay beside the chat.
export const WIDE_COLUMNS = 104
const RAIL_COLUMNS = 36
const ASIDE_COLUMNS = 33
const PAD = 2
// The "← MODZ" line and the gap under it.
const HOME_ROWS = 2
const MIN_COLUMNS = 24
// With no rooms yet there is nothing to put beside a chat: one column, no wider than reads well.
const SINGLE_MAX_COLUMNS = 72

export type DrawOpts = {
  surface: RenderSurface
  columns: number
  // The pane's height in rows, when the host says it: the chat then stands as tall as the pane, its field at the foot.
  rows?: number
  isLight: boolean
  pin?: boolean
  model: PaneModel
  on: PaneHandlers
  // Given only while the MODZ hub runs: the pane then opens with the way back to it.
  onHome?: () => void
}

function MainView(ctx: Ctx): RenderElement | null {
  const view = ctx.model.view
  if (view === 'add') return AddView(ctx)
  if (view === 'settings') return SettingsView(ctx)
  if (view === 'chat') return ChatView(ctx)
  return null
}

// With nothing picked, the wide middle says what to do rather than stand empty.
function Placeholder(ctx: Ctx): RenderElement {
  const { Box } = ctx.ui
  return (
    <Box key="placeholder" flexDirection="column" gap={1} paddingTop={2}>
      {Title(ctx, { key: 'placeholder-title', text: paneWords().pickChat })}
      {Sentence(ctx, { key: 'placeholder-body', text: paneWords().pickChatBody, paint: 'lo' })}
    </Box>
  )
}

const sized = (ctx: Ctx, columns: number): Ctx => ({ ...ctx, columns, px: pxOf(columns) })

function Wide(ctx: Ctx, pad: number): RenderElement {
  const { Box } = ctx.ui
  const room = ctx.model.view === 'chat' ? ctx.model.rooms.find(r => r.id === ctx.model.activeId) : undefined
  const hasAside = room?.kind === 'project' && ctx.model.isInfoOpen
  const asideColumns = hasAside ? ASIDE_COLUMNS : 0
  const main = sized(ctx, Math.max(MIN_COLUMNS, ctx.columns - RAIL_COLUMNS - asideColumns - pad * 2 - (hasAside ? pad * 2 : 0)))
  const rail = sized(ctx, RAIL_COLUMNS - pad)
  return (
    <Box flexDirection="row" width={ctx.columns}>
      <Box key="rail" flexDirection="column" width={RAIL_COLUMNS} flexShrink={0} paddingX={pad / 2} paddingY={pad}>
        {RoomsColumn(rail)}
      </Box>
      <Box key="main" flexDirection="column" flexGrow={1} paddingX={pad} paddingY={pad / 2}>{MainView(main) ?? Placeholder(main)}</Box>
      {hasAside && room !== undefined
        ? <Box key="aside-col" flexDirection="column" width={ASIDE_COLUMNS} flexShrink={0} paddingX={pad} paddingY={pad}>{RoomInfo(sized(ctx, ASIDE_COLUMNS - pad * 2), room)}</Box>
        : null}
    </Box>
  )
}

function HomeRow(ui: ElementTable, o: { onHome: (() => void) | undefined; pad: number }): RenderElement | null {
  const { Box } = ui
  if (o.onHome === undefined) return null
  return <Box key="home-pad" paddingX={o.pad} paddingTop={o.pad / 2}>{HomeButton(ui, o.onHome, paneWords().title)}</Box>
}

export function drawPane(ui: ElementTable, o: DrawOpts): RenderElement {
  const hasRooms = o.model.rooms.length > 0 || o.model.invites.length > 0
  const columns = Math.max(MIN_COLUMNS, hasRooms ? o.columns : Math.min(o.columns, SINGLE_MAX_COLUMNS))
  const isText = o.surface === 'terminal' || !('Svg' in ui)
  const look = lookOf({ isText, isLight: o.isLight, pin: o.pin })
  const pad = isText ? 0 : PAD
  const isWide = columns >= WIDE_COLUMNS
  const { Box } = ui
  // Inside a room the way back is its own: one back control at a time.
  const home = o.model.view === 'chat' && !isWide ? null : HomeRow(ui, { onHome: o.onHome, pad })
  // Less the pane's own padding above and below, so the field ends inside the pane, not under its fold.
  const rows = o.rows === undefined || isText ? undefined : Math.max(1, o.rows - pad - (home === null ? 0 : HOME_ROWS))
  const ctx: Ctx = { ui, surface: o.surface, look, columns, px: pxOf(columns), isWide, rows, isHomed: o.onHome !== undefined, model: o.model, on: o.on }
  if (isWide) return <Box flexDirection="column" width={columns}>{home}{Wide(ctx, pad)}</Box>
  // No ground of its own: the pane is drawn straight on the app's panel, as the MODZ hub is.
  const inner = sized(ctx, columns - pad * 2)
  return (
    <Box flexDirection="column" gap={1} {...(isText ? { width: columns } : { flexGrow: 1, minWidth: 0 })} paddingX={pad} paddingY={pad / 2}>
      {home}
      {MainView(inner) ?? RoomsColumn(inner)}
      {o.surface === 'mobile' ? Meta(inner, paneWords().phoneNote, 'mobile-note') : null}
    </Box>
  )
}
