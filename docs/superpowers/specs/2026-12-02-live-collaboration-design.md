# Blankleaf — Live pads (real-time collaboration)

Date: 2026-12-02
Status: Approved (2026-12-02)
Builds on: `docs/superpowers/specs/2026-11-16-blankleaf-design.md` (lifts its v1 non-goal
"sharing or collaboration" for this feature) and `docs/superpowers/specs/2026-11-17-share-by-link-design.md`
(reuses its link, crypto and PeerJS transport).

## 1. Intent

The user wants a **collaborative pad**: several people work in one note together and coordinate.
Two uses, in the user's words:

- **Interviewing a candidate**: the user and the candidate are in the pad **at the same time**,
  typing code live. The candidate is a stranger who opens a link; no sign-up.
- **Sharing notes with peers**: people **come and go over hours in a day**. Nobody can count on
  anyone else being online at the same moment.

Blankleaf's promise stays: *"No sign-up. No server. Your notes stay in your browser."* A live pad
lives only in the browsers of the people in it. A free public PeerJS signaling server introduces
browsers to each other, as it does for link sharing today; it never sees the note.

## 2. Goals, non-goals, anti-goals

**Goals**
- **Start a pad from a note.** The owner turns a note into a live pad and gets a link to send.
- **Join by link, no sign-up.** Anyone with the link (and the password, if set) opens it in
  Blankleaf and can type.
- **Live editing.** Everyone's edits appear in everyone else's editor within about a second when
  they are connected. Edits made at the same time merge automatically, without conflict copies.
- **Come-and-go.** Every browser that has joined keeps the pad and serves it to others. The pad is
  reachable while **anyone** who has it is online. Edits made while alone reach the others the next
  time they overlap with anyone who has them.
- **Presence.** Each person has a name and a color. Others see their cursor and selection, and a
  list of who is here now.
- **Owner control.** Only the owner can close the pad. **Stop live pad**, or deleting the note,
  closes it for everyone.
- **Nothing lost.** Every participant's pad is also an ordinary note in their own Blankleaf, saved
  locally on every change.

**Non-goals (v1)**
- Any server Blankleaf runs or depends on for storage: no Cloudflare Worker, no Google Drive, no
  Nostr relays. (Kept as a possible later "mailbox" add-on; see §4.)
- View-only pad links. The existing share link covers read-only.
- Comments, chat, history playback or a timeline of who wrote what.
- Large groups. A pad holds **at most 8 browsers at once**.
- Accounts or verified identities. A name is whatever the person types.
- Removing a single participant. The owner's only remedy is to stop the pad and start a new one.
- A note-level "private" setting. "Make private" is the Stop live pad action.
- Erasing other people's copies after close (impossible peer-to-peer; see §6.6).

**Anti-goals (a failure even if it "works")**
- **Losing anyone's text**: not on close, conflict, reload, a dropped connection or a tab closing.
- **Anything readable leaving the browser** except to people holding the link key (and password).
  The signaling server and any relay see only peer ids, IPs and ciphertext.
- **Someone other than the owner closing the pad.** (A guest deliberately blocking the pad is
  handled best effort; see §7.3.)
- **Slowing down Blankleaf for people who never use pads.** Collaboration code loads only when a
  pad is opened.
- An interface that only works with a mouse, or presence that screen-reader users can't follow.

## 3. Constraints

- Static SPA on GitHub Pages; no backend. Same browsers as today: latest Chrome, Edge, Firefox,
  Safari, including iOS Safari.
- Start-up bundle budget: **360 KB gzipped**. All collaboration code (Yjs, the CodeMirror binding,
  the pad protocol, PeerJS) is lazy-loaded.
- WCAG 2.1 AA.
- PeerJS's free public signaling server and its default ICE config (public STUN, plus its free
  public TURN relay) are already accepted by the share-by-link design. Live pads use the same.
- WebRTC full mesh: each browser keeps a data channel to every other browser in the pad. This is
  why the cap is 8.
- Pad size cap: **5 MB** of encoded document state, matching shares.

## 4. Approaches considered

