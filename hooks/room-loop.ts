import type { Timer } from 'claude-code'

import type { Host } from './host'
import { DISCOVER_MS, LOG_ERROR_CHARS, TROUBLE_AFTER_FAILURES } from './limits'
import type { Message } from './protocol'
import { callerOf, RelayError, relayOf, type HeadState } from './relay'
import { findDevices } from './devices'
import { discoverInvites, loadRooms, loadSettings, placeFound, saveRooms, type RoomRecord } from './rooms'
import { hasSecret } from './scan'
import { enqueue, initialSync, nextDelay, tick, type RoomSync } from './sync'
import type { Entry } from './timeline'

// One timer per active room. The sync state lives here and in `$.store` (a reload drops module state and timers;
// `session.start` starts the loop again from the store).

// `docsUsed`: the room's document count from the newest write result that named it (T15 rollover), when one did.
export type TickEvent = { room: RoomRecord; state: RoomSync; fresh: Entry[]; isDenied: boolean; docsUsed?: number }
type Listener = (ev: TickEvent) => Promise<void>

const syncKey = (id: string) => `tx.sync.${id}`
const syncs = new Map<string, RoomSync>()
const saved = new Map<string, string>()
const timers = new Map<string, Timer>()
const active = new Set<string>()
const errors = new Map<string, number>()
// Polls in a row that found this session without a way to artifacts (artdb.ts): counted here, not in the store.
const away = new Map<string, number>()
const quiet = ({ trouble: _, ...state }: RoomSync): RoomSync => state
const used = new Map<string, number>()
// One poll per room at a time: a poke while one is in flight runs again right after it, never beside it.
const running = new Set<string>()
const rerun = new Set<string>()
const listeners: Listener[] = []
let viewing: string | null = null
let isPaneOpen = false
let discovery: Timer | null = null
let isDiscovering = false
// Rooms this session leaves to others (a git room of another repo): asked before every poll.
let skip: ((room: RoomRecord) => Promise<boolean>) | null = null
export const setRoomSkip = (fn: typeof skip): void => { skip = fn }

// Returns the unsubscribe, so a rewiring (or a test) never stacks listeners.
export function onTick(fn: Listener): () => void {
  listeners.push(fn)
  return () => {
    const at = listeners.indexOf(fn)
    if (at >= 0) listeners.splice(at, 1)
  }
}
export const setViewing = (roomId: string | null, isOpen: boolean) => { viewing = roomId; isPaneOpen = isOpen }
export const syncOf = (roomId: string) => syncs.get(roomId)

const isSync = (x: unknown): x is RoomSync =>
  typeof x === 'object' && x !== null && typeof (x as RoomSync).selfUid === 'string' && Array.isArray((x as RoomSync).entries)

async function loadSync(host: Host, room: RoomRecord): Promise<RoomSync> {
  const cached = syncs.get(room.id)
  if (cached !== undefined) return cached
  const stored = await host.storeGet(syncKey(room.id))
  // A state stored before rooms had mailboxes lacks the mailbox fields.
  const state = isSync(stored)
    ? { ...stored, boxOf: stored.boxOf ?? {}, unread: stored.unread ?? [] }
    : initialSync(await relayOf(callerOf(host), room.url).whoami())
  syncs.set(room.id, state)
  return state
}

// The store is written only when something a restart needs moved, not on every quiet poll.
const fingerprint = (s: RoomSync) =>
  JSON.stringify([s.ownVersion, s.cursors, s.pending.map(m => m.id), s.entries.length, s.entries.at(-1)?.message.id, s.failures])

async function persist(host: Host, roomId: string, state: RoomSync): Promise<void> {
  const print = fingerprint(state)
  if (saved.get(roomId) === print) return
  await host.storeSet(syncKey(roomId), state)
  saved.set(roomId, print)
}

// Messages queued while a tick was in flight are carried onto its result, so none is lost.
function carryQueued(opts: { before: RoomSync; during: RoomSync | undefined; after: RoomSync }): RoomSync {
  const { before, during, after } = opts
  if (during === undefined || during === before) return after
  const known = new Set(before.pending.map(m => m.id))
  return during.pending.filter(m => !known.has(m.id)).reduce(enqueue, after)
}

