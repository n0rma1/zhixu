// Only retire the exact, keyless factory example. Do not redirect user-selected routes.
export const RETIRE_CLOUD_EXAMPLE_SQL = `
CREATE TEMP TABLE unused_sample AS
  SELECT id FROM model_providers WHERE id='cloud_ds' AND type='openai'
    AND name='DeepSeek-V3（云端 OpenAI 兼容）'
    AND is_default=0 AND mask_enabled=1 AND api_key_encrypted IS NULL
    AND json_valid(config_json)
    AND json_extract(config_json,'$.endpoint')='https://api.deepseek.com/v1'
    AND json_extract(config_json,'$.model')='deepseek-chat'
    AND json_extract(config_json,'$.timeoutMs')=120000
    AND json_extract(config_json,'$.maxConcurrency')=4
    AND json_extract(config_json,'$.desc')='云端配置示例：API Key 存入系统密钥链，发送前自动经脱敏网关替换敏感实体。'
    AND (SELECT count(*) FROM json_each(config_json))=5
    AND EXISTS (SELECT 1 FROM model_providers WHERE is_default=1)
    AND NOT EXISTS (SELECT 1 FROM task_routes WHERE provider_id='cloud_ds'
      AND (task_type<>'template' OR model_override IS NOT NULL));
UPDATE task_routes SET provider_id=(SELECT id FROM model_providers WHERE is_default=1 LIMIT 1),
  updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE provider_id IN (SELECT id FROM unused_sample);
DELETE FROM model_providers WHERE id IN (SELECT id FROM unused_sample);
DROP TABLE unused_sample;
INSERT INTO schema_migrations(version,applied_at) VALUES (7, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
`
