import { DEFAULT_EXCLUDE_RULES } from '../../../shared/source-exclusions'

export const INIT_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS model_providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('ccr','codex','openai','anthropic','gemini','ollama')),
  config_json TEXT NOT NULL,
  api_key_encrypted TEXT,
  is_default INTEGER NOT NULL DEFAULT 0,
  mask_enabled INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'configured',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS task_routes (
  task_type TEXT PRIMARY KEY CHECK(task_type IN ('extract','draft','code','qa','template','embedding')),
  provider_id TEXT NOT NULL REFERENCES model_providers(id) ON DELETE RESTRICT,
  model_override TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  current_version TEXT NOT NULL DEFAULT 'V1.0',
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  line TEXT NOT NULL CHECK(line IN ('产品','售前','交付实施')),
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  color TEXT NOT NULL DEFAULT '#4361ee',
  stage_idx INTEGER NOT NULL DEFAULT 0,
  stages_json TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  profile_json TEXT NOT NULL,
  is_archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS data_sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  root_path TEXT NOT NULL,
  tier TEXT NOT NULL CHECK(tier IN ('personal','product','project')),
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  recursive INTEGER NOT NULL DEFAULT 1,
  include_exts_json TEXT NOT NULL,
  exclude_rules TEXT NOT NULL DEFAULT '${DEFAULT_EXCLUDE_RULES.replaceAll("'", "''")}',
  watch_mode TEXT NOT NULL CHECK(watch_mode IN ('realtime','scheduled','manual')) DEFAULT 'realtime',
  auto_approve_threshold INTEGER,
  status TEXT NOT NULL DEFAULT 'idle',
  stats_json TEXT NOT NULL DEFAULT '{}',
  last_sync_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK(
    (tier = 'personal' AND project_id IS NULL) OR
    (tier = 'product' AND product_id IS NOT NULL AND project_id IS NULL) OR
    (tier = 'project' AND project_id IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS raw_files (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES data_sources(id) ON DELETE CASCADE,
  rel_path TEXT NOT NULL,
  abs_path TEXT NOT NULL,
  ext TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  mtime_ms INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  parser_version INTEGER NOT NULL DEFAULT 1,
  parse_status TEXT NOT NULL CHECK(parse_status IN ('pending','parsed','failed','skipped')) DEFAULT 'pending',
  error_msg TEXT,
  is_removed INTEGER NOT NULL DEFAULT 0,
  last_parsed_at TEXT,
  UNIQUE(source_id, rel_path)
);
CREATE INDEX IF NOT EXISTS idx_raw_files_source_removed ON raw_files(source_id, is_removed);

CREATE TABLE IF NOT EXISTS file_chunks (
  id TEXT PRIMARY KEY,
  raw_file_id TEXT NOT NULL REFERENCES raw_files(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  origin_anchor TEXT NOT NULL,
  content TEXT NOT NULL,
  token_count INTEGER NOT NULL,
  sha256 TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_file_chunks_file ON file_chunks(raw_file_id, chunk_index);

CREATE TABLE IF NOT EXISTS knowledge_cards (
  id TEXT PRIMARY KEY,
  tier TEXT NOT NULL CHECK(tier IN ('personal','product','project')),
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  raw_file_id TEXT REFERENCES raw_files(id) ON DELETE SET NULL,
  card_type TEXT NOT NULL CHECK(card_type IN (
    '业务规则','关键决策','功能能力','接口与数据','案例经验','术语与口径','待确认项','项目状态'
  )),
  status TEXT NOT NULL CHECK(status IN (
    'pending_review','active','archived','rejected','source_removed'
  )) DEFAULT 'pending_review',
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  origin_label TEXT NOT NULL,
  origin_anchor TEXT NOT NULL DEFAULT '',
  version_label TEXT NOT NULL DEFAULT 'V1.0',
  confidence INTEGER NOT NULL DEFAULT 90,
  applicable_condition TEXT,
  superseded_by TEXT REFERENCES knowledge_cards(id) ON DELETE SET NULL,
  promoted_from_card_id TEXT,
  used_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cards_scope_status ON knowledge_cards(tier, project_id, product_id, status);
CREATE INDEX IF NOT EXISTS idx_cards_type ON knowledge_cards(card_type, status);

CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_cards_fts USING fts5(
  card_id UNINDEXED,
  title_tokens,
  content_tokens,
  origin_tokens,
  tokenize = 'unicode61'
);

CREATE TABLE IF NOT EXISTS conflict_records (
  id TEXT PRIMARY KEY,
  tier TEXT NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  business_object TEXT NOT NULL,
  old_card_id TEXT NOT NULL REFERENCES knowledge_cards(id) ON DELETE CASCADE,
  new_card_id TEXT NOT NULL REFERENCES knowledge_cards(id) ON DELETE CASCADE,
  ai_advice TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('open','resolved_replace','resolved_coexist','resolved_todo')) DEFAULT 'open',
  resolution_note TEXT,
  created_at TEXT NOT NULL,
  resolved_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_conflicts_status ON conflict_records(status, project_id);

CREATE TABLE IF NOT EXISTS templates (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  group_line TEXT NOT NULL CHECK(group_line IN ('产品','售前','交付实施','通用能力')),
  mode TEXT NOT NULL CHECK(mode IN ('doc','table','proto','ppt','gantt')),
  is_builtin INTEGER NOT NULL DEFAULT 0,
  current_version_id TEXT,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS template_versions (
  id TEXT PRIMARY KEY,
  template_id TEXT NOT NULL REFERENCES templates(id) ON DELETE CASCADE,
  version_num INTEGER NOT NULL,
  sections_json TEXT NOT NULL,
  fields_json TEXT NOT NULL,
  rules_text TEXT NOT NULL,
  sample_text TEXT NOT NULL,
  format_config_json TEXT NOT NULL,
  checks_json TEXT NOT NULL,
  master_file_path TEXT,
  change_log TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE(template_id, version_num)
);

CREATE TABLE IF NOT EXISTS template_edit_feedback (
  id TEXT PRIMARY KEY,
  template_id TEXT NOT NULL REFERENCES templates(id) ON DELETE CASCADE,
  deliverable_id TEXT NOT NULL,
  section_title TEXT NOT NULL,
  original_text TEXT NOT NULL,
  edited_text TEXT NOT NULL,
  edit_ratio REAL NOT NULL,
  analyzed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS deliverables (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  template_id TEXT NOT NULL REFERENCES templates(id) ON DELETE RESTRICT,
  template_version_id TEXT NOT NULL REFERENCES template_versions(id) ON DELETE RESTRICT,
  title TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode IN ('doc','table','proto','ppt','gantt')),
  status TEXT NOT NULL CHECK(status IN ('draft','reviewing','confirmed','archived')) DEFAULT 'draft',
  current_version_num INTEGER NOT NULL DEFAULT 1,
  model_used TEXT NOT NULL,
  inputs_json TEXT NOT NULL,
  content_json TEXT NOT NULL,
  open_items_json TEXT NOT NULL DEFAULT '[]',
  qa_result_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_deliverables_project ON deliverables(project_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS deliverable_versions (
  id TEXT PRIMARY KEY,
  deliverable_id TEXT NOT NULL REFERENCES deliverables(id) ON DELETE CASCADE,
  version_num INTEGER NOT NULL,
  content_json TEXT NOT NULL,
  citation_snapshot_json TEXT NOT NULL,
  diff_summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE(deliverable_id, version_num)
);

CREATE TABLE IF NOT EXISTS deliverable_relations (
  id TEXT PRIMARY KEY,
  upstream_id TEXT NOT NULL REFERENCES deliverables(id) ON DELETE CASCADE,
  downstream_id TEXT NOT NULL REFERENCES deliverables(id) ON DELETE CASCADE,
  relation_type TEXT NOT NULL CHECK(relation_type IN ('derived_from','converted_to_ppt')),
  created_at TEXT NOT NULL,
  UNIQUE(upstream_id, downstream_id, relation_type)
);

CREATE TABLE IF NOT EXISTS plan_tasks (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  deliverable_id TEXT REFERENCES deliverables(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  priority TEXT NOT NULL CHECK(priority IN ('P0 紧急','P1 高','P2 中','P3 低')) DEFAULT 'P1 高',
  status TEXT NOT NULL CHECK(status IN ('未开始','进行中','有风险','已阻塞','已完成')) DEFAULT '未开始',
  role TEXT NOT NULL DEFAULT '',
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  pct INTEGER NOT NULL DEFAULT 0 CHECK(pct BETWEEN 0 AND 100),
  is_milestone INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_plan_tasks_filter ON plan_tasks(project_id, priority, status);

CREATE TABLE IF NOT EXISTS todo_items (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  due_date TEXT,
  source_type TEXT NOT NULL CHECK(source_type IN ('meeting','qa','conflict','plan','manual')),
  ref_type TEXT,
  ref_id TEXT,
  done INTEGER NOT NULL DEFAULT 0,
  done_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_todo_items_project_done ON todo_items(project_id, done, due_date);

CREATE TABLE IF NOT EXISTS assistant_messages (
  id TEXT PRIMARY KEY,
  mode TEXT NOT NULL CHECK(mode IN ('qa','debug')),
  scope TEXT NOT NULL CHECK(scope IN ('project','product','personal','all')),
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('user','assistant')),
  content TEXT NOT NULL,
  citations_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS background_jobs (
  id TEXT PRIMARY KEY,
  job_type TEXT NOT NULL CHECK(job_type IN ('folder_scan','card_extract','doc_generate','ppt_compile','export')),
  status TEXT NOT NULL CHECK(status IN ('queued','running','paused','completed','failed','cancelled')),
  progress_current INTEGER NOT NULL DEFAULT 0,
  progress_total INTEGER NOT NULL DEFAULT 0,
  payload_json TEXT NOT NULL DEFAULT '{}',
  error_msg TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
`
