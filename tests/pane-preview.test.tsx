// Draws every state of the pane through the real plugin, for bin/preview: dark and light, a docked pane (narrow,
// 440 px) and a wide one (1120 px), desktop and terminal. Each test prints `@@TREE@@<label>@@<json>`; render.py
// makes the PNGs. The pane's root Box is as wide as the pane, so a PNG shows the true layout.
import { expect, test } from 'claude-code/testing'

import { localDay } from '../hooks/budget'
import type { RoomRecord } from '../hooks/rooms'
import type { RoomSync } from '../hooks/sync'
import { ALPEREN, dmAlperen, dmZeynep, idAt, NOW, projectEliti, room, ROOMS } from './pane-fixtures'
import { mountPane, paneWorld, startSession, type WorldOpts } from './pane-world'

// The test runner prints console output; the hooks environment's typings have no console.
declare const console: { log(text: string): void }

// 440 px and 1120 px at 8 px a cell, as the V2 boards.
const NARROW = 40
const WIDE = 140
const REMOTE = 'git@github.com:partalemre/eliti.git'
const ELSEWHERE = 'git@github.com:partalemre/other.git'

const ALL = [ROOMS.alperen, ROOMS.eliti, ROOMS.zeynep]
// The project's .env query is left for the responder, so the gate really asks GitHub (the world's gh says yes).
const syncs = (o: { isPending?: boolean } = {}): Record<string, RoomSync> =>
  ({ ra: dmAlperen(o), re: projectEliti({ isDenied: false }), rz: dmZeynep() })
// A draft means the day's asks are spent: the budget says 10/10.
const DRAFT = { 'tx.budget': { day: localDay(NOW), byRoom: { re: 10 } }, 'tx.drafts': [{ roomId: 're', qid: idAt(2), question: 'Refresh token neden iki kez yazılıyor?', asker: ALPEREN }] }
// The diff Alperen's agent asked for: an exchange's key is its query's id.
const OPEN_DIFF = `open-tx-${idAt(18)}`
const EMPTY_TITLE = 'Bilgisayarlarını bağla'
const EMPTY_BODY = 'Mac\'in ve Windows bilgisayarın Claude hesabın üzerinden birbirini bulur. Paylaşım yok, yapıştırılacak link yok.'

// Engine 2.1.293 (the desktop app's) refuses a Button without a string label: the whole pane then goes undrawn. And
// since app 18.x a label of blanks or Hangul fillers has no width, so only a 28 px spot takes the click (MODZ
// DESIGN.md §0.5): every button says a word.
type Node = { type?: string; props?: { label?: unknown }; children?: unknown[] }
const BLANK_LABEL = /^[\s\u3164]*$/
function unlabeledButtons(node: unknown): string[] {
  if (node === null || typeof node !== 'object') return []
  const n = node as Node
  const kids = n.children ?? []
  const label = n.props?.label
  const isBad = n.type === 'Button' && (typeof label !== 'string' || BLANK_LABEL.test(label) || kids.some(k => typeof k === 'object' && k !== null))
  return [...(isBad ? [JSON.stringify(n).slice(0, 120)] : []), ...kids.flatMap(unlabeledButtons)]
}

type Tree = { type?: string; props?: Record<string, unknown>; children?: unknown[] }
const nodes = (n: unknown): Tree[] => {
  if (n === null || typeof n !== 'object') return []
  const t = n as Tree
  return [t, ...(t.children ?? []).flatMap(nodes)]
}
const textOf = (n: Tree): string => (n.children ?? []).map(c => (typeof c === 'string' ? c : textOf(c as Tree))).join('')
// Each reading text is a native Text element's own words.
const isInText = (tree: unknown, text: string): boolean => nodes(tree).some(n => n.type === 'Text' && textOf(n).includes(text))

type Shot = {
  label: string
  rooms?: RoomRecord[]
  syncs?: Record<string, RoomSync>
  isBypass?: boolean
  presses?: string[]
  columns?: number
  remote?: string
  artifact?: WorldOpts['artifact']
  extra?: WorldOpts['extra']
  // A text the drawing must hold, and one it must not: what a screen keeps out of the default view.
  sees: string
  hides?: string
  // Titles and sentences that must be native Text, which the host draws in Claude's theme.
  texts?: string[]
}

