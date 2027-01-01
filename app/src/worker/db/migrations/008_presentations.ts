// Add presentations only for mounts that used the old factory list. Preserve custom filters.
export const PRESENTATIONS_SQL = `
UPDATE data_sources SET include_exts_json='["docx","xlsx","xls","csv","pdf","md","txt","code","pptx","ppt"]'
  WHERE include_exts_json='["docx","xlsx","xls","csv","pdf","md","txt","code"]';
CREATE TABLE slide_batches (
  raw_file_id TEXT NOT NULL REFERENCES raw_files(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  digest TEXT NOT NULL,
  links_json TEXT NOT NULL,
  PRIMARY KEY (raw_file_id, scope, digest)
);
INSERT INTO schema_migrations(version,applied_at) VALUES (8, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
`
