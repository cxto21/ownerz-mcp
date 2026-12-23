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

- Web: `/projects` (sidebar and catalog card open it; tools never
  become navbar items). Thin client over the HTTP API.
- MCP: `quote_project_memory`, `create_project`, `list_projects`,
  `get_project_board`, `update_project`, `delete_project`,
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

## Scope, privacy, retention

Every project and item is scoped to the account **and** the credential
network: a Sepolia credential only sees Sepolia projects, a mainnet
credential only mainnet projects, and balances never convert. Writes
require the `tools:run` scope.

Content is plaintext in Ownerz storage (D1). The Worker reads it to
render boards and run search, so Project Memory is **not**
end-to-end encrypted. Never store secrets, keys, or seeds here;
Secret Vault is ciphertext-only for those. Retention is until the
owner deletes the item/project.

## Pricing and caps

Storage class. Reads, board, inbox, search, export, task moves,
answers, and deletes are free. A write whose stored payload is at
most 2 KB is free, so ordinary tasks, decisions, and questions cost
nothing; a larger write costs 1 credit per started 10 KB of the new
payload, quoted exactly before charge (`quote_project_memory`) and
refunded if the write does not land. Trial credits never pay for the
paid writes (storage spend-wall); free small writes need no credits.

Caps per account on each network: 20 projects, 1,000 items per
project, 2,000 items and 5 MB total. Title 200 chars, body 50,000
chars, answer 20,000 chars, 10 labels, 20 acceptance criteria. Lists
are paginated (default 50, max 100); export is bounded to 200 items
and 1 MB per call, paged with `limit`/`offset`. Daily write caps:
500 per account, 10,000 global.

Creates accept an `idempotency_key` (scoped to account and network;
same key with different input is a 409, replay never recharges).
Updates accept `expected_version` as a compare-and-swap guard;
a stale version is a 409 with no charge.

## Export format

Each item becomes a markdown file with YAML frontmatter (`id` like
`task-1`, `title`, `status` — task columns export as `Backlog`,
`To Do`, `In Progress`, `Review`, `Done` — dates, labels, priority,
assignee, milestone, due date, and the Ownerz id), a Description
section, an Acceptance Criteria checklist for tasks, and an Answer
section for answered questions. File names are
`backlog/tasks/task-1 - <slug>.md` and likewise for the other kinds,
numbered in creation order per kind.
