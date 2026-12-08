// The pane's default views say one thing each and keep the rest one press away, on the terminal and the desktop:
// a project room hides its gate and budget while all is well and explains in one line when not; an agent exchange
// is one line that opens on press; the empty state's link field and project room appear on request, the project
// room only inside a GitHub repo; "Bağlan" and "Şimdi değil"; the rooms list heads its kinds only when mixed.
import { expect, test } from 'claude-code/testing'

import { localDay } from '../hooks/budget'
import { ASK_DAILY_LIMIT, TROUBLE_AFTER_FAILURES } from '../hooks/limits'
import { paths } from '../hooks/protocol'
import type { RoomRecord } from '../hooks/rooms'
import { dmAlperen, dmZeynep, idAt, ME, NOW, projectEliti, ROOMS } from './pane-fixtures'
import { mountPane, paneWorld, startSession, type World, type WorldOpts } from './pane-world'
import { setLang } from '../hooks/kit/lang'

// These tests read the Turkish interface (MODZ_LANG=tr); the English one has its own tests.
setLang('tr')

const SURFACES = ['terminal', 'desktop'] as const
const NARROW = 55
const ALL = [ROOMS.alperen, ROOMS.eliti, ROOMS.zeynep]
const GITHUB = 'git@github.com:partalemre/eliti.git'
const ELSEWHERE = 'git@github.com:partalemre/other.git'
// The .env query is left for the responder, so the gate really asks GitHub (the world's gh says yes).
const SYNCS = () => ({ ra: dmAlperen(), re: projectEliti({ isDenied: false }), rz: dmZeynep() })
const DIFF = idAt(18)
const ENV = idAt(9)
// Small steps, so a test stops at each failure in turn; enough of them to outlast the longest backoff.
const POLL_STEP_MS = 250
const MAX_POLL_TICKS = 400

type Surface = (typeof SURFACES)[number]
type Open = { surface: Surface; isBypass?: boolean } & WorldOpts

const drawn = async (ui: any): Promise<string> => JSON.stringify(await ui.drawn())
const buttons = async (ui: any, key: string): Promise<number> => (await ui.findAll({ type: 'Button', key })).length
const inputs = async (ui: any, key: string): Promise<number> => (await ui.findAll({ type: 'Input', key })).length

const TROUBLE = 'Odaya ulaşılamıyor'
// Reads fail and recover on the room's own backoff: the clock moves until the stored count of failures in a row
// is the one asked for.
async function pollUntil(w: World, failures: number): Promise<void> {
  const failuresNow = () => (w.store['tx.sync.ra'] as { failures?: number } | undefined)?.failures ?? 0
  for (let tick = 0; tick < MAX_POLL_TICKS && failuresNow() !== failures; tick += 1) await w.clock.advance(POLL_STEP_MS)
  expect(failuresNow()).toBe(failures)
}

async function open($: any, on: any, o: Open) {
  const w = paneWorld(on, { rooms: ALL, syncs: SYNCS(), remote: GITHUB, ...o })
  await startSession($, w, { surface: o.surface, isBypass: o.isBypass ?? true })
  const ui = await mountPane($, { surface: o.surface, columns: NARROW })
  return { w, ui }
}