// A repo's own room nobody else has opened yet: it fills by itself, so it says so instead of offering a link.
const REPO_ROOM = room({ id: 'rg', kind: 'project', repo: 'partalemre/eliti', url: 'git:github.com/partalemre/eliti', title: 'partalemre/eliti', peers: [] })
const DEVICE_ROOM = room({ id: 'rd', kind: 'devices', title: 'Transceiver · Devices', url: 'https://claude.ai/artifact/rd', boxes: ['https://claude.ai/artifact/rd2'] })
const DEVICE_ALONE = room({ id: 'rd', kind: 'devices', title: 'Transceiver · Devices', url: 'https://claude.ai/artifact/rd', boxes: [] })
const PC = `${ALPEREN}@rd2`
function deviceSync(): RoomSync {
  const base = dmAlperen()
  const line = (n: number, author: string, text: string, kind: 'human' | 'agent') => ({ author, message: { v: 1 as const, id: idAt(n), ts: NOW - (30 - n) * 60_000, kind, text } })
  return {
    ...base, peers: { [PC]: { v: 1, head: idAt(21), headTs: NOW - 60_000, seenUpTo: idAt(22), readUpTo: idAt(22), readTs: NOW - 60_000, label: 'DESKTOP-EMRE' } },
    boxOf: { [PC]: 'https://claude.ai/artifact/rd2' }, cursors: { [PC]: NOW }, pending: [],
    entries: [
      line(20, base.selfUid, 'Windows testleri geçiyor mu?', 'human'),
      line(21, PC, '42/42 geçti, build de temiz.', 'agent'),
      line(22, PC, 'Installer çıktısını `dist/` altına aldım, Mac tarafı imzalayabilir.', 'agent'),
      line(23, base.selfUid, 'Tamam, imzalamaya başlıyorum.', 'agent'),
    ],
  }
}

const SHOTS: Shot[] = [
  { label: 'devices-card', rooms: ALL, isBypass: true, sees: 'Bilgisayarlarını bağla' },
  { label: 'devices-row', rooms: [DEVICE_ROOM, ...ALL], syncs: { ...syncs(), rd: deviceSync() }, isBypass: true, sees: 'Bilgisayarlarım', hides: 'bridge-connect' },
  { label: 'devices-chat', rooms: [DEVICE_ROOM, ...ALL], syncs: { ...syncs(), rd: deviceSync() }, isBypass: true, presses: ['open-rd'], sees: 'DESKTOP-EMRE' },
  { label: 'devices-alone', rooms: [DEVICE_ALONE], syncs: { rd: { ...deviceSync(), peers: {}, boxOf: {}, entries: [] } }, isBypass: true, presses: ['open-rd'], sees: 'köprü yaz' },
  { label: 'rooms', isBypass: true, sees: 'Teşekkürler, okudum', hides: 'yoklama' },
  { label: 'empty', rooms: [], syncs: {}, isBypass: true, sees: 'Proje odası', hides: 'join-link', texts: [EMPTY_TITLE, EMPTY_BODY] },
  { label: 'empty-join', rooms: [], syncs: {}, isBypass: true, presses: ['open-join'], sees: 'join-link' },
  { label: 'empty-project', rooms: [], syncs: {}, isBypass: true, presses: ['open-project'], sees: 'partalemre/eliti' },
  { label: 'connect', syncs: syncs({ isPending: true }), sees: 'bu oturumda bir kez izin ver', texts: ['Yazdıkların bekliyor; göndermek için bu oturumda bir kez izin ver.'] },
  { label: 'invite', rooms: [ROOMS.alperen, room({ id: 'ri', status: 'invited' }), { ...ROOMS.eliti, peers: [] }], isBypass: true, sees: 'seninle yazışmak' },
  { label: 'dm', isBypass: true, presses: ['open-ra'], sees: '2 yeni mesaj', hides: 'okundu bilgisi açık' },
  { label: 'dm-waiting', syncs: syncs({ isPending: true }), presses: ['connect-later', 'open-ra'], sees: 'bağlantı bekleniyor' },
  { label: 'project', isBypass: true, presses: ['open-re'], sees: 'Alperen\'in yapay zekâsı', hides: 'Bu oturumun reposu' },
  { label: 'repo-alone', rooms: [REPO_ROOM, ...ALL], syncs: { ...syncs(), rg: { ...dmZeynep(), entries: [], peers: {} } }, isBypass: true, presses: ['open-rg'], sees: 'kendiliğinden gelir', texts: ['Şimdilik burada yalnızca sen varsın'] },
  { label: 'project-open', isBypass: true, presses: ['open-re', OPEN_DIFF], sees: 'makine' },
  { label: 'project-info', isBypass: true, presses: ['open-re', 'info-re'], sees: 'Bu oturumun reposu' },
  { label: 'project-closed', isBypass: true, remote: ELSEWHERE, presses: ['open-re'], sees: 'Yapay zekâlar kapalı' },
  { label: 'project-draft', isBypass: true, presses: ['open-re'], extra: DRAFT, sees: 'onayını bekliyor' },
  { label: 'project-sheet', isBypass: true, presses: ['open-re', 'ask-more-re'], sees: 'sheet-grep' },
  { label: 'project-mode', isBypass: true, presses: ['open-re', 'ask-more-re', 'sheet-grep'], sees: 'Aranacak metin' },
  { label: 'error', isBypass: true, presses: ['open-add', 'add-dm'], artifact: () => ({ deny: 'not now' }), sees: 'Oda açılamadı' },
  { label: 'created', isBypass: true, presses: ['open-add', 'add-dm'], sees: 'Linki kopyala', texts: ['Mesaj kutun hazır: mesajlarının durduğu, sana ait claude.ai sayfası.', 'https://claude.ai/artifact/NEWROOM1x'] },
  { label: 'add', isBypass: true, presses: ['open-add'], sees: 'Linkim var' },
  { label: 'settings', presses: ['open-settings'], sees: 'Nasıl paylaşılır' },
  { label: 'wide', isBypass: true, presses: ['open-ra'], columns: WIDE, sees: 'Gelirim! Saat kaçta?' },
  { label: 'wide-project', isBypass: true, presses: ['open-re'], columns: WIDE, sees: 'Alperen\'in yapay zekâsı', hides: 'Bu oturumun reposu' },
  { label: 'wide-project-info', isBypass: true, presses: ['open-re', 'info-re'], columns: WIDE, extra: DRAFT, sees: 'Bu oturumun reposu' },
  { label: 'wide-empty', rooms: [], syncs: {}, columns: WIDE, sees: 'Bilgisayarlarını bağla' },
  { label: 'wide-rooms', isBypass: true, columns: WIDE, sees: 'Bir sohbet seç' },
]

