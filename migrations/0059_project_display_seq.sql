-- Stable human-readable project ids (PROJECT-1, PROJECT-2, ...).
-- display_seq is assigned once at creation, per account and network,
-- and never reused or renumbered when a project is deleted. It is an
-- identifier for people and agents, never an access credential: the
-- opaque project id stays in direct links and every read/write still
-- requires the owning account on the same network.
ALTER TABLE project_memory_projects ADD COLUMN display_seq INTEGER;

-- Backfill existing rows in creation order per account/network.
-- Deleted legacy rows are counted too, so a sequence number is never
-- reused after cleanup hard-deletes them.
UPDATE project_memory_projects
   SET display_seq = (
     SELECT COUNT(*)
       FROM project_memory_projects AS earlier
      WHERE earlier.account_id = project_memory_projects.account_id
        AND earlier.network = project_memory_projects.network
        AND (earlier.created_at < project_memory_projects.created_at
             OR (earlier.created_at = project_memory_projects.created_at
                 AND earlier.id <= project_memory_projects.id))
   )
 WHERE display_seq IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS project_memory_projects_display_seq
  ON project_memory_projects (account_id, network, display_seq)
  WHERE display_seq IS NOT NULL;