for (const surface of SURFACES) {
  test(`${surface}: an open gate and a spare budget stay out of the project room; its details are one press away`, async ($: any, on: any) => {
    const { ui } = await open($, on, { surface })
    await ui.press({ key: 'open-re' })
    const tree = await drawn(ui)
    for (const hidden of ['Kapı açık', 'Ask bütçesi', 'Yapay zekâlar kapalı', 'Bu oturumun reposu']) expect(tree).not.toContain(hidden)
    expect(await buttons(ui, 'why-re')).toBe(0)
    expect(await buttons(ui, 'live-re')).toBe(0)
    await ui.press({ key: 'info-re' })
    const info = await drawn(ui)
    expect(info).toContain('Kapı açık · 4/4')
    expect(await buttons(ui, 'live-re')).toBe(1)
    await ui.press({ key: 'info-re' })
    expect(await drawn(ui)).not.toContain('Kapı açık')
  })

  // A desktop replays a press that woke a sleeping engine only onto a button with the same key and label.
  test(`${surface}: the live switch says its state beside a button whose label never changes`, async ($: any, on: any) => {
    const { ui } = await open($, on, { surface })
    await ui.press({ key: 'open-re' })
    await ui.press({ key: 'info-re' })
    const labelOf = async (): Promise<unknown> => (await ui.findAll({ type: 'Button', key: 'live-re' }))[0]?.props.label
    expect(await drawn(ui)).toContain('Canlı mod kapalı')
    expect(await labelOf()).toBe('Değiştir')
    await ui.press({ key: 'live-re' })
    expect(await drawn(ui)).toContain('Canlı mod açık')
    expect(await labelOf()).toBe('Değiştir')
  })

  test(`${surface}: a closed gate is one line saying why, and "Neden?" opens the checks`, async ($: any, on: any) => {
    const { ui } = await open($, on, { surface, remote: ELSEWHERE })
    await ui.press({ key: 'open-re' })
    const tree = await drawn(ui)
    expect(tree).toContain('Yapay zekâlar kapalı: bu oturum başka bir repoda.')
    expect(tree).not.toContain('Bu oturumun reposu')
    await ui.press({ key: 'why-re' })
    expect(await drawn(ui)).toContain('Bu oturumun reposu')
    expect(await buttons(ui, 'why-re')).toBe(0)
  })

  test(`${surface}: a spent day's budget is the project room's one line`, async ($: any, on: any) => {
    const { ui } = await open($, on, { surface, extra: { 'tx.budget': { day: localDay(NOW), byRoom: { re: ASK_DAILY_LIMIT } } } })
    await ui.press({ key: 'open-re' })
    expect(await drawn(ui)).toContain(`Yapay zekânın bugünkü ${ASK_DAILY_LIMIT} cevap hakkı doldu`)
  })

  test(`${surface}: a member's unshared mailbox is the DM's one line, and its row says so`, async ($: any, on: any) => {
    const peerBox = 'https://claude.ai/artifact/PEERx'
    const rooms: RoomRecord[] = [{ ...ROOMS.alperen, boxes: [peerBox] }, ROOMS.eliti, ROOMS.zeynep]
    const { w, ui } = await open($, on, { surface, rooms })
    w.dbOf(peerBox).isDown = true
    await w.clock.advance(5_000)
    expect(await drawn(ui)).toContain('kutusu henüz seninle paylaşılmadı')
    await ui.press({ key: 'open-ra' })
    expect(await drawn(ui)).toContain('Alperen mesaj kutusunu (claude.ai sayfasını) henüz seninle paylaşmadı')
  })

  test(`${surface}: one or two failed reads say nothing; the third in a row is the room's one line; a good read clears it`, async ($: any, on: any) => {
    const { w, ui } = await open($, on, { surface })
    await ui.press({ key: 'open-ra' })
    const db = w.dbOf(ROOMS.alperen.url)
    db.isDown = true
    for (let failures = 1; failures < TROUBLE_AFTER_FAILURES; failures += 1) {
      await pollUntil(w, failures)
      expect(await drawn(ui)).not.toContain(TROUBLE)
    }
    await pollUntil(w, TROUBLE_AFTER_FAILURES)
    expect(await drawn(ui)).toContain(TROUBLE)
    db.isDown = false
    await pollUntil(w, 0)
    expect(await drawn(ui)).not.toContain(TROUBLE)
  })

  test(`${surface}: an agent exchange is one line until pressed; a refusal stays a line with nothing behind it`, async ($: any, on: any) => {
    const { w, ui } = await open($, on, { surface, syncs: { ...SYNCS(), re: projectEliti() } })
    await ui.press({ key: 'open-re' })
    const before = await drawn(ui)
    // The terminal says each exchange in a line; the desktop draws the question and how it was answered.
    const said = surface === 'terminal'
      ? ['Alperen\'in yapay zekâsı diff sordu · cevaplandı · 0 token', 'Alperen\'in yapay zekâsı .env istedi · erişim yok']
      : ['Alperen\'in yapay zekâsı sordu', 'Henüz kaydedilmemiş değişiklikler', 'Bu makine cevapladı · 0 token', 'Cevaplanmadı: erişim yok']
    for (const text of said) expect(before).toContain(text)
    // What the answer said opens on press.
    const answer = surface === 'terminal' ? 'makine' : '3 dosya +41'
    expect(before).not.toContain(answer)
    expect(await buttons(ui, `open-tx-${ENV}`)).toBe(0)
    await ui.press({ key: `open-tx-${DIFF}` })
    await w.clock.settle()
    expect(await drawn(ui)).toContain(answer)
    await ui.press({ key: `open-tx-${DIFF}` })
    expect(await drawn(ui)).not.toContain(answer)
  })

  test(`${surface}: "Linkim var" opens the link field in place and a second press closes it`, async ($: any, on: any) => {
    const { ui } = await open($, on, { surface, rooms: [], syncs: {} })
    expect(await inputs(ui, 'join-link')).toBe(0)
    await ui.press({ key: 'open-join' })
    expect(await inputs(ui, 'join-link')).toBe(1)
    await ui.input({ key: 'join-link', text: 'https://example.com/x' })
    expect(await drawn(ui)).toContain('claude.ai/artifact/… biçiminde')
    await ui.press({ key: 'open-join' })
    expect(await inputs(ui, 'join-link')).toBe(0)
  })

  for (const remote of [GITHUB, 'git@gitlab.com:someone/thing.git', undefined]) {
    const where = remote === GITHUB ? 'inside a GitHub repo' : `outside one (${remote ?? 'no remote'})`
    test(`${surface}: "Proje odası" is on the empty state ${where} only as the repo allows`, async ($: any, on: any) => {
      const { ui } = await open($, on, { surface, rooms: [], syncs: {}, remote })
      expect(await buttons(ui, 'add-dm')).toBe(1)
      expect(await buttons(ui, 'open-project')).toBe(remote === GITHUB ? 1 : 0)
    })
  }

  test(`${surface}: "Şimdi değil" puts the card away and the foot says the session waits; "Bağlan" connects`, async ($: any, on: any) => {
    const { w, ui } = await open($, on, { surface, isBypass: false })
    const card = await drawn(ui)
    expect(card).toContain('Yazmak için bu oturumda bir kez izin ver.')
    expect(card).not.toContain('bağlantı bekleniyor')
    await ui.press({ key: 'connect-later' })
    const later = await drawn(ui)
    expect(later).not.toContain('bir kez izin ver')
    expect(later).toContain('bağlantı bekleniyor')
    await ui.press({ key: 'open-settings' })
    await ui.press({ key: 'connect-settings' })
    const set = w.dbOf(ROOMS.alperen.url).calls.find(c => c.action === 'set') ?? w.dbOf(ROOMS.eliti.url).calls.find(c => c.action === 'set')
    expect(set).toMatchObject({ collection: paths.heads, doc_id: ME })
    await ui.press({ key: 'back' })
    expect(await drawn(ui)).not.toContain('bağlantı bekleniyor')
  })

  test(`${surface}: the rooms list heads its kinds when both are there, and says nothing of a healthy link`, async ($: any, on: any) => {
    const { ui } = await open($, on, { surface })
    const tree = await drawn(ui)
    expect(tree.toLocaleLowerCase('tr')).toContain('projeler')
    expect(tree).not.toContain('yoklama')
    expect(tree).not.toContain('bağlantı bekleniyor')
  })

  test(`${surface}: a list of one kind is one plain list`, async ($: any, on: any) => {
    const { ui } = await open($, on, { surface, rooms: [ROOMS.alperen, ROOMS.zeynep] })
    const list = await drawn(ui)
    expect(list.toLocaleLowerCase('tr')).not.toContain('projeler')
    expect(list.toLocaleLowerCase('tr')).not.toContain('kişiler')
    expect(list).toContain('Zeynep')
  })
}

