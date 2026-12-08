// The relay's Artifact and ArtifactData calls, answered by the `claude-artifacts` MCP server, which replaced those
// tools in the desktop app (engine 2.1.335), in the old tools' own wording: the relay, dbtext.ts and the tests keep
// reading one format, as they do for a git room (gitdb.ts). A session without the server (a terminal) may still
// have the built-in tools, so those answer there. Shapes: docs/spike-results.md, "claude-artifacts".
import { blockOf, type DbDoc } from './dbtext'
import type { CallResult } from './host'

export const ARTIFACTS_SERVER = 'claude-artifacts'

export type McpResult = { content: ReadonlyArray<{ type: string; text?: string }>; isError: boolean }
export type McpCall = (tool: string, args: Record<string, unknown>) => Promise<McpResult>
export type Reach = { mcp: McpCall; tool(input: Record<string, unknown>): Promise<CallResult> }

// This session reaches artifacts in neither way (a terminal without the built-in tools, a login that ran out):
// nothing is wrong with the room, and no retry here can help.
export class NoArtifacts extends Error {
  constructor(options?: { cause?: unknown }) {
    super('this session has no way to reach claude.ai artifacts', options)
    this.name = 'NoArtifacts'
  }
}

type Json = Record<string, unknown>
type Write = { op?: string; collection: string; doc_id: string; data?: Json; if_version?: number }
type Refused = { code?: unknown; message?: unknown; index?: unknown; version?: unknown; required?: unknown }

const MISSING = 'db call failed (invalid_argument): no such artifact, collection, or document (or no access …)'
const OPEN_TAG = /^<(untrusted-document-[0-9a-f]+)>$/
const NAME_TAG = /<\/?untrusted-comment-[0-9a-f]+>/g
// The engine's own words for a server or a tool this session does not have (measured, 2.1.335).
const NO_SERVER = /no connected MCP tool/
const NO_TOOL = /no tool named/

const isObj = (x: unknown): x is Json => typeof x === 'object' && x !== null && !Array.isArray(x)
const asJson = (text: string): Json => {
  try {
    const x: unknown = JSON.parse(text)
    return isObj(x) ? x : {}
  } catch {
    // Not JSON: a plain line such as "not found".
    return {}
  }
}
const textsOf = (out: McpResult): string[] => out.content.flatMap(b => (typeof b.text === 'string' ? [b.text] : []))
const pathOf = (w: { collection: unknown; doc_id: unknown }): string => `${String(w.collection)}/${String(w.doc_id)}`
const failed = (text: string): CallResult => ({ isError: true, text })

// The documents sit in the one block whose first line opens the tag and whose last line closes that same tag, one
// JSON object per line: a document's own text is inside a JSON string, so it can end the block in no way.
function linesOf(out: McpResult): Json[] {
  for (const text of textsOf(out).slice(1)) {
    const lines = text.split('\n')
    const tag = OPEN_TAG.exec(lines[0] ?? '')?.[1]
    if (tag === undefined || lines.at(-1) !== `</${tag}>`) continue
    return lines.slice(1, -1).filter(l => l.startsWith('{')).map(asJson)
  }
  return []
}

function errorOf(out: McpResult): CallResult {
  const text = textsOf(out).join('\n')
  const error = asJson(text).error
  if (!isObj(error)) return failed(/not found/i.test(text) ? MISSING : `db call failed: ${text.split('\n')[0] ?? ''}`)
  return failed(`db call failed (${String(error.code)}): ${String(error.message)}`)
}

const asDoc = (x: Json): DbDoc[] =>
  (typeof x.id === 'string' && isObj(x.data) && typeof x.version === 'number'
    ? [{ id: x.id, data: x.data, version: x.version, updatedAt: String(x.updatedAt ?? '') }] : [])

async function get(mcp: McpCall, input: Json): Promise<CallResult> {
  const out = await mcp('db_get', { slug: input.url, path: pathOf(input as Write) })
  if (out.isError) return errorOf(out)
  const summary = asJson(textsOf(out)[0] ?? '')
  const [data] = linesOf(out)
  if (summary.exists !== true) return failed(MISSING)
  // shortcut: a document too large for one answer (a very long day of messages) is not read; follow `nextCursor`
  // here if a room ever holds one.
  if (data === undefined || typeof summary.version !== 'number') return failed('db call failed: the document did not fit in one answer')
  return { text: blockOf([{ id: String(input.doc_id), data, version: summary.version, updatedAt: String(summary.updatedAt ?? '') }]) }
}

