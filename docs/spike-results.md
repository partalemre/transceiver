# Spike results (T0, 2026-10-09)

Probe: `spike/tx-probe`, run headless with `claude -p --permission-mode default --plugin-dir spike/tx-probe`. The probe runs from `session.start`. Its target was a private spike artifact owned by the tester.

| Risk | Result | Decision |
| --- | --- | --- |
| R1 reads | `ArtifactData` list/query/get, `Artifact list` and `profiles` all run from a mod without any permission prompt. | Polling and discovery need no setup. |
| R1 writes | Every write returns `{ deny }`: "Claude wants to write to this artifact's database … approving covers database writes to any artifact for the rest of this session". `--allowedTools ArtifactData` does not lift it. | There is no settings rule. One approval per session, raised by a user action. T7 drops the allow-rule setup. T8 adds a "Bağlan" card: the first write of a session happens when the user presses a pane button, and the call passes `consent`. The responder and agent tools do not write until the session is connected; until then they return `bağlantı bekleniyor`. A session in `bypassPermissions` is connected from the start. |
| R1 shape | The result is `{ result, text }`. `result.db_read.docs[].data` is **blanked** (`{}`). `result.db_read.me_id` holds the caller uid. `text` holds the full docs between the `BEGIN/END ARTIFACT DB` markers. | T3 parses `text` as planned. `whoami` may read `result.db_read.me_id` first and fall back to the text note. |
| R1 latency | 5 list reads: 577, 595, 698, 769, 847 ms. Median **698 ms**. | Keep `POLL_OPEN_MS = 1000`. |
| R2 guest write | Not run yet. It needs Alperen's account. | Must run before T16. If it fails, stop and re-plan T6. |
| R3 discovery | `Artifact list scope:'shared'` works, and `result.artifacts[]` is structured `{ title, url, rel }`. The text says "Artifacts shared from another organization are not listed". | Read `result.artifacts` instead of parsing text. `/transceiver katıl <url>` is required for cross-organization friends, so T7 implements it. |
| R4 self wake | Under `-p`, `$.session.send` resolves `{ isDelivered: false, reason: 'no live session…' }`. That is inconclusive for an interactive session. | T14 `wake` tries `session.send`. If `isDelivered` is false, it falls back to `session.append` plus a toast. |
| Names | `profiles` returned no name for the owner's own id, because the page declares `user: {}` without the profile scope. | Room pages declare `user: { scopes: ['profile'] }` (T6). The pane falls back to `Biri`. |
| Error texts (measured) | Conflict: `db write failed (version_mismatch): the document is no longer at version 99 … it is now at version 1; nothing was written`. Create over an existing doc: `db write failed (version_mismatch): … already exists and this write carried no if_version`. Missing or no access: `db write failed (invalid_argument): no such artifact, collection, or document (or no access …)`. | `errorKind`: `(version_mismatch)` → conflict. |

## Batch result texts (measured 2026-10-09, closes T4 review item 3)

Measured with `ArtifactData` from a cloud session on the spike artifact, the same tool the mod calls.

- **Committed batch** (message + head, head pinned to its version):
  ```
  Database batch committed atomically — 2 writes; who can read them follows the page's access rules (by default, everyone who can open the artifact):
  - set "outbox/u_OILIt9wuDiBBxrdcLpQjLA/msgs"/"m0003probe" (version 1)
  - set "outbox"/"u_OILIt9wuDiBBxrdcLpQjLA" (version 2)
  6 of 25000 documents used in this artifact's database.
  ```
  `parseWriteVersion` reads the head's new version from the `"<collection>"/"<doc>" (version N)` line.
- **The same batch sent again** (it was delivered; the retry repeats it): the message doc already exists, so the server refuses the whole batch:
  ```
  db batch write failed (version_mismatch): writes[0] (write 1 of 2) targets outbox/<uid>/msgs/m0003probe, which already exists, and carried no if_version — the whole batch wrote nothing. …
  ```
  → A `(version_mismatch)` that names `writes[0]` and `already exists` means the message is already in the room: `send` treats it as delivered, not as a conflict.
- **Stale head pin** (new message, head pinned to an old version):
  ```
  db batch write failed (version_mismatch): the batch is atomic, so nothing was written — none of the writes applied. writes[1] (write 2 of 2, "outbox/<uid>") was pinned to version 1 and that document is now at version 2: …
  ```
  → A real conflict on the head: re-read the head, merge, resend once.