test('desktop: one press connects this computer, and its room says what is left to do on the other', async ($: any, on: any) => {
  const w = paneWorld(on, { rooms: [], syncs: {} })
  await startSession($, w, { surface: 'desktop', isBypass: true })
  const ui = await mountPane($, { surface: 'desktop', columns: NARROW })
  await ui.press({ key: 'bridge-connect' })
  await w.clock.settle()
  const tree = await drawn(ui)
  expect(tree).toContain('/transceiver köprü yaz')
  expect(tree).not.toContain('başka bir oturuma')
  expect(await buttons(ui, 'bridge-connect')).toBe(0)
  expect((w.store['tx.rooms'] as RoomRecord[])[0]?.kind).toBe('devices')
  expect(w.store['tx.devices.session']).toEqual({ session: 'session-1', at: expect.any(Number) })
})

// A desktop replays a press that woke a sleeping engine only onto a button with the same key and label (MODZ
// DESIGN.md §0.5b): open or closed is said beside the button, never in it.
type Labels = Record<string, string>
function labelsOf(node: any, out: Labels = {}): Labels {
  if (node === null || typeof node !== 'object') return out
  if (node.type === 'Button' && typeof node.props?.key === 'string') out[node.props.key] = String(node.props.label)
  for (const child of node.children ?? []) labelsOf(child, out)
  return out
}

