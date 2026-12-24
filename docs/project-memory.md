# Project Memory

Account-private project boards for agents and people, at `/projects`,
over MCP, and over HTTP (`/api/project-memory/*`). One board per
project: tasks in kanban columns (`backlog`, `todo`, `in_progress`,
`review`, `done`), plus decisions (`proposed`, `accepted`, `rejected`,
`superseded`), docs (`draft`, `published`, `archived`), milestones
(`planned`, `active`, `done`, `cancelled`), and questions (`open`,
`answered`, `closed`) forming an ask/answer inbox across projects.

Clean-room Ownerz implementation. The markdown export is
backlog-compatible in concept — one frontmatter file per item under
`backlog/{tasks,decisions,docs,milestones,questions}/` plus an index
README — inspired by the MIT-licensed Backlog.md pattern; no
third-party code or UI is copied and no external connector is called.
See `THIRD_PARTY_NOTICES.md`.

## Surfaces

- Web: `/projects` list (sidebar and catalog card open it; tools never
  become navbar items) and the focused `/projects/<project_id>` view.
  Thin client over the HTTP API.
- MCP: `quote_project_memory`, `create_project`, `list_projects`,
  `get_project`, `get_project_board`, `update_project`, `delete_project`,
  `create_project_item`, `list_project_items`, `get_project_item`,
  `update_project_item`, `move_project_task`, `delete_project_item`,
  `list_project_inbox`, `answer_project_question`,
  `search_project_memory`, `export_project_memory`.
- HTTP parity: `POST /api/project-memory/quote`,
  `POST|GET /api/project-memory/projects`,
  `GET|PATCH|DELETE /api/project-memory/projects/:id`,
  `GET /api/project-memory/projects/:id/board`,
  `POST|GET /api/project-memory/projects/:id/items`,
  `GET /api/project-memory/projects/:id/export` (`?format=markdown`
  for the combined bundle), `GET|PATCH|DELETE
  /api/project-memory/items/:id`,
  `POST /api/project-memory/items/:id/move`,
  `POST /api/project-memory/items/:id/answer`,
  `GET /api/project-memory/inbox`, `GET /api/project-memory/search?q=`.

## Project ids and direct links

Each project has a stable human display id (`PROJECT-1`, `PROJECT-2`,
...) assigned once per account and network and never reused after a
delete, plus the opaque `project_id`. Create/list/get/board/search and
export return `display_id`, `direct_path`, and `direct_url`
(`https://ownerz.naiamstudio.com/projects/<project_id>`), so an agent
can hand the human owner a direct link; item results link to
`/projects/<project_id>?item=TASK-1` and the focused view highlights
that item. List and search match name, `PROJECT-n`, or opaque id, and
API/MCP project arguments accept either id.

The id and link are identifiers, **not credentials**: the focused page
shell carries no project data, and every read/write still requires the
owning account on the same network. Another account, or the same
account on the other network, gets the same not-found as a missing id
with no metadata. Signed-out visitors are sent to wallet sign-in with
`returnTo` preserved. Sharing a project with another person is a
separate future explicit share token (permission, expiry, revoke);
the owner direct link never grants access by itself.

## Scope, privacy, retention

Every project and item is scoped to the account **and** the credential
network: a Sepolia credential only sees Sepolia projects, a mainnet
credential only mainnet projects, and balances never convert. Writes
require the `tools:run` scope.

Content is plaintext in Ownerz storage (D1). The Worker reads it to
render boards and run search, so Project Memory is **not**
end-to-end encrypted. Never store secrets, keys, or seeds here;
Secret Vault is ciphertext-only for those. Retention is until the
owner deletes the item/project; paid storage lots renew on the
next write after expiry and never auto-delete content.

## Pricing and caps

Storage class, size x time. Reads, board, inbox, search, export,
task moves, and deletes are free. The first 256 KB (262,144 bytes)
stored per account **on each network** is free. Above that, excess
storage is bought in 365-day lots:

`ceil(max(0, total_bytes - 262,144) / 40,960) * ceil(365 / 30)` credits

That is 13 credits per started 40,960-byte excess block per lot:
1 MB stored = 247 credits, 5 MB stored = 1,508 credits. A write
(create, update, or answer) charges only the blocks not already
covered by an unexpired lot on that network, so shrinking and
regrowing inside a lot period never double-charges, and chunking
many small writes cannot stay free past the allowance. A write
after a lot expires renews the uncovered excess for another
365 days before it lands; content is never auto-deleted at expiry
(reads and deletes stay free). `quote_project_memory` prices a
resulting total (`byte_size` added to `current_total_bytes`,
default 0) assuming no active lot coverage; covered writes charge
less, down to zero. Trial credits never pay for lots (storage
spend-wall); writes inside the allowance need no credits. Charges
are refunded if the write does not land.

Caps per account on each network: 20 projects, 1,000 items per
project, 2,000 items and 5 MB total, enforced atomically on
creates, updates, and answers alike. Title 200 chars, body 50,000
chars, answer 20,000 chars, 10 labels, 20 acceptance criteria.
Lists are paginated (default 50, max 100); export is bounded to
200 items and 1 MB per call, paged with `limit`/`offset`. Daily
write caps: 500 per account, 10,000 global.

Deletes are permanent hard deletes: project/item plaintext is
removed, not soft-deleted, and legacy soft-deleted rows are
cleaned up on write paths, so create/delete churn cannot grow
storage. Lot credits already paid are not refunded on delete;
lot coverage remains usable until expiry.

Creates accept an `idempotency_key` (scoped to account and network;
same key with different input is a 409, replay never recharges).
Updates accept `expected_version` as a compare-and-swap guard;
a stale version is a 409 with no charge.

## Item ids

Every item gets a stable human id at creation, numbered per project
and kind: `TASK-1`, `DECISION-1`, `DOC-1`, `MILESTONE-1`,
`QUESTION-1` (migration `0054_project_item_display_seq.sql`, backfilled
in creation order). It is returned as `display_id` (with
`display_seq`) by create/list/board/search/inbox/detail/update/move/
answer, shown on kanban cards with Copy ID and in the expandable card
detail next to the full `item_id`, and search matches it (for example
`TASK-1`). Deletes never renumber surviving items and a deleted number
is never reused. The full `item_id` remains the API/MCP identifier for
update/move/delete/answer calls.

## Export format

Each item becomes a markdown file with YAML frontmatter (`id` like
`task-1`, `display_id: "TASK-1"`, `title`, `status` — task columns export as `Backlog`,
`To Do`, `In Progress`, `Review`, `Done` — dates, labels, priority,
assignee, milestone, due date, and the Ownerz id), a Description
section, an Acceptance Criteria checklist for tasks, and an Answer
section for answered questions. File names are
`backlog/tasks/task-1 - <slug>.md` and likewise for the other kinds,
using the stable display sequence, so paged exports and exports after
deletes keep the same file identity as the board.

## Project journal (hash chain)

Append-only journal per project: `POST|GET
/api/project-memory/projects/:id/journal`, `GET .../journal/verify`,
`GET .../journal/snapshot`; MCP `append_project_journal` /
`verify_project_journal`. Entries are SHA-512 hash-chained
(genesis bound to account+network+project), database triggers reject
UPDATE/DELETE, and verification returns head and snapshot hashes.
Tamper-evident, not tamper-proof: anchor the snapshot hash outside
the table (receipt/export) to detect a full rewrite. Plaintext
account-private storage, never for secrets.