| Approach | Where the pad lives between visits | Picked? | Why |
|---|---|---|---|
| **A+. Every visitor hosts (P2P mesh)** | Every participant's browser keeps the pad and serves it | **Yes** | Keeps "No server". Fully covers interviews (both online). Covers peers whenever any one of them is online. The CRDT + P2P core is also what any later mailbox would need. |
| A. Owner's browser is the home | Only the owner's browser | No | Peers can't load the pad while the owner's laptop is closed. A+ is the same work with better reach. |
| B. Encrypted mailbox on a Cloudflare Worker | A Durable Object stores ciphertext | No (later add-on) | Always reachable, but the user would run a server and the README promise would change to "no server can read your notes". The free tier (100k Durable Object requests/day, every WebSocket message counts) suits personal use but is shared by every Blankleaf user and can be drained by spam. |
| C. A+ with opt-in mailbox | Both | No (later) | Most work. A+ first; add a mailbox only if the "nobody online" gap hurts in practice. |
| D. P2P live + Google Drive storage | Owner's Drive | No | Every writer must sign in with Google, so a candidate would hit a Google sign-in before typing. Drive can't push changes to a browser without a server webhook. Whole-file writes clobber. Needs an OAuth app and possibly Google review. |
| E. Public Nostr relays as mailbox | Free relays run by strangers | No (maybe as a later backup) | No guarantees: relays may drop data or rate-limit. Metadata is public. Fragile as the only home. |

Rejected outright: public MQTT brokers (test-only), IPFS (needs paid pinning), GitHub Gist
(needs sign-in).

## 5. Decisions made with the user

1. **Approach A+** (every visitor hosts, no server).
2. **Uses:** interviews (simultaneous) and peers (come and go over hours).
3. **Owner closes.** If the owner deletes the pad's note or stops the pad, live sharing stops for
   everyone. "Make private" means **Stop live pad**: there is no separate note-level "private"
   setting, and read-only share links of the same note are not affected.