// `[['ts', '>', 5]]` and `order_by` as the old tool took them, in the server's spelling.
function queryArgs(input: Json): Json {
  const q = isObj(input.query) ? input.query : {}
  const where = Array.isArray(q.where) ? (q.where as unknown[][]).map(([field, op, value]) => ({ field, op, value })) : undefined
  return {
    slug: input.url, collection: input.collection,
    ...(where === undefined ? {} : { where }),
    ...(isObj(q.order_by) ? { orderBy: q.order_by } : {}),
    ...(typeof q.limit === 'number' ? { limit: q.limit } : {}),
  }
}

async function read(mcp: McpCall, input: Json): Promise<CallResult> {
  const out = await mcp(input.action === 'query' ? 'db_query' : 'db_list', queryArgs(input))
  return out.isError ? errorOf(out) : { text: blockOf(linesOf(out).flatMap(asDoc)) }
}

// `data/users/me` was how the old tool told a person their own id in a mailbox.
async function whoami(mcp: McpCall, input: Json): Promise<CallResult> {
  const out = await mcp('db_whoami', { slug: input.url })
  return out.isError ? errorOf(out) : { text: '', result: { db_read: { me_id: asJson(textsOf(out)[0] ?? '').id } } }
}

// The refused write, named as the old tool named it (dbtext.ts reads these): one that would have made a document
// that is already there, one pinned to a version that moved, one pinned to a document that is gone.
function refusalOf(error: Refused, writes: Write[]): string {
  const index = typeof error.index === 'number' ? error.index : 0
  const w = writes[index]
  const path = w === undefined ? '' : pathOf(w)
  const nth = `writes[${index}] (write ${index + 1} of ${writes.length}`
  if (error.required === true) {
    return `db batch write failed (version_mismatch): ${nth}) targets ${path}, which already exists, and carried no if_version — the whole batch wrote nothing. …`
  }
  const pinned = `db batch write failed (version_mismatch): the batch is atomic, so nothing was written — none of the writes applied. ${nth}, "${path}") was pinned to version ${w?.if_version}`
  return typeof error.version === 'number'
    ? `${pinned} and that document is now at version ${error.version}: …`
    : `${pinned} and that document has changed or may have been deleted (the server named no current version): …`
}

function committed(summary: Json, writes: Write[]): string {
  const results = Array.isArray(summary.results) ? (summary.results as Json[]) : []
  const lines = writes.map((w, i) => (w.op === 'delete'
    ? `- delete "${w.collection}"/"${w.doc_id}"`
    : `- set "${w.collection}"/"${w.doc_id}" (version ${String(results[i]?.version)})`))
  const usage = isObj(summary.usage) ? summary.usage : {}
  const used = typeof usage.documents === 'number' ? [`${usage.documents} of ${String(usage.maxDocuments)} documents used in this artifact's database.`] : []
  return [`Database batch committed atomically — ${writes.length} writes:`, ...lines, ...used].join('\n')
}

async function write(mcp: McpCall, input: Json): Promise<CallResult> {
  const writes = input.action === 'batch' ? (input.writes as Write[]) : [input as unknown as Write]
  const ops = writes.map(w => ({
    op: w.op ?? 'set', path: pathOf(w),
    ...(w.data === undefined ? {} : { data: w.data }),
    ...(w.if_version === undefined ? {} : { ifVersion: w.if_version }),
  }))
  const out = await mcp('db_write', { slug: input.url, ops })
  const summary = asJson(textsOf(out).join('\n'))
  if (!out.isError) return { text: committed(summary, writes) }
  const error = summary.error
  return isObj(error) && error.code === 'version_mismatch' ? failed(refusalOf(error, writes)) : errorOf(out)
}

