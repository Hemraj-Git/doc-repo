-- =============================================================================
-- Two more folder-access levels. Each level includes the ones before it:
--
--   read    View    see and open the files
--   write   Upload  also add files
--   create  Create  also make sub-folders and document requirements
--   manage  Full    also delete (to the Trash) documents and sub-folders
--
-- On its own because Postgres cannot use a new enum value in the transaction that
-- adds it. The functions that use them follow in the next migration.
-- =============================================================================

alter type public.folder_access add value if not exists 'create';
alter type public.folder_access add value if not exists 'manage';
