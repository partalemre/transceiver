import { NoArtifacts } from './artdb'
import { alreadyStoredPath, errorKind, type DbDoc, gonePin, parseDocs, parseDocsUsed, parseSelfUid, parseWriteVersion } from './dbtext'
import { COMPACT_GONE_RESENDS, COMPACT_PAGE, DAYS_PAGE, HEADS_PAGE, SINCE_PAGE } from './limits'
import { openHead, sealHead } from './heads'
import { emptyHead, isStoredDoc, isUid, openStored, parseDay, parseMeta, paths, sealMessage } from './protocol'
import type { Head, Message, RoomMeta, StoredDoc, Unreadable } from './protocol'
import { audienceOf } from './seal'
import type { CallResult, ToolHost } from './host'

export type { CallResult } from './host'
export type ToolCaller = (input: Record<string, unknown>) => Promise<CallResult>
// `unreachable`: this session has no way to artifacts at all (artdb.ts), which says nothing about the room.
export type RelayErrorKind = 'denied' | 'conflict' | 'missing' | 'failed' | 'unreachable'
export type HeadState = { head: Head; version: number }
export type HeadEntry = HeadState & { uid: string }

// A head write names only the fields its caller owns; the relay merges them over the stored head, so a send never
// drops a read cursor and a read mark never drops `gh` or `label`. A function patch sees the head it lands on.
export type HeadFields = Partial<Omit<Head, 'v'>>
export type HeadPatch = HeadFields | ((current: Head) => HeadFields)

// `known` is the caller's cached head and its version: the write is pinned to it, so a stale cache costs one
// re-read and a retry, never a lost field.
export type HeadWrite = { uid: string; patch: HeadPatch; known?: HeadState }
export type SendOpts = { uid: string; message: Message; known?: HeadState }
export type ReadMark = { uid: string; seenUpTo: string; readUpTo?: string; readTs?: number; known?: HeadState }
// Retention (T15): own messages past the compaction age as stored (sealed), with the versions their deletes are
// pinned to. Moving one needs only its id and time, so one sealed by another computer of the person moves too.
export type Stored = { doc: StoredDoc; version: number }
export type Older = { items: Stored[]; isFull: boolean }
export type DayState = { msgs: StoredDoc[]; version: number }
export type CompactWrite = { uid: string; docId: string; msgs: StoredDoc[]; dayVersion?: number; deletes: Array<{ id: string; version: number }> }

export class RelayError extends Error {
  constructor(readonly kind: RelayErrorKind, message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'RelayError'
  }
}

export type Relay = {
  // The mailbox this relay reads and writes.
  url: string
  whoami(): Promise<string>
  meta(): Promise<RoomMeta | null>
  writeMeta(meta: RoomMeta): Promise<void>
  heads(): Promise<HeadEntry[]>
  since(uid: string, afterTs: number): Promise<Array<Message | Unreadable>>
  send(opts: SendOpts): Promise<HeadState>
  markRead(opts: ReadMark): Promise<HeadState>
  writeHead(opts: HeadWrite): Promise<HeadState>
  claim(opts: { uid: string; qid: string; now: number }): Promise<boolean>
  older(uid: string, beforeTs: number): Promise<Older>
  day(uid: string, docId: string): Promise<DayState | null>
  compactDay(opts: CompactWrite): Promise<void>
  days(uid: string, afterTs: number): Promise<Message[]>
  // The room's document count from the last write result that named it, or null before any.
  usage(): number | null
  // Raw reads and writes, for sealing what was written before sealing (migrate.ts).
  docs(collection: string, query: Record<string, unknown>): Promise<DbDoc[]>
  batch(writes: Record<string, unknown>[]): Promise<void>
}

// A head as this mailbox stores it, sealed to the room (heads.ts).
export const storedHead = (url: string, head: Head): Record<string, unknown> => sealHead(head, audienceOf(url))

type Ctx = { call: ToolCaller; url: string; used: number | null }
type Merge = HeadWrite & { extra: Record<string, unknown>[] }

