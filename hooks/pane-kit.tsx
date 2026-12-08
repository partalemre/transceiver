// What every part of the pane draws with: the drawing context, Svg placement, a meta line, a rule, faces for rooms
// and people, and the receipt glyphs.
import type { ElementTable, RenderElement, RenderSurface } from 'claude-code'

import type { BandLine } from '../types'
import type { PaneHandlers } from './actions'
import { waitingText } from './connection'
import { paneMotion, type MoveOpts } from './kit/moving'
import type { Part, SvgPic } from './kit/svg-core'
import { PRESENCE_MS } from './limits'
import { sigPic } from './sig'
import { glyphPiece, rowPart, rulePart, type GlyphName } from './sig-ui'
import type { PaneModel, Receipt, RoomView } from './state-types'
import type { Look } from './theme'

export type BandGlyph = BandLine['glyph']

export type Ctx = {
  ui: ElementTable
  surface: RenderSurface
  look: Look
  // Cells across the part being drawn, and the same in Svg px.
  columns: number
  px: number
  // Two columns (rooms beside the chat) rather than one view at a time.
  isWide: boolean
  // The part's height in rows when the host says it (desktop only).
  rows?: number
  // The MODZ page header is drawn above (kit/home.tsx): it names the page, so the list does not name it again.
  isHomed: boolean
  model: PaneModel
  on: PaneHandlers
}

export const PX_PER_CELL = 9
const MIN_PX = 160

export const isText = (ctx: Ctx): boolean => ctx.look.isText || !('Svg' in ctx.ui)
// A desktop pane reports about 9 px a column; one column is left over, so a drawing never reaches past its edge.
export const pxOf = (columns: number): number => Math.max(MIN_PX, (columns - 1) * PX_PER_CELL)
export const within = (ctx: Ctx, columns: number): Ctx => ({ ...ctx, columns, px: pxOf(columns) })

// The pane's drawings on the desktop (kit/moving.ts): reset as the pane opens, so they cascade in each time.
export const motion = paneMotion()

// `key` names the drawing's one place in the whole pane (a room's, a message's), so it moves with what it draws.
export function SvgOf(ctx: Ctx, pic: SvgPic, key: string, opts?: MoveOpts): RenderElement | null {
  if (!('Svg' in ctx.ui)) return null
  const { Svg } = ctx.ui
  return <Svg key={key} {...motion.pic(key, pic, opts)} />
}

// A Part drawn as its own Svg, or its alt as text where the surface has no Svg.
export function Pic(ctx: Ctx, part: Part, key: string): RenderElement {
  const { Text } = ctx.ui
  return SvgOf(ctx, sigPic(part), key) ?? <Text key={key} {...ctx.look.loText}>{part.alt}</Text>
}

const GLYPH_PX = 16

// One of the boards' glyphs as a small Svg: decoration beside words that say the same.
export function GlyphPic(ctx: Ctx, o: { glyph: GlyphName; paint: string; key: string }): RenderElement {
  const { Text } = ctx.ui
  const part = rowPart({ width: GLYPH_PX, height: GLYPH_PX, left: [glyphPiece(o.glyph, { size: GLYPH_PX, paint: o.paint, stroke: 1.5 })], alt: '' })
  return SvgOf(ctx, sigPic(part), o.key) ?? <Text key={o.key}> </Text>
}

// A press that opens and closes something (MODZ DESIGN.md §0.5b): the button's label is the same on every draw, so a
// desktop can replay a press that woke a sleeping engine onto it; open or closed is the mark beside it.
export function Fold(ctx: Ctx, o: { key: string; label: string; isOpen: boolean; isDim?: boolean; onPress: () => unknown }): RenderElement {
  const { Box, Button, Text } = ctx.ui
  return (
    <Box key={`${o.key}-fold`} flexDirection="row" alignItems="center">
      <Button key={o.key} label={o.label} plain {...(o.isDim === true ? { dimColor: true } : {})} onPress={o.onPress} />
      <Text {...ctx.look.loText}>{o.isOpen ? '▾' : '▸'}</Text>
    </Box>
  )
}

// One line of meta text in text.lo.
export function Meta(ctx: Ctx, text: string, key?: string): RenderElement {
  const { Text } = ctx.ui
  return <Text key={key} {...ctx.look.loText} wrap="wrap">{text}</Text>
}

// A hairline across the part: a rule Svg on the desktop, a line of ─ on the terminal.
export function Rule(ctx: Ctx, key: string): RenderElement {
  const { Text } = ctx.ui
  if (isText(ctx)) return <Text key={key} color={ctx.look.line}>{'─'.repeat(Math.max(1, ctx.columns))}</Text>
  return Pic(ctx, rulePart(ctx.px), key)
}

// A person was here lately: their head moved within PRESENCE_MS.
export const isHere = (room: RoomView, now: number): boolean => room.peerSeenTs > 0 && now - room.peerSeenTs < PRESENCE_MS

// A room's mark in the list: a bare line glyph, its colour left to state (MODZ DESIGN.md §0).
export function glyphOf(room: RoomView): BandGlyph {
  if (room.kind === 'project') return 'branch'
  if (room.kind === 'devices') return 'laptop'
  return room.isWaiting ? 'clock' : 'person'
}

export type ReceiptTone = { glyph: string; color?: string }

// ◷ waiting (with why, while the session may not write), ✓ written, ✓✓ reached them, ✓✓ in Tide once read.
export function receiptTone(ctx: Ctx, receipt: Receipt): ReceiptTone {
  if (receipt === 'pending') {
    return ctx.model.isConnected ? { glyph: '◷', color: ctx.look.lo } : { glyph: `◷ ${waitingText()}`, color: ctx.look.role.warn.fg }
  }
  if (receipt === 'read') return { glyph: '✓✓', color: ctx.look.role.read.fg }
  return { glyph: receipt === 'sent' ? '✓' : '✓✓', color: ctx.look.lo }
}

