export type Receipt = 'pending' | 'sent' | 'delivered' | 'read'
export type GateBadge = 'open' | 'closed' | 'unknown'

// Structural view of a protocol message or an unreadable doc; Task 2's protocol types satisfy it.
export type LineMessage = { id: string; [key: string]: unknown }

// `seed` picks the author's avatar colour (their uid), the same in every room.
// `replyTo`: the message this one answers, as the person sees it; `roomLink`: a shared project room a DM names.
export type Line = {
  id: string; message: LineMessage; authorName: string; isMine: boolean; receipt?: Receipt; authorUid: string; seed: string
  replyTo?: { name: string; text: string }
  roomLink?: { roomId: string; repo: string }
}

// A project room's gate as this side last knew it: the four conditions the responder checks. `isCollaborator` is
// GitHub's last answer to the gate itself (null until it asked, on the first query); `isSessionRepo` is null while
// the session's repo is not known.
export type GateChecks = {
  isConfirmed: boolean
  login?: string
  isCollaborator: boolean | null
  checkedAt: number | null
  isSessionRepo: boolean | null
  /** False once a third member shows up: agent traffic runs only between two people (a room owner can write any
   *  member's outbox, so with three or more a message could pass for another member's). */
  isPair?: boolean
}
// What this machine answered in the room today: every answer, those with no model, and the refusals.
export type DayCounts = { answered: number; modelless: number; denied: number }
export type ProjectInfo = { checks: GateChecks; askUsed: number; askLimit: number; today: DayCounts }

export type RoomView = {
  id: string
  title: string
  kind: 'dm' | 'project' | 'devices'
  unread: number
  lastText: string
  lastTs: number
  gate: GateBadge
  isLive: boolean
  url: string
  repo?: string
  // The peer's confirmed GitHub login (project rooms), shown beside the gate.
  ghLogin?: string
  seed: string
  // The room's reads failed TROUBLE_AFTER_FAILURES times in a row (it is then asked rarely), or this session cannot
  // reach artifacts at all.
  isTroubled: boolean
  // What is wrong, while something is: the room cannot be reached, its page is gone, or this session has no way to it.
  trouble?: 'down' | 'gone' | 'away'
  // Another member's mailbox the last poll could not read: they have not shared it with this person yet.
  isBoxBlocked: boolean
  lastIsMine: boolean
  // The newest message's id, so a drawing can mark each message once.
  lastId?: string
  lastReceipt?: Receipt
  // A DM this person opened that no friend has joined yet.
  isWaiting: boolean
  // No head from the other side has ever marked one of ours seen: they may not have added this mailbox yet.
  isUnseen: boolean
  // The other person (first peer), for copy ("Alperen'e yaz"); absent until someone joined.
  peerName?: string
  // The peer's head: when it last moved (a send or a read mark) and when they last read; 0 when unknown.
  peerSeenTs: number
  peerReadTs: number
  project?: ProjectInfo
}

// One new message above the prompt (pane-band.tsx).
export type BandLine = { roomId: string; lastId: string; glyph: 'laptop' | 'person' | 'branch' | 'clock'; name: string; preview: string; time: string; unread: number }

// The session repo's teammates, for a strip outside this mod. `at` is when a teammate last worked (ms); `last` the
// newest line one of them (or their agent) wrote; `unread` how many of their lines this person has not read.
export type TeamMate = { name: string; at: number; branch?: string }
// `recent`: the room's newest lines, oldest first, this person's own included (`isMine`), for a small view of the talk.
export type TeamSaid = { id: string; name: string; text: string; ts: number; isAgent: boolean; isMine: boolean }
export type TeamLine = {
  roomId: string; repo: string; mates: TeamMate[]; unread: number
  last: { id: string; name: string; text: string; ts: number; isAgent: boolean } | null
  recent: TeamSaid[]
}

export type Draft = { roomId: string; qid: string; question: string; asker: string }
export type Invite = { id: string; title: string; kind?: 'dm' | 'project' | 'devices'; repo?: string; url?: string; joinedAt?: number }
export type PaneView = 'rooms' | 'chat' | 'add' | 'settings'
export type EmptyForm = 'join' | 'project'
export type PaneSettings = { isReceiptsOn: boolean; isToastOn: boolean; isStatusOn: boolean; isSoundOn: boolean }
// A room this session just opened, shown with the steps to invite the friend.
export type Created = { url: string; title: string }
// `repos`: what the gate last heard from GitHub about this login, per shared project room (when it asked).
export type GhAsk = { roomId: string; uid: string; gh: string; name: string; repos?: Array<{ repo: string; isCollaborator: boolean }> }

export type PaneModel = {
  rooms: RoomView[]
  activeId: string | null
  lines: Line[]
  error: string | null
  invites: Invite[]
  ghAsk: GhAsk | null
  drafts: Draft[]
  // True when the "Bağlan" card should show: an active room, and this session may not write yet.
  needsSetup: boolean
  isReceiptsOn: boolean
  view: PaneView
  isConnected: boolean
  settings: PaneSettings
  now: number
  // A long step in flight ("Oda açılıyor…"); the buttons that would start another wait.
  busy: string | null
  created: Created | null
  // Bumped after each send, so the composer comes back empty.
  composerKey: number
  canSettleDrafts: boolean
  // Where "n yeni mesaj" goes in the open chat: the first message that was unread when the room was opened.
  divider: { id: string; count: number } | null
  // Messages written while the session may not write yet, oldest first (the "Bağlan" card lists them).
  waiting: string[]
  // Answers the person opened in full ("Göster").
  expanded: string[]
  // The open chat's composer: the query type the field is set to, whether the menu of every query is open, and a
  // one-line hint under the field (an unknown slash command, a missing value).
  composeMode: string | null
  isSheetOpen: boolean
  hint: string | null
  // The session's GitHub repo (its git origin), offered as a new project room's name; null outside one.
  sessionRepo: string | null
  // Disclosed on request only: the empty state's one open field ("Linkim var", "Proje odası") and the open room's
  // details (gate, budget, today's counts, live mode).
  emptyForm: EmptyForm | null
  isInfoOpen: boolean
  // This computer's name in the bridge.
  bridge: { name: string }
}

// The one-line card the MODZ hub collects from every mod (MODZ DESIGN.md §9), and the hub's open request.
export type HubTone = 'idle' | 'live' | 'ok' | 'warn' | 'bad'
export type HubCard = { pane: string; detail: string; tone: HubTone; at: number }
export type ModzOpen = { pane: string; at: number }
// Written under this mod's own `home` when the pane's "← MODZ" button is pressed; the hub comes forward.
export type ModzHome = { at: number }
// Which pane holds the hub's one panel (MODZ kit/stage.ts): this mod writes its own `shown` once its pane is open,
// and the hub writes `modz.stage`.
export type ModzStage = { pane: string; at: number }

declare module 'claude-code' {
  interface PluginState {
    transceiver: {
      pane: PaneModel
      hub: HubCard
      // The new message shown above the prompt, or null.
      band: BandLine | null
      team: TeamLine | null
      // Whether this session may write (connection.ts); kept here so a hot reload does not drop it.
      connected: boolean
      home: ModzHome
      shown: ModzStage
    }
    // The MODZ hub's values this mod listens for; modz owns and writes them.
    modz: { open: ModzOpen; isOn: boolean; stage: ModzStage }
  }
}