// `consent` is the person's own words for the press that raised a write (the spike showed the first write of a
// session needs their approval); reads never carry it.
export function callerOf(host: ToolHost, consent?: string): ToolCaller {
  return input => host.tool({ ...input, ...(consent === undefined ? {} : { consent }) })
}

async function invoke(call: ToolCaller, input: Record<string, unknown>): Promise<CallResult> {
  try {
    return await call({ tool: 'ArtifactData', ...input })
  } catch (cause) {
    throw new RelayError(cause instanceof NoArtifacts ? 'unreachable' : 'failed', `ArtifactData ${String(input.action)} failed`, { cause })
  }
}

function textOf(out: CallResult): string {
  if (out.deny !== undefined) throw new RelayError('denied', out.deny)
  const text = out.text ?? ''
  if (out.isError === true) throw new RelayError(errorKind(text), text.split('\n')[0] ?? 'error')
  return text
}

async function exec(ctx: Ctx, input: Record<string, unknown>): Promise<string> {
  const text = textOf(await invoke(ctx.call, { url: ctx.url, ...input }))
  ctx.used = parseDocsUsed(text) ?? ctx.used
  return text
}
const isKind = (err: unknown, kind: RelayErrorKind): err is RelayError => err instanceof RelayError && err.kind === kind
const maxId = (a: string, b: string) => (a >= b ? a : b)

async function getDoc(ctx: Ctx, collection: string, docId: string) {
  try {
    return parseDocs(await exec(ctx, { action: 'get', collection, doc_id: docId }))[0] ?? null
  } catch (err) {
    if (isKind(err, 'missing')) return null
    throw err
  }
}

async function readOwnHead(ctx: Ctx, uid: string): Promise<HeadState> {
  const doc = await getDoc(ctx, paths.heads, uid)
  // A head that no longer parses is rebuilt from scratch at its version, so the next write repairs it.
  return { head: openHead(doc?.data) ?? emptyHead(), version: doc?.version ?? 0 }
}

function applyPatch(head: Head, patch: HeadPatch): Head {
  const fields = typeof patch === 'function' ? patch(head) : patch
  return { ...head, ...fields, v: 1 }
}

function headWriteOf(ctx: Ctx, w: { uid: string; head: Head; version: number }): Record<string, unknown> {
  const pin = w.version > 0 ? { if_version: w.version } : {}
  return { op: 'set', collection: paths.heads, doc_id: w.uid, data: storedHead(ctx.url, w.head), ...pin }
}

function isSameHead(a: Head, b: Head): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof Head>
  return [...keys].every(k => a[k] === b[k])
}

async function attempt(ctx: Ctx, w: Merge, base: HeadState): Promise<HeadState> {
  const head = applyPatch(base.head, w.patch)
  // A head-only write that changes nothing is not sent: read marks run on every poll.
  if (w.extra.length === 0 && base.version > 0 && isSameHead(head, base.head)) return base
  const text = await exec(ctx, { action: 'batch', writes: [...w.extra, headWriteOf(ctx, { uid: w.uid, head, version: base.version })] })
  return { head, version: parseWriteVersion(text, paths.heads, w.uid) ?? base.version + 1 }
}

// A stale pin is re-read and merged once. A refusal that names an existing doc is not a stale head: retrying
// the same batch could not succeed, so it goes back to the caller to settle.
async function writeMerged(ctx: Ctx, w: Merge): Promise<HeadState> {
  const base = w.known ?? (await readOwnHead(ctx, w.uid))
  try {
    return await attempt(ctx, w, base)
  } catch (err) {
    if (!isKind(err, 'conflict') || alreadyStoredPath(err.message) !== null) throw err
    return attempt(ctx, w, await readOwnHead(ctx, w.uid))
  }
}

const advanceTo = (message: Message): HeadPatch => current =>
  current.head >= message.id ? {} : { head: message.id, headTs: message.ts }

