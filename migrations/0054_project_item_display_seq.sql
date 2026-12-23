-- Stable human-readable item ids for Project Memory (TASK-1, DOC-2, ...).
-- display_seq is assigned once at creation, per project and kind, and
-- never reused or renumbered when other items are deleted, so kanban
-- cards, search, detail views, and markdown export can all show the
-- same short id. The full item id remains the API/MCP identifier.
ALTER TABLE project_memory_items ADD COLUMN display_seq INTEGER;

-- Backfill existing rows in creation order per project/kind. Deleted
-- legacy rows are counted too, so a sequence number is never reused
-- after cleanup hard-deletes them.
UPDATE project_memory_items
   SET display_seq = (
     SELECT COUNT(*)
       FROM project_memory_items AS earlier
      WHERE earlier.project_id = project_memory_items.project_id
        AND earlier.kind = project_memory_items.kind
        AND (earlier.created_at < project_memory_items.created_at
             OR (earlier.created_at = project_memory_items.created_at
                 AND earlier.id <= project_memory_items.id))
   )
 WHERE display_seq IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS project_memory_items_display_seq
  ON project_memory_items (project_id, kind, display_seq)
  WHERE display_seq IS NOT NULL;