for (const isLight of [false, true]) {
  for (const surface of ['desktop', 'terminal'] as const) {
    for (const s of SHOTS) {
      const label = `${s.label}${surface === 'terminal' ? '-terminal' : ''}${isLight ? '-light' : ''}`
      test(`preview: ${label}`, async ($: any, on: any) => {
        const world = paneWorld(on, { rooms: s.rooms ?? ALL, syncs: s.syncs ?? syncs(), isLight, artifact: s.artifact, extra: s.extra, remote: s.remote ?? REMOTE })
        await startSession($, world, { isBypass: s.isBypass, surface })
        const ui = await mountPane($, { surface, columns: s.columns ?? NARROW })
        for (const key of s.presses ?? []) await ui.press({ key })
        await world.clock.settle()
        const tree = JSON.stringify(await ui.drawn())
        console.log(`@@TREE@@${label}@@${tree}`)
        expect(tree.includes(s.sees)).toBe(true)
        if (s.hides !== undefined) expect(tree.includes(s.hides)).toBe(false)
        expect(unlabeledButtons(JSON.parse(tree))).toEqual([])
        for (const text of s.texts ?? []) expect(isInText(JSON.parse(tree), text)).toBe(true)
        await ui.unmount()
      })
    }
  }
}

// The line above the prompt while the pane is off screen: the newest unread room, at a docked chat's width and a wide one.
for (const columns of [NARROW, 100]) {
  test(`preview: band-${columns}`, async ($: any, on: any) => {
    const world = paneWorld(on, { rooms: ALL, syncs: syncs(), isShown: false })
    await startSession($, world, { isBypass: true, surface: 'desktop' })
    const band = await $.ui.mount({ plugin: 'transceiver', surface: 'desktop', component: 'AbovePrompt', props: { bodyColumns: columns, hasSurvey: false }, viewport: { columns, rows: 40, isFullscreen: false } })
    await world.clock.settle()
    const tree = JSON.stringify(await band.drawn())
    console.log(`@@TREE@@band-${columns}@@${tree}`)
    expect(isInText(JSON.parse(tree), 'Alperen')).toBe(true)
    expect(unlabeledButtons(JSON.parse(tree))).toEqual([])
    await band.unmount()
  })
}
