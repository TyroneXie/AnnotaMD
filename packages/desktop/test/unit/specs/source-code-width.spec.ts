import { readSource as readFileSync } from '../readSource'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const componentDir = resolve(here, '../../../src/renderer/src/components/editorWithTabs')

describe('sourceCode width', () => {
  it('uses the same editor-area width as WYSIWYG mode', () => {
    const sourceCode = readFileSync(resolve(componentDir, 'sourceCode.vue'), 'utf8')
    const wysiwyg = readFileSync(resolve(componentDir, 'editor.vue'), 'utf8')
    const sharedWidth = 'width: var(--annotamd-editor-area-width, 100%);\n  max-width: 100%;'

    expect(sourceCode).toContain(sharedWidth)
    expect(wysiwyg).toContain(sharedWidth)
    expect(sourceCode).toContain('class="source-code annotamd-editor-width-stable"')
    expect(sourceCode).not.toContain('max-width: var(--editorAreaWidth)')
  })
})