async function step(host: Host, scheduled: RoomRecord): Promise<void> {
  // Read fresh: a mailbox found since the poll was scheduled is read on this tick.
  const room = (await loadRooms(host)).find(r => r.id === scheduled.id) ?? scheduled
  // A room this session leaves to others is still read while the person has it on screen here.
  const isOnScreen = isPaneOpen && viewing === room.id
  if (skip !== null && !isOnScreen && await skip(room)) return schedule(host, room, DISCOVER_MS)
  const before = await loadSync(host, room)
  const settings = await loadSettings(host)
  const isViewing = isPaneOpen && viewing === room.id
  const relay = relayOf(callerOf(host), room.url)
  const boxes = room.boxes.map(url => relayOf(callerOf(host), url))
  const startedAt = await host.now()
  // Until the session is connected (spike R1) the loop only reads: no send, no read mark raises an approval.
  const out = await tick({ relay, boxes, state: before, isViewing, isReceiptsOn: settings.isReceiptsOn, now: startedAt, canWrite: host.isConnected() })
  // Left while the poll was in flight: nothing of it is kept.
  if (!active.has(room.id)) return
  // A session's artifact server is often not up yet at its first polls (measured: the first poll of a new chat).
  // Until this session has missed as often as a failing room must before it says so, the pane stays quiet.
  const missed = out.state.trouble === 'unreachable' ? (away.get(room.id) ?? 0) + 1 : 0
  away.set(room.id, missed)
  const polled = missed > 0 && missed < TROUBLE_AFTER_FAILURES ? quiet(out.state) : out.state
  const state = carryQueued({ before, during: syncs.get(room.id), after: polled })
  syncs.set(room.id, state)
  await persist(host, room.id, state)
  const docsUsed = relay.usage() ?? used.get(room.id)
  if (docsUsed !== undefined) used.set(room.id, docsUsed)
  for (const fn of listeners) await fn({ room, state, fresh: out.fresh, isDenied: out.isDenied, docsUsed })
  // A listener that queued a message (an answer) gets it sent at once rather than a poll later.
  const isQueued = (syncs.get(room.id)?.pending.length ?? 0) > state.pending.length
  // Only the room on screen polls fast: dozens of open sessions read the same rooms. Out of reach here, the wait
  // follows this session's own misses: the stored count is the room's, and would put a starting session off for long.
  const failures = missed > 0 ? missed : state.failures
  schedule(host, room, isQueued && missed === 0 ? 0 : nextDelay({ isPaneOpen: isPaneOpen && viewing === room.id, failures }))
}

// For the debug log alone. A relay error's text is the tool's, which can quote a room, so it logs by name; any other
// error (an engine one, like HooksError) adds its first line, cut short, unless that line holds a secret.
export function errorLine(err: unknown): string {
  if (!(err instanceof Error)) return 'error'
  if (err instanceof RelayError) return err.name
  const line = (err.message.split('\n')[0] ?? '').slice(0, LOG_ERROR_CHARS)
  return line === '' || hasSecret(line) ? err.name : `${err.name}: ${line}`
}

async function run(host: Host, room: RoomRecord): Promise<void> {
  if (running.has(room.id)) {
    rerun.add(room.id)
    return
  }
  running.add(room.id)
  try {
    await step(host, room)
    errors.delete(room.id)
  } catch (err) {
    const failures = (errors.get(room.id) ?? 0) + 1
    errors.set(room.id, failures)
    host.log(`transceiver: ${room.title}: ${errorLine(err)}`)
    schedule(host, room, nextDelay({ isPaneOpen: isPaneOpen && viewing === room.id, failures }))
  } finally {
    running.delete(room.id)
  }
  if (rerun.delete(room.id)) schedule(host, room, 0)
}

function schedule(host: Host, room: RoomRecord, ms: number): void {
  timers.get(room.id)?.cancel()
  if (!active.has(room.id)) return
  timers.set(room.id, host.after(ms, () => { void run(host, room) }))
}

export function pokeRoom(host: Host, room: RoomRecord): void {
  active.add(room.id)
  schedule(host, room, 0)
}

export function stopRoom(roomId: string): void {
  active.delete(roomId)
  timers.get(roomId)?.cancel()
  timers.delete(roomId)
  used.delete(roomId)
  rerun.delete(roomId)
}

// Leaving for good: the poll stops and the room's sync state goes, from memory and from the store (a rejoin
// starts a new record, so the old state would never be read again).
export async function forgetRoom(host: Host, roomId: string): Promise<void> {
  stopRoom(roomId)
  syncs.delete(roomId)
  saved.delete(roomId)
  errors.delete(roomId)
  away.delete(roomId)
  await host.storeSet(syncKey(roomId), null)
}

// Takes the own head a listener wrote (e.g. the `gh` login), so the next send is pinned to its version.
export function adoptOwnHead(roomId: string, own: HeadState): void {
  const state = syncs.get(roomId)
  if (state === undefined || own.version <= state.ownVersion) return
  syncs.set(roomId, { ...state, ownHead: own.head, ownVersion: own.version })
}

// Shows the message at once (pending) and sends it on the room's next tick. False until the room has synced once.
export function enqueueMessage(opts: { host: Host; room: RoomRecord; message: Message }): boolean {
  const state = syncs.get(opts.room.id)
  if (state === undefined) return false
  syncs.set(opts.room.id, enqueue(state, opts.message))
  pokeRoom(opts.host, opts.room)
  return true
}

// One discovery at a time. The rooms are read again before saving: one joined by link meanwhile is not added twice.
export async function discover(host: Host): Promise<void> {
  if (isDiscovering) return
  isDiscovering = true
  try {
    const found = await discoverInvites({ host, known: await loadRooms(host) }).catch(() => [])
    const rooms = await loadRooms(host)
    const placed = placeFound({ rooms, found, now: await host.now() })
    if (placed !== rooms) await saveRooms(host, placed)
    await findDevices(host).catch(() => undefined)
  } finally {
    isDiscovering = false
  }
}

export async function startLoop(host: Host): Promise<void> {
  for (const room of await loadRooms(host)) if (room.status === 'active') pokeRoom(host, room)
  discovery?.cancel()
  discovery = host.every(DISCOVER_MS, () => { void discover(host) })
}