// The message is in the room already (an earlier send landed and its reply was lost). Confirm it is there, then
// make sure the head announces it, without moving a head that is already at or past it.
async function settleDelivered(ctx: Ctx, opts: SendOpts): Promise<HeadState> {
  const stored = await getDoc(ctx, paths.msgs(opts.uid), opts.message.id)
  if (stored === null || stored.data.id !== opts.message.id) throw new RelayError('conflict', 'message reported stored but not found')
  const current = await readOwnHead(ctx, opts.uid)
  if (current.head.head >= opts.message.id) return current
  return writeMerged(ctx, { uid: opts.uid, patch: advanceTo(opts.message), known: current, extra: [] })
}

async function send(ctx: Ctx, opts: SendOpts): Promise<HeadState> {
  const data = sealMessage(opts.message, audienceOf(ctx.url))
  const message = { op: 'set', collection: paths.msgs(opts.uid), doc_id: opts.message.id, data }
  try {
    return await writeMerged(ctx, { uid: opts.uid, patch: advanceTo(opts.message), known: opts.known, extra: [message] })
  } catch (err) {
    const isDelivered = isKind(err, 'conflict') && alreadyStoredPath(err.message) === `${paths.msgs(opts.uid)}/${opts.message.id}`
    if (!isDelivered) throw err
    return settleDelivered(ctx, opts)
  }
}

// Cursors only move forward, so a late write from another session of the same person never rewinds them.
function readPatch(mark: ReadMark): HeadPatch {
  return current => {
    const fields: HeadFields = { seenUpTo: maxId(current.seenUpTo, mark.seenUpTo) }
    if (mark.readUpTo === undefined || mark.readUpTo <= current.readUpTo) return fields
    return { ...fields, readUpTo: mark.readUpTo, readTs: Math.max(current.readTs, mark.readTs ?? 0) }
  }
}

async function whoami(ctx: Ctx): Promise<string> {
  const out = await invoke(ctx.call, { url: ctx.url, action: 'list', collection: 'data/users/me', query: { limit: 1 } })
  const text = textOf(out)
  const meId = (out.result as { db_read?: { me_id?: unknown } } | undefined)?.db_read?.me_id
  const uid = isUid(meId) ? meId : parseSelfUid(text)
  if (uid === null) throw new RelayError('failed', 'could not resolve own uid')
  return uid
}

async function heads(ctx: Ctx): Promise<HeadEntry[]> {
  const docs = parseDocs(await exec(ctx, { action: 'list', collection: paths.heads, query: { limit: HEADS_PAGE } }))
  return docs.filter(d => isUid(d.id)).flatMap(d => {
    const head = openHead(d.data)
    return head === null ? [] : [{ uid: d.id, head, version: d.version }]
  })
}

async function since(ctx: Ctx, uid: string, afterTs: number): Promise<Array<Message | Unreadable>> {
  const query = { where: [['ts', '>', afterTs]], order_by: { field: 'ts', direction: 'asc' }, limit: SINCE_PAGE }
  const docs = parseDocs(await exec(ctx, { action: 'query', collection: paths.msgs(uid), query }))
  return docs.map(d => openStored(d.id, d.data))
}

async function claim(ctx: Ctx, opts: { uid: string; qid: string; now: number }): Promise<boolean> {
  try {
    await exec(ctx, { action: 'set', collection: paths.claims(opts.uid), doc_id: opts.qid, data: { v: 1, at: opts.now } })
    return true
  } catch (err) {
    // Any refusal means another session already holds it, or we cannot tell: either way, do not answer.
    if (err instanceof RelayError) return false
    throw err
  }
}

async function older(ctx: Ctx, uid: string, beforeTs: number): Promise<Older> {
  const query = { where: [['ts', '<', beforeTs]], order_by: { field: 'ts', direction: 'asc' }, limit: COMPACT_PAGE }
  const docs = parseDocs(await exec(ctx, { action: 'query', collection: paths.msgs(uid), query }))
  const items = docs.flatMap(d => (isStoredDoc(d.data) && d.data.id === d.id ? [{ doc: d.data, version: d.version }] : []))
  return { items, isFull: docs.length >= COMPACT_PAGE }
}

async function day(ctx: Ctx, uid: string, docId: string): Promise<DayState | null> {
  const doc = await getDoc(ctx, paths.days(uid), docId)
  if (doc === null) return null
  // A day doc that no longer parses is rewritten from what is moved now, at its version.
  const msgs = Array.isArray(doc.data.msgs) ? doc.data.msgs.filter(isStoredDoc) : []
  return { msgs, version: doc.version }
}

