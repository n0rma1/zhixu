import { expect, it } from 'vitest'
import { isArchiveFolder } from '../../src/shared/archive-folders'
import { buildIgnoreFilter } from '../../src/worker/ingestion/source-exclusions'

it.each(['2025_已归档', '项目资料归档', 'Archive', 'Archived-2024'])('recognizes archive folder %s', name => expect(isArchiveFolder(name)).toBe(true))
it.each(['未归档', '归档方案', '项目资料'])('does not classify active folder %s', name => expect(isArchiveFolder(name)).toBe(false))
it('skips nested archive directories when enabled', () => expect(buildIgnoreFilter('', true).reason('projects/Archived-2024/file.md')).toBe('archive'))
it('includes archive directories when disabled', () => expect(buildIgnoreFilter('', false).reason('projects/Archive/file.md')).toBeUndefined())
it('does not exclude a file merely because its name contains an archive marker', () => expect(buildIgnoreFilter('', true).reason('projects/已归档.md')).toBeUndefined())