4. **After close, everyone keeps their copy** as a read-only note marked "Sharing ended", which they
   can duplicate into an ordinary editable note. This follows local-first practice (Excalidraw and
   tldraw rooms, Ink & Switch's local-first principles) and the anti-goal of never losing text.
5. **Everyone with the link can edit.** No view-only pad links in v1.
6. **Presence:** colored cursor and name per person, plus a list of who is here now.
7. **Optional password and optional expiry**, reusing the share dialog's controls.
8. **5 MB cap; at most 8 at once; undo undoes only your own edits.**
9. **Out of scope for v1:** comments, chat, history playback, view-only links, any mailbox server.

Proposals the user accepted without changes (from Claude): pads appear in the note list with a
"live" badge; title, language and Plain/Markdown mode are shared; tabs of one browser count as one
participant; starting a pad again after stopping makes a new link.

## 6. Product behavior

### 6.1 Starting a pad (owner)
- From a note: **"Start live pad…"** (note menu, command palette, and a toolbar button next to
  Share). It opens a dialog like the share dialog: optional password (default **off**, unlike
  shares, because an interview link is usually sent privately and a password slows the candidate
  down; *Claude's call*), optional expiry (**Never**, 1 h, 2 h, 1 day, 1 week; default **Never**),
  and the owner's display name (remembered).
- A password is **off** by default. Turning it on fills in a generated password (12 characters,
  about 59 bits, as `password.ts` makes for shares) that the owner may replace with their own of at
  least 8 characters.
- Confirming turns this note into a live pad: a link is created and copied together with a
  ready-to-send message, as shares do (message includes the password if one is set).
- Locked notes can't become pads. Locking a live pad first asks to stop sharing.
- A note already shared by a read-only share link may also become a pad; the two are independent.

### 6.2 Joining (guest)
- Opening the link shows a join screen: the pad's existence (no content yet), a name field
  (remembered from last time, default "Guest"), a password field if needed, and **Join**.
- On join, the pad opens as a note in the guest's Blankleaf with a **live** badge and stays in
  their note list afterwards. Reopening the link, or the note, rejoins.
- If nobody else who has the pad is online: **"Waiting for someone in this pad…"**, retrying in the
  background until someone appears, the link expires, or the guest leaves. The guest can't type
  before receiving the pad for the first time.
- Same error states as share receiving where they apply: wrong password (with the same cool-down),
  expired, closed by owner, blocked network, sharing service unavailable, too large, corrupt.
- **Full** (8 browsers already in): "This pad is full right now (8 people). Blankleaf will keep
  trying." It retries.

### 6.3 In the pad
- Text, title, language and mode are shared. Wrap, font, spell check and other view settings stay
  personal.
- Remote cursors and selections are drawn in each person's color with a name label. Colors are
  chosen from a fixed palette that meets 3:1 contrast against both themes.
- **People list** (a small "N here" button in the status bar opening a popover): names, colors,
  "(you)", "(owner)". Keyboard-reachable.
- **Status bar** shows one of: "Live · N here", "Waiting for someone…", "Offline: edits saved,
  will sync", "Sharing ended".
- **Undo/redo** undo only your own edits.
- Each person's own copy is saved locally on every change, like any note, and is searchable and
  exportable.

### 6.4 Leaving (guest)
- **"Leave pad"**: stops syncing and serving from this browser. The guest's copy becomes a
  read-only "Left pad" note (same as closed, see 6.6). Rejoining via the link is possible while the
  pad is open.
- Moving a guest's pad note to Trash is the same as leaving. Restoring it from Trash does not rejoin;
  the link does.

### 6.5 Closing (owner)
- **"Stop live pad"**, moving the pad note to Trash, or permanently deleting it all close the pad.
  Moving to Trash closes the pad **when the Trash Undo window ends** (Undo within that window keeps
  the pad live); permanent delete closes at once. The same applies to a guest trashing their copy
  (which leaves the pad). *Claude's call.*
- Live pads the owner has started are listed alongside active shares (the existing active-shares
  indicator and list), each with Stop.
- Closing sends an **owner-signed close message** to everyone online. Every browser that receives
  it stores it, forwards it to anyone it meets later who has the pad, and stops syncing and serving.
  Guests offline at the time learn of it on their next contact with anyone who has it.
- Restoring the owner's note from Trash does not reopen the pad. Sharing again creates a **new pad
  with a new link and key**, seeded with the current text; the old link stays closed.
- **Expiry** closes the pad the same way, automatically, without needing a signed message: every
  browser stops at the expiry time.
- The owner's own note stays an ordinary, editable note after closing.

### 6.6 After close (everyone else)
- Their copy becomes a **read-only note** with a banner: "Sharing ended by the owner on <date>.
  This is your copy." and a **Duplicate as my note** action that makes a normal editable copy.
- The close dialog tells the owner plainly: closing stops future syncing; people already in the
  pad keep the copy they have, like a screenshot, and a modified browser could ignore the close.

### 6.7 Accessibility
- Join, start and stop dialogs follow the existing share dialog patterns (labels, focus order,
  Escape, focus return).
- A polite live region announces "<name> joined", "<name> left", "Waiting for someone", "Pad
  connected", "Sharing ended". Rate-limited so a flapping connection doesn't flood it.
- Remote cursors are decorative for screen readers (`aria-hidden`); the people list is the
  accessible source of who is here.
- Remote edits must not move the local user's cursor or steal focus. No announcement per remote
  keystroke.
- Touch targets ≥ 44 px on the people popover and the banner action.

## 7. Technical design

### 7.1 Document model
- One **Yjs** document per pad: `Y.Text('content')` and a `Y.Map('meta')` holding `title`,
  `language`, `mode`.
- The CodeMirror binding is **y-codemirror.next** (`yCollab`): it syncs the editor with
  `Y.Text`, draws remote cursors from Yjs **awareness**, and supplies an undo manager that tracks
  only local changes. For a pad note it replaces the editor's normal history extension.
- Awareness state per browser: `{ name, color, cursor }`. Never persisted.
- The local note's `content` and meta fields mirror the Yjs document after every change, so search,
  export, preview, word count and everything else keep working on a plain `Note`.

### 7.2 Link and keys
- Link: `<appUrl>#/p/<K>.<exp|0>.<p|n>.<ownerPub>`. `K` is 32 random bytes (base64url); `exp`
  is seconds since the epoch in base36, or `0` for no expiry; `p|n` is the password flag;
  `ownerPub` is the owner's raw Ed25519 public key (32 bytes, base64url). Everything after `#`
  stays in the browser.
- Derivations follow `crypto.ts` (HKDF from `K`, plus PBKDF2 of the password when set), with `exp`,
  the password flag and `ownerPub` bound into every derivation, so an edited link derives nothing
  useful:
  - `padId` (local identity of the pad),
  - **slot peer ids** `slot0…slot7` (see 7.3),
  - a **room key** (AES-256-GCM) that encrypts every pad message,
  - a **join token** proving knowledge of `K` (+ password).
- The owner's Ed25519 **private key** is generated when the pad starts and kept in IndexedDB as a
  non-extractable `CryptoKey`. It signs only the close message. Ed25519 in WebCrypto is available in
  all supported browsers (*Claude's call*; the builder may fall back to ECDSA P-256 if a supported
  browser lacks it, making the link a little longer).

### 7.3 Finding each other (mesh over PeerJS)
- PeerJS has no rooms, so the pad uses **8 slot ids derived from the key**. A browser joining tries
  to register as `slot0`, then `slot1`, … taking the first free one (PeerJS reports `unavailable-id`
  for taken ones). If all 8 are taken, the pad is full (6.2).
- After registering, it connects to every other slot id. Unregistered slots fail fast as
  `peer-unavailable`. It re-scans empty slots periodically (backing off while alone, as today's
  share host does) and accepts incoming connections from others.
- Each connection opens with a mutual join-token check (as `readToken` in shares, compared in
  constant time). Only then is any pad data sent. The handshake should be a challenge–response
  with fresh nonces from both sides (proof = HMAC of the nonces under a key derived from `K` +
  password), so a captured proof can't be replayed.
- **Password strength (accepted limit).** Anyone with the link can register a slot id and receive
  join proofs, so a link-holder without the password could try to guess it offline. This is
  accepted: the password costs a PBKDF2 (600k) step per guess and the default is a generated
  59-bit password, which is out of reach. Weak custom passwords are the owner's risk; the dialog
  keeps the 8-character minimum. No PAKE library. *Claude's call.*
- **Wrong-password back-off** is per connection (per remote peer id), not pad-wide, so a stranger
  with the link can't put every member into a cool-down that also blocks real members reconnecting.
  *Claude's call.*
- **Lock-out is best effort (accepted limit).** Someone with the link could deliberately squat slot
  ids on the public signaling server and make the pad unreachable; with no server there is no way to
  evict them. The remedy is **Stop live pad** and start a new one with a new link. The owner can't
  remove one participant in v1. The README and the stop dialog say so. *Claude's call.*
- All pad messages after the handshake are AES-GCM encrypted with the room key. The data channel's
  own DTLS is not relied on, because the signaling server could in principle swap fingerprints.
- **Background serving.** Like today's share host (`shareHost.resume()` at startup), every open
  Blankleaf window serves the live pads it holds, not only while the pad note is open, because
  come-and-go depends on it. The pad chunk is therefore loaded at startup **only if** the `pads`
  table has a live pad; people without pads load nothing new. A pad with no expiry is served until
  it is stopped or left. *Claude's call.*
- **Active before idle.** A browser is *active* in a pad while the pad note is open in one of its
  tabs, and *idle* otherwise. Idle browsers must never keep an active browser (or the owner) out:
  the builder designs the slot scheme so that, for example, there are more slot ids than the cap
  of 8 connections and idle browsers yield their slot or connection when an active one needs it.
  The rule that matters: at most 8 browsers connected at once, active ones first.
- **One participant per browser:** a Web Lock per pad picks the tab that holds the slot and the
  network connections. Other tabs of that browser exchange Yjs updates and awareness with it over a
  BroadcastChannel and take over the lock if that tab closes, as the share host does today.

### 7.4 Pad protocol (inside the encrypted channel)
- Versioned messages, JSON text with `raw` serialization and the same 64 KB per-message cap as
  `peerTransport.ts`. Binary Yjs payloads are base64.
- **Sync:** Yjs sync protocol steps (state vector → missing updates), then live updates. Large
  initial syncs are split into parts under 16 KB, as share parts are.
- **Awareness:** y-protocols awareness updates.
- **Close:** `{ type: 'closed', padId, at, sig }`, Ed25519 signature by the owner over
  `padId ‖ at`. Verified against `ownerPub` from the link before acting. A browser that holds a
  valid close answers any handshake with it and nothing else, and keeps doing so (as an idle,
  lowest-priority participant) for **30 days after the close or until the pad's expiry, whichever
  comes first**; then it stops all pad network activity. *Claude's call*, like share tombstones
  but bounded for pads that never expire.
- Every incoming message is validated (types, sizes) before use, as `protocol.ts` does. Updates that
  would push the document past 5 MB are refused and the sender is told the pad is full; the local
  user sees "This pad reached its 5 MB limit."

### 7.5 Storage
- New Dexie version adding a **`pads`** table: `padId` (key), `noteId`, `role` (`owner|guest`),
  link parts (`K`, `exp`, password flag, `ownerPub`), the owner's private key (owner only), the
  stored close message if any, `state` (`live|closed|left`), and the encoded **Yjs document**
  (`Y.encodeStateAsUpdate`, compacted periodically). The password itself is never stored; the
  derived keys are kept as non-extractable `CryptoKey`s so rejoining after a reload needs no
  password re-entry (*Claude's call*, matching how shares resume).
- The note row mirrors the text so the rest of the app is unchanged. The Yjs document is the source
  of truth for pad notes; normal persistence must not raise rev conflicts or conflict copies for
  them. Cross-tab consistency for pad notes goes through the pad's BroadcastChannel (7.3), not
  `sync.ts` reloads.
- Encryption at rest stays a non-goal, as for all notes.

### 7.6 Lazy loading
- Opening a `#/p/` link, starting a pad, opening a pad note, or starting up with a live pad in the
  `pads` table (7.3) loads one chunk containing Yjs,
  y-protocols, y-codemirror.next, the pad protocol and PeerJS (already lazy today). Nothing new in
  the start-up bundle except the route check, the dialog trigger and the `pads` table definition.
- The builder measures the chunk and the start-up bundle; the start-up bundle must stay ≤ 360 KB gz.

### 7.7 README and privacy wording
- Add a "Live pads" section: who can read (people with the link and password), what PeerJS's
  servers see (peer ids, IPs, encrypted traffic via TURN when needed), that the pad lives only in
  participants' browsers, that it can't be reached when none of them is online, and that closing
  can't erase copies others already have. The "No server" line stays true.

## 8. Testing priorities
- Unit: link build/parse, derivations bound to exp/flag/ownerPub, close signature verify/reject,
  protocol validation, slot claiming, 5 MB refusal.
- Multi-peer integration with the in-memory and BroadcastChannel transports: 3+ peers editing at
  once converge; a peer that edits offline merges on reconnect; a late joiner gets the pad from a
  guest when the owner is offline; close spreads to a peer that was offline; a forged close is
  ignored; a 9th browser is told the pad is full.
- Editor: remote edits don't move the local cursor; undo affects only local edits; pad note mirrors
  into the note row.
- E2E (Playwright, two or more browser contexts, the BroadcastChannel transport): start, join with
  password, type both ways, close, "Sharing ended" copy; accessibility checks on the new dialogs
  and the people list.
- Bundle-size check in CI stays green.

## 9. Left to the builder
- Exact re-scan and back-off timings, part sizes and compaction schedule.
- The cursor color palette (within the 3:1 contrast rule) and badge styling.
- Exact wording of messages, within the meaning above.
- Whether pad messages use one data channel per peer or separate channels for sync and awareness.
- How the join screen looks, following the existing share view.
- Splitting delivery into steps (for example: two-peer pad, then mesh and come-and-go, then
  presence, then close and expiry).