// Presses each key in turn; a button seen before must still say what it said.
async function pressAll(ui: any, keys: string[]): Promise<Labels> {
  const seen: Labels = {}
  const look = async (): Promise<void> => {
    for (const [key, label] of Object.entries(labelsOf(await ui.drawn()))) {
      expect(`${key}: ${label}`).toBe(`${key}: ${seen[key] ?? label}`)
      seen[key] = label
    }
  }
  await look()
  for (const key of keys) {
    await ui.press({ key })
    await look()
  }
  return seen
}

test('desktop: opening and closing details, the live switch, an answer, the ask sheet and a setting changes no button label', async ($: any, on: any) => {
  const { ui } = await open($, on, { surface: 'desktop' })
  const inRoom = await pressAll(ui, ['open-re', 'info-re', 'live-re', 'info-re', `open-tx-${DIFF}`, `open-tx-${DIFF}`, 'ask-more-re', 'ask-more-re'])
  expect(inRoom['info-re']).toBe('Ayrıntılar')
  await ui.press({ key: 'back' })
  await ui.press({ key: 'open-settings' })
  const setting = Object.keys(labelsOf(await ui.drawn())).find(key => key.startsWith('set-')) ?? ''
  expect((await pressAll(ui, [setting, setting]))[setting]).toBe('Değiştir')
})

test('desktop: the empty page\'s link field opens and closes under one unchanged label', async ($: any, on: any) => {
  const { ui } = await open($, on, { surface: 'desktop', rooms: [], syncs: {} })
  expect((await pressAll(ui, ['open-join', 'open-join']))['open-join']).toBe('Linkim var')
})

test('desktop: a message waiting shows above the prompt, and writing a prompt brings the bridge to this session', async ($: any, on: any) => {
  on('ui.render', ($$: any, e: any) => (globalThis as any).h($$.ui.resolve(e).Text, null, 'beneath'))
  on('classic.UserPromptSubmit', () => ({}))
  const w = paneWorld(on, { rooms: ALL, syncs: SYNCS(), isShown: false })
  await startSession($, w, { surface: 'desktop', isBypass: true })
  const band = await $.ui.mount({ plugin: 'transceiver', surface: 'desktop', component: 'AbovePrompt', props: { bodyColumns: 80, hasSurvey: false }, viewport: { columns: 80, rows: 40, isFullscreen: false } })
  await w.clock.settle()
  const openers = await band.findAll({ type: 'Button', key: 'tx-band-open' })
  expect(openers.map((b: any) => b.props.label)).toEqual(['Aç'])
  expect(await drawn(band)).toContain('Alperen')
  expect(await buttons(band, 'tx-band-dismiss')).toBe(1)
  await $.classic.UserPromptSubmit({ prompt: 'x', source: 'sdk', permission_mode: 'default' })
  expect(w.store['tx.devices.session']).toEqual({ session: 'session-1', at: expect.any(Number) })
})