type Delete = CompactWrite['deletes'][number]

// One atomic batch: the day doc (pinned once it exists) and the deletes of the messages it now holds, each pinned
// to the version it was read at. Any doc that moved meanwhile refuses the whole batch.
function compactWrites(w: CompactWrite, deletes: readonly Delete[]): Record<string, unknown>[] {
  const ts = w.msgs.reduce((max, m) => Math.max(max, m.ts), 0)
  const pin = w.dayVersion === undefined ? {} : { if_version: w.dayVersion }
  const dayWrite = { op: 'set', collection: paths.days(w.uid), doc_id: w.docId, data: { v: 1, ts, msgs: w.msgs }, ...pin }
  const dels = deletes.map(d => ({ op: 'delete', collection: paths.msgs(w.uid), doc_id: d.id, if_version: d.version }))
  return [dayWrite, ...dels]
}

// Which of `deletes` the refusal names as gone (the server named no current version), or -1. writes[0] is the day
// doc, so a gone day doc is a real conflict.
function goneDelete(err: unknown, opts: { uid: string; deletes: readonly Delete[] }): number {
  const gone = isKind(err, 'conflict') ? gonePin(err.message) : null
  const at = gone === null ? -1 : gone.index - 1
  return at >= 0 && gone?.path === `${paths.msgs(opts.uid)}/${opts.deletes[at]?.id}` ? at : -1
}

// A delete whose message is already gone is done: it is dropped and the rest sent again, at most
// COMPACT_GONE_RESENDS times; past that the conflict goes back to the caller, whose next run re-reads.
async function compactDay(ctx: Ctx, w: CompactWrite): Promise<void> {
  let deletes: readonly Delete[] = w.deletes
  for (let resends = 0; ; resends += 1) {
    try {
      await exec(ctx, { action: 'batch', writes: compactWrites(w, deletes) })
      return
    } catch (err) {
      const at = resends < COMPACT_GONE_RESENDS ? goneDelete(err, { uid: w.uid, deletes }) : -1
      if (at < 0) throw err
      deletes = deletes.filter((_, i) => i !== at)
    }
  }
}

// The messages a peer moved into day docs after `afterTs`, from their newest days.
async function days(ctx: Ctx, uid: string, afterTs: number): Promise<Message[]> {
  const query = { where: [['ts', '>', afterTs]], order_by: { field: 'ts', direction: 'desc' }, limit: DAYS_PAGE }
  const docs = parseDocs(await exec(ctx, { action: 'query', collection: paths.days(uid), query }))
  return docs.flatMap(d => parseDay(d.data)?.msgs ?? []).filter(m => m.ts > afterTs)
}

export function relayOf(call: ToolCaller, url: string): Relay {
  const ctx: Ctx = { call, url, used: null }
  return {
    url,
    whoami: () => whoami(ctx),
    meta: async () => parseMeta((await getDoc(ctx, paths.meta, 'room'))?.data),
    writeMeta: async meta => { await exec(ctx, { action: 'set', collection: paths.meta, doc_id: 'room', data: meta }) },
    heads: () => heads(ctx),
    since: (uid, afterTs) => since(ctx, uid, afterTs),
    send: opts => send(ctx, opts),
    markRead: mark => writeMerged(ctx, { uid: mark.uid, patch: readPatch(mark), known: mark.known, extra: [] }),
    writeHead: opts => writeMerged(ctx, { ...opts, extra: [] }),
    claim: opts => claim(ctx, opts),
    older: (uid, beforeTs) => older(ctx, uid, beforeTs),
    day: (uid, docId) => day(ctx, uid, docId),
    compactDay: w => compactDay(ctx, w),
    days: (uid, afterTs) => days(ctx, uid, afterTs),
    usage: () => ctx.used,
    docs: async (collection, query) => parseDocs(await exec(ctx, { action: 'query', collection, query })),
    batch: async writes => { await exec(ctx, { action: 'batch', writes }) },
  }
}
