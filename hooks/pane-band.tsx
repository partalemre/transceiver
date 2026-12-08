// A new message, above the prompt, in every session that does not have the pane on screen: one line with the press that opens
// the room, the way the prompt area's other notices read (MODZ DESIGN.md §6). It leaves once the room has been read.
import type { ElementTable, RenderElement, RenderSurface } from 'claude-code'

import type { BandLine } from '../types'
import { ActionRow } from './kit/press'
import { roomMarkPic } from './sig-rows'
import { glyphOf } from './pane-kit'
import type { RoomView } from './state-types'
import { rowTime } from './when'
import { paneWords } from './words-pane'

// The newest room with something unread, while the pane is off screen and this message was not put away.
export function bandOf(o: { rooms: readonly RoomView[]; isShown: boolean; now: number; dismissed: string | null }): BandLine | null {
  if (o.isShown) return null
  const room = o.rooms.find(r => r.unread > 0 && r.lastId !== o.dismissed)
  if (room === undefined) return null
  const name = room.kind === 'project' ? room.repo?.split('/')[1] ?? room.title : room.peerName ?? room.title
  return { roomId: room.id, lastId: room.lastId ?? '', glyph: glyphOf(room), name, preview: room.lastText, time: rowTime(room.lastTs, o.now), unread: room.unread }
}

export type BandOpts = {
  surface: RenderSurface; line: BandLine; theirs: RenderElement | null
  onOpen: () => void; onDismiss: () => void
}

// The desktop's line (kit/press.tsx ActionRow): the room's mark, who wrote and when as words, the one "Open" button,
// and the message under them, cut to one line.
function Row(ui: ElementTable, o: BandOpts): RenderElement {
  const { Box, Button, Text } = ui
  const { line } = o
  if (o.surface === 'terminal' || !('Svg' in ui)) {
    return <Button key="tx-band-open" plain label={`${line.name}: ${line.preview}`} onPress={o.onOpen} />
  }
  const { Svg } = ui
  const head = [
    <Text key="name" bold>{line.name}</Text>,
    <Text key="time" dimColor>{line.time}</Text>,
    <Text key="unread" color="claude" bold>{paneWords().unreadMeta(line.unread)}</Text>,
  ]
  const body = [<Text key="preview" wrap="truncate-end">{line.preview}</Text>]
  const mark = <Svg key="tx-band-mark" {...roomMarkPic({ glyph: line.glyph, name: line.name, paint: 'edit' })} />
  return <Box flexDirection="column" flexGrow={1} flexShrink={1}>{ActionRow(ui, { box: 'tx-band-row', key: 'tx-band-open', label: paneWords().open, mark, head, body, onPress: o.onOpen })}</Box>
}

export function bandTree(ui: ElementTable, o: BandOpts): RenderElement {
  const { Box, Button } = ui
  return (
    <Box flexDirection="column">
      <Box flexDirection="row" alignItems="flex-start" columnGap={1}>
        {Row(ui, o)}
        <Button key="tx-band-dismiss" plain dimColor role="dismiss" label="✕" onPress={o.onDismiss} />
      </Box>
      {o.theirs}
    </Box>
  )
}
