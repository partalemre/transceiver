// The drawings the pane points at: a room's mark, and the bridge between two computers. Colour says
// state alone (MODZ DESIGN.md §0). Like the hub's, they follow the app they are drawn in unless a palette is pinned.
import { baseline, escapeXml, num, place, textEl, toPic } from './kit/svg-core'
import type { SvgPic } from './kit/svg-core'
import { fitText, textWidth } from './kit/svg-metrics'
import { markOf, monogram, themed } from './sig-ink'
import { glyphPiece, type GlyphName } from './sig-ui'

// A room's mark beside its row's words (kit/press.tsx ActionRow): as tall as the row's first line, so it sits
// level with the name and the button. A person is their monogram, as in the chat; a project, the computers and a
// room still waiting a pixel mark. The words and the press are the pane's own Text and Button, never drawn here.
const ICON = 16
const MONO = 18
export const ROOM_MARK = { width: MONO, height: 28 }

export type RoomMarkOpts = { glyph: GlyphName; name: string; paint: 'warn' | 'edit' | 'mid'; pin?: boolean }

export function roomMarkPic(o: RoomMarkOpts): SvgPic {
  const { width, height } = ROOM_MARK
  const body = o.glyph === 'person'
    ? monogram({ name: o.name, x: 0, y: (height - MONO) / 2, size: MONO })
    : markOf({ name: o.glyph, x: (width - ICON) / 2, y: (height - ICON) / 2, box: ICON, paint: o.paint })
  return themed(toPic({ body, width, height, alt: '' }), o.pin)
}

// A device line, as a hub row: a pixel mark, the name at 13/500, its note at 12 in the quiet ink.
const NAME_X = 28
const NAME = { size: 13, weight: 500 }
const NOTE = { size: 12, weight: 400 }
const GAP = 10
const DEVICE_H = 26
const DEVICE_GAP = 6
const RAIL_X = ICON / 2
const PACKET = 2
const TRAVEL_MS = 520

export type Device = { name: string; note: string; isWaiting: boolean }
export type BridgeOpts = {
  width: number; here: Device; there: Device; alt: string
  // The newest message: naming it is what makes the drawing new, so the one pass runs once per message.
  lastId: string; lastIsMine: boolean; pin?: boolean
}

function deviceRow(o: { device: Device; y: number; width: number }): string {
  const { device, y } = o
  const note = textEl({ x: o.width, y: y + baseline(0, DEVICE_H, NOTE.size), text: device.note, paint: 'lo', ...NOTE, anchor: 'end' })
  const room = o.width - NAME_X - textWidth(device.note, NOTE.size, NOTE.weight) - GAP
  const name = fitText(device.name, room, t => textWidth(t, NAME.size, NAME.weight))
  return [
    place(glyphPiece('laptop', { size: ICON, paint: device.isWaiting ? 'lo' : 'hi', stroke: 1.5 }).body, 0, y + (DEVICE_H - ICON) / 2),
    textEl({ x: NAME_X, y: y + baseline(0, DEVICE_H, NAME.size), text: name, paint: device.isWaiting ? 'lo' : 'hi', ...NAME }),
    note,
  ].join('')
}

function packet(o: BridgeOpts, rail: { from: number; to: number }): string {
  if (o.lastId === '' || o.there.isWaiting) return ''
  const [start, end] = o.lastIsMine ? [rail.from, rail.to] : [rail.to, rail.from]
  const css = [
    `@keyframes tx-go{0%{opacity:0;transform:translateY(0)}20%{opacity:1}80%{opacity:1}100%{opacity:0;transform:translateY(${num(end - start)}px)}}`,
    `.tx-go{opacity:0;animation:tx-go ${TRAVEL_MS}ms cubic-bezier(.2,.8,.2,1) .2s both}`,
    '@media (prefers-reduced-motion: reduce){.tx-go{animation:none}}',
  ].join('')
  return `<style>${css}</style><circle data-id="${escapeXml(o.lastId)}" cx="${RAIL_X}" cy="${num(start)}" r="${PACKET}" class="f-edit tx-go"/>`
}

// The two computers, one to a line so a long name is read whole in a narrow pane, and the line between them: solid once
// both are in, dashed while the other is awaited. A message crossing it is the pane's one moment of motion.
export function bridgePic(o: BridgeOpts): SvgPic {
  const lower = DEVICE_H + DEVICE_GAP
  const rail = { from: (DEVICE_H + ICON) / 2 - 1, to: lower + (DEVICE_H - ICON) / 2 + 1 }
  const isAlone = o.there.isWaiting
  const body = [
    deviceRow({ device: o.here, y: 0, width: o.width }),
    `<path d="M${RAIL_X} ${rail.from}V${rail.to}" class="${isAlone ? 's-lo' : 's-mid'}" stroke-width="1.5" fill="none"${isAlone ? ' stroke-dasharray="2 3"' : ''}/>`,
    deviceRow({ device: o.there, y: lower, width: o.width }),
    packet(o, rail),
  ].join('')
  return themed(toPic({ body, width: o.width, height: lower + DEVICE_H, alt: o.alt }), o.pin)
}
