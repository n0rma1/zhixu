import { describe, expect, it } from 'vitest'
import {
  autoSyncLabel,
  formatLastSync,
  sourcePrimaryAction,
  unbindConfirmTitle,
  unbindToMixedLabel
} from '../../src/shared/source-actions'

describe('目录卡片操作区文案助手', () => {
  it('按空间层级生成解绑转混合目录的菜单项与确认弹窗标题', () => {
    expect(unbindToMixedLabel('project')).toBe('解绑项目，更新为混合目录')
    expect(unbindToMixedLabel('product')).toBe('解绑产品，更新为混合目录')
    expect(unbindToMixedLabel('personal')).toBe('解绑个人空间，更新为混合目录')
    expect(unbindConfirmTitle('project')).toBe('确认解绑项目并更新为混合目录？')
    expect(unbindConfirmTitle('product')).toBe('确认解绑产品并更新为混合目录？')
    expect(unbindConfirmTitle('personal')).toBe('确认解绑个人空间并更新为混合目录？')
  })

  it('把监听模式映射为自动同步状态文案', () => {
    expect(autoSyncLabel('realtime')).toBe('自动同步中')
    expect(autoSyncLabel('scheduled')).toBe('定时同步')
    expect(autoSyncLabel('manual')).toBe('手动触发')
  })

  it('根据注入的当前时间格式化上次扫描相对时间', () => {
    const now = new Date('2026-03-10T12:00:00+08:00').getTime()
    expect(formatLastSync(null, now)).toBe('上次扫描：尚未扫描')
    expect(formatLastSync('not-a-date', now)).toBe('上次扫描：尚未扫描')
    const ago = (minutes: number) => new Date(now - minutes * 60000).toISOString()
    expect(formatLastSync(ago(0), now)).toBe('上次扫描：刚刚')
    expect(formatLastSync(ago(5), now)).toBe('上次扫描：5 分钟前')
    expect(formatLastSync(ago(59), now)).toBe('上次扫描：59 分钟前')
    expect(formatLastSync(ago(60), now)).toBe('上次扫描：1 小时前')
    expect(formatLastSync(ago(26 * 60), now)).toBe('上次扫描：1 天前')
    expect(formatLastSync(ago(45 * 24 * 60), now)).toBe(
      `上次扫描：${new Date(now - 45 * 24 * 60 * 60000).toLocaleDateString('zh-CN')}`
    )
  })

  it('目录类型不再区分，主按钮统一为「整理与提炼」（入口心智统一）', () => {
    expect(sourcePrimaryAction({ mixed: true }).label).toBe('整理与提炼')
    expect(sourcePrimaryAction({ mixed: false }).label).toBe('整理与提炼')
    expect(sourcePrimaryAction({}).label).toBe('整理与提炼')
  })
})