## Delete batch texts (measured 2026-10-09, compaction)

- **Committed day doc + delete** (`op: delete` pinned with `if_version`):
  ```
  Database batch committed atomically — 2 writes; who can read them follows the page's access rules (by default, everyone who can open the artifact):
  - set "outbox/<uid>/days"/"2026-10-09" (version 1)
  - delete "outbox/<uid>/msgs"/"m0003probe"
  6 of 25000 documents used in this artifact's database.
  ```
  A delete line carries no version.
- **Stale delete pin** (doc exists at another version):
  ```
  db batch write failed (version_mismatch): the batch is atomic, so nothing was written — none of the writes applied. writes[1] (write 2 of 2, "outbox/<uid>/msgs/m0002") was pinned to version 7 and that document is now at version 1: …
  ```
- **Delete of a doc that is already gone** (a crash between batches):
  ```
  db batch write failed (version_mismatch): the batch is atomic, so nothing was written — none of the writes applied. writes[0] (write 1 of 1, "outbox/<uid>/msgs/m0003probe") was pinned to version 1 and that document has changed or may have been deleted (the server named no current version): …
  ```
  → Compaction must treat "may have been deleted (the server named no current version)" on a delete entry as already done: drop that entry and resend the rest.

## claude-artifacts (measured 2026-12-08, desktop engine 2.1.335)

The desktop app no longer has the built-in `Artifact` and `ArtifactData` tools: `$.tool.call` throws
`no tool named "ArtifactData" in this session. The MCP server 'claude-artifacts' replaced the built-in Artifact
tools here. … Sessions without that server may still have ArtifactData.` A terminal session has no such server:
`$.mcp.call` throws `no connected MCP tool "db_list" on a server named "claude-artifacts"`. `hooks/artdb.ts`
answers the relay's old calls from the server and falls back to the built-in tools where the server is absent.

Reads, through `$.mcp.call('claude-artifacts', tool, args)`. `slug` takes the artifact's url as well as its UUID.
The result is text blocks: a JSON summary, then (when there are documents) the documents inside a tag the server
names per call, one JSON object a line, then a reminder.

- `db_whoami {slug}` → `{"id":"u_…","role":"owner"}`
- `db_get {slug, path}` → `{"notice":…,"count":1,"exists":true,"updatedAt":…,"version":1}` and
  `<untrusted-document-<hex>>\n{…the document's data alone…}\n</untrusted-document-<hex>>`; a missing document is
  `{"exists":false}`, not an error.
- `db_list {slug, collection, limit}` and `db_query {slug, collection, where:[{field,op,value}], orderBy:{field,direction}, limit}`
  → `{"notice":…,"count":n,"nextCursor":""}` and one `{"data":{…},"id":…,"updatedAt":…,"version":n}` a line in
  the tag; no match is the single block `{"docs":[],"nextCursor":""}`.
- `db_profiles {slug, ids}` → `{"notice":…,"profiles":{"u_…":{"name":"<untrusted-comment-<hex>>Name</untrusted-comment-<hex>>", …}}}`
- `list_artifacts {limit, shared_only?}` → `{"artifacts":[{"slug","title","url","rel":"mine"|"shared",…}], …}`.
  With `query` the list is paged and a first page can be empty.
- An artifact that does not exist or is not shared: an error whose text is `not found`.

Writes, `db_write {slug, ops:[{op:"set"|"delete", path, data?, ifVersion?}]}`, all or nothing:

- committed → `{"results":[{"version":1},{}],"slug":…,"url":…,"usage":{"documents":5,"maxDocuments":25000,…}}`
  (a delete's result is `{}`; a call of deletes alone carries no `usage`).
- a `set` on a document that exists, without `ifVersion` →
  `{"error":{"code":"version_mismatch","index":0,"message":"this document already exists and the write carried no ifVersion — …","required":true,"status":409,"version":1}}`
- a stale `ifVersion` → `{"error":{"code":"version_mismatch","index":1,"message":"the document has changed since the version this write was pinned to — nothing was written","status":409,"version":2}}`
- a pinned write whose document is gone → the same, with no `version`.
- `index` is left out when the call holds one op.

Through `$.mcp.call` from a mod (measured the same day in a real desktop session, on an unused private test
mailbox's `probe/` collection, emptied after): a committed write and each refusal above come back exactly so, as
one text block holding that JSON, with `isError: true` on a refusal; `not found` is one text block with
`isError: true`.

Not measured: a document too large for one answer (`nextCursor` on `db_get`; a list marks such a row `tooLarge`
and carries no data, so artdb.ts leaves it out).

## Publishing a page (measured 2026-12-08, desktop engine 2.1.335)

Through `$.mcp.call('claude-artifacts', …)` from a one-file probe mod in a real desktop session, no prompt on any
call. One private test page was made for it in the owner's account, with the real room page (`roomPageHtml`) as
its content; ids below are shortened.

The old tool took the page and its capabilities in one call. The server takes two: the page, then the declaration
against the version the publish answered.

- `publish_version {title, icon, content}` (no `slug`: a new page) → two text blocks. The first is JSON:
  `{"contract":"0.0.0","history":["<version>"],"icon":"Dispatch","read":"owner","seq":1,"slug":"<uuid>","title":…,"updated_at":…,"url":"https://claude.ai/artifact/<short id>","version":"<digits>-<hex>","wake":{…}, …}`.
  The second says this session now watches the page: a comment its owner sends to Claude there reaches the
  session. The page is private (`read: "owner"`). `icon: "radio"` is stored as `Dispatch`. A page that starts with
  `<title>`, as the room page does, is taken; no doctype is asked for. `url` is what the relay keeps
  (`parseArtifactUrls` reads it); `slug` and `version` are what the declaration needs.
- Before a declaration the page has no database: `db_whoami` → `isError`,
  `{"error":{"code":"not_declared","message":"this artifact has no database: the published version of its page that the user sees does not declare one. …","status":404}}`,
  and `read_declaration {slug}` → `{"capabilities":{},"contract":"0.0.0","read":"owner","slug":…,"version":…}`
  (`slug` takes the url here too).
- `declare_capabilities {slug, base_version, capabilities}` with `ROOM_CAPABILITIES` as they are → one JSON block:
  `{"appliedOver":"<old version>","capabilities":{"db":{"rules":[{"path":"","read":"view","write":"owner"}]},"user":{"scopes":["profile"]}},"contract":"0.2.107","history":[…],"read":"owner","seq":2,"slug":…,"url":…,"version":"<new version>","warnings":["… pages that use the database get no automatic screenshot …"]}`.
  It is a publish of its own: the version moves and the contract goes from `0.0.0` to the current one.
- After it: `read_declaration` shows the same capabilities; `db_rules_get {slug}` → a summary
  `{"notice":…,"count":1,"version":…}` and `{"path":"","read":"view","write":"owner"}` inside the tag;
  `db_whoami` → `{"id":"u_…","role":"owner"}`; a `db_write` set, a `db_get` and a pinned delete in `probe/` all
  went through at once (the collection was left empty).
- `get_artifact {slug}` → `{"contract":…,"icon":…,"link_fails_for":"everyone but the user","read":"owner","slug":…,"title":…,"url":…,"version":…}`.

Refusals, each one text block with `isError: true`:

- a stale `base_version` on `declare_capabilities` →
  `declare_capabilities failed (HTTP 409): {"conflict":true,"error":"Nothing was published: base_version is not the live version, …","live":"<version>","liveEntry":"publish"}`
- a slug that does not exist: `publish_version` (with `slug`) → `publish_version failed (HTTP 404): not found`;
  `read_declaration`, `declare_capabilities` and `db_rules_get` → `not found`; `get_artifact` → `not found. If this
  is a public artifact from another organization, …`.

`hooks/artdb.ts` answers the relay's `Artifact publish` from these two calls, in the old tool's wording
(`Published at <url>`, `result.url`). A page whose declaration is refused, or comes back without `db`, is reported
as not published and its url is named, since it would be a page with no database. Where the server is absent the
built-in tool still publishes from `file_path`.

Not measured: what the server answers to content it refuses (text that is not HTML), `unwatch`, and a publish
while the person is signed out. The probe mod stops answering once its link under `~/.claude/skills` is removed,
so the link stayed for the minute the calls took.
