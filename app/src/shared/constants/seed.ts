import type { AppSettings, ProviderType } from '../types/domain'

export const DEFAULT_APP_SETTINGS: Omit<AppSettings, 'dataDir'> = {
  pdfFont: 'PingFang SC / Microsoft YaHei',
  autoBackup: true,
  desensitize: {
    enabledForCloud: true,
    entities: {
      client: true,
      person: true,
      phoneEmail: true,
      amount: true,
      urlIp: true
    },
    customDict: ''
  },
  pptSkill: {
    enabled: true,
    name: 'ppt-master',
    version: 'builtin-v2',
    ratio: '16:9',
    theme: 'navy',
    masterPptx: '',
    pipeline: 'Source → Design Spec → SVG Slides → Native DrawingML (.pptx)'
  }
}

export interface DefaultProviderSeed {
  id: string
  name: string
  type: ProviderType
  isDefault: boolean
  maskEnabled: boolean
  status: string
  config: Record<string, unknown>
}

export const DEFAULT_PROVIDERS: DefaultProviderSeed[] = [
  {
    id: 'ccr',
    name: '本地 CCR / Claude Code CLI',
    type: 'ccr',
    isDefault: true,
    maskEnabled: false,
    status: 'online',
    config: {
      endpoint: 'http://127.0.0.1:3456/v1/messages',
      mode: 'gateway',
      routeModel: 'default',
      cliCmd: '',
      timeoutMs: 180000,
      maxConcurrency: 3,
      desc: '默认模型引擎：优先直连本机 CCR 网关，未启动网关时自动探测并回退本机 ccr / claude CLI 非交互调用。'
    }
  },
  {
    id: 'codex',
    name: '本地 Codex CLI',
    type: 'codex',
    isDefault: false,
    maskEnabled: false,
    status: 'ready',
    config: {
      binPath: '',
      args: 'exec --json --ephemeral --sandbox read-only -',
      timeoutMs: 180000,
      maxConcurrency: 2,
      desc: '内置可切换：自动探测本机 PATH 与 ChatGPT/Codex 桌面端内置 CLI，强制只读沙箱，擅长代码解读与详细设计。'
    }
  },
  {
    id: 'cloud_ds',
    name: 'DeepSeek-V3（云端 OpenAI 兼容）',
    type: 'openai',
    isDefault: false,
    maskEnabled: true,
    status: 'configured',
    config: {
      endpoint: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      timeoutMs: 120000,
      maxConcurrency: 4,
      desc: '云端配置示例：API Key 存入系统密钥链，发送前自动经脱敏网关替换敏感实体。'
    }
  },
  {
    id: 'local_ollama',
    name: '本机 Ollama（纯离线备选）',
    type: 'ollama',
    isDefault: false,
    maskEnabled: false,
    status: 'standby',
    config: {
      endpoint: 'http://127.0.0.1:11434',
      model: 'qwen2.5:14b',
      strictLocalOnly: true,
      timeoutMs: 180000,
      maxConcurrency: 1,
      desc: '完全断网环境可用，严格仅限本机 GGUF 模型，适合本地低成本批量提炼历史文档。'
    }
  }
]

export const DEFAULT_TASK_ROUTES: Array<{ taskType: string; providerId: string }> = [
  { taskType: 'extract', providerId: 'ccr' },
  { taskType: 'draft', providerId: 'ccr' },
  { taskType: 'code', providerId: 'codex' },
  { taskType: 'qa', providerId: 'ccr' },
  { taskType: 'template', providerId: 'cloud_ds' },
  { taskType: 'embedding', providerId: 'local_ollama' }
]