// A name comes wrapped in a tag the server adds: only the name itself is passed on, and nothing else of a profile.
async function profiles(mcp: McpCall, input: Json): Promise<CallResult> {
  const out = await mcp('db_profiles', { slug: input.url, ids: input.ids })
  if (out.isError) return errorOf(out)
  const found = asJson(textsOf(out)[0] ?? '').profiles
  const names = Object.entries(isObj(found) ? found : {}).flatMap(([id, p]) =>
    (isObj(p) && typeof p.name === 'string' ? [[id, { name: p.name.replace(NAME_TAG, '') }] as const] : []))
  return { text: '', result: { db_profiles: { profiles: Object.fromEntries(names) } } }
}

// "mine" is decided by the row's own `rel`, never by a title: a bridge mailbox's lines may wake the session.
async function list(mcp: McpCall, input: Json): Promise<CallResult> {
  const isShared = input.scope === 'shared'
  const out = await mcp('list_artifacts', { limit: input.limit, ...(isShared ? { shared_only: true } : {}) })
  if (out.isError) return errorOf(out)
  const rows = asJson(textsOf(out)[0] ?? '').artifacts
  const wanted = isShared ? 'shared' : 'mine'
  const artifacts = (Array.isArray(rows) ? (rows as Json[]) : []).filter(a => a.rel === wanted).map(a => ({ title: a.title, url: a.url }))
  return { text: '', result: { artifacts } }
}

// A new mailbox. The old tool took the page and what it may use in one call; the server takes the page, then the
// declaration (the database's rules, the names) against the version it just made, and answers with what it stored.
// Until the rules are stored the page has no database at all, so such a page does not count as published: the
// answer names what was left behind.
// shortcut: the server also starts this session's watch on the page (the owner's own comments to Claude there would
// reach the session); `unwatch` was not measured, call it here if that ever shows up.
async function publish(mcp: McpCall, input: Json): Promise<CallResult> {
  const page = await mcp('publish_version', { title: input.title, icon: input.icon, content: input.content })
  const made = asJson(textsOf(page)[0] ?? '')
  if (page.isError || typeof made.slug !== 'string' || typeof made.url !== 'string') return failed(textsOf(page)[0] ?? '')
  const declared = await mcp('declare_capabilities', { slug: made.slug, base_version: made.version, capabilities: input.capabilities })
    .catch((err: unknown): McpResult => ({ content: [{ type: 'text', text: String(err) }], isError: true }))
  const stored = asJson(textsOf(declared)[0] ?? '').capabilities
  if (declared.isError || !isObj(stored) || !isObj(stored.db)) {
    return failed(`the page ${made.url} was made but its database rules were not stored, it can be deleted: ${(textsOf(declared)[0] ?? '').slice(0, 200)}`)
  }
  return { text: `Published at ${made.url}`, result: { url: made.url } }
}

function answer(mcp: McpCall, input: Json): Promise<CallResult> {
  if (input.tool === 'Artifact') return input.action === 'publish' ? publish(mcp, input) : list(mcp, input)
  const action = String(input.action)
  if (action === 'profiles') return profiles(mcp, input)
  if (action === 'set' || action === 'batch') return write(mcp, input)
  if (action === 'get') return get(mcp, input)
  if (input.collection === 'data/users/me') return whoami(mcp, input)
  if (action === 'list' || action === 'query') return read(mcp, input)
  return Promise.resolve(failed('unsupported'))
}

const says = (err: unknown, what: RegExp): boolean => err instanceof Error && what.test(err.message)

// What only the server's publish takes: the built-in tool reads the page from `file_path`.
const forBuiltIn = (input: Json): Json => Object.fromEntries(Object.entries(input).filter(([key]) => key !== 'title' && key !== 'content'))

// The server first. Where calling it throws, the built-in tools answer if the session has them (a terminal). With
// neither: NoArtifacts when the server is simply not there, else the server's own failure.
export function artifactsOf(reach: Reach): (input: Record<string, unknown>) => Promise<CallResult> {
  return async input => {
    try {
      return await answer(reach.mcp, input)
    } catch (fromServer) {
      try {
        return await reach.tool(input.action === 'publish' ? forBuiltIn(input) : input)
      } catch (err) {
        if (!says(err, NO_TOOL)) throw err
        throw says(fromServer, NO_SERVER) ? new NoArtifacts({ cause: fromServer }) : fromServer
      }
    }
  }
}
