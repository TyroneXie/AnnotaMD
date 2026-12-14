import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

// `@/store/editor` transitively imports `@/config`, which reads
// `window.path.sep` at module load (normally injected by the preload bridge).
// It also reaches `window.electron.clipboard` / `window.electron.ipcRenderer`
// at runtime. Stub the surfaces before the hoisted imports run.
vi.hoisted(() => {
  const w = globalThis as unknown as {
    window?: {
      path?: { sep: string; dirname: (p: string) => string }
      electron?: {
        clipboard: { writeText: (s: string) => void }
        ipcRenderer: { send: (...a: unknown[]) => void; on: (...a: unknown[]) => void }
      }
    }
  }
  w.window ??= {}
  w.window.path ??= { sep: '/', dirname: (p: string) => p }
  w.window.electron ??= {
    clipboard: { writeText: () => {} },
    ipcRenderer: { send: () => {}, on: () => {} }
  }
})

// The notification service touches the DOM / template HTML; stub it so we can
// observe `notify` without rendering a toast.
vi.mock('@/services/notification', () => ({
  default: { notify: vi.fn(), name: 'notify' }
}))

import { useEditorStore } from '@/store/editor'
import bus from '@/bus'
import { explicitAnchor, findHeading } from '@/util/documentLinks'
import { getBlankFileState } from '@/store/help'
import notice from '@/services/notification'

describe('useEditorStore FORMAT_LINK_CLICK (anchor links)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('delivers a decoded link to the live editor, scoped to its tab id', () => {
    const store = useEditorStore()
    store.currentFile = getBlankFileState([])
    const emit = vi.spyOn(bus, 'emit')
    const send = vi.spyOn(window.electron.ipcRenderer, 'send')
    store.FORMAT_LINK_CLICK({ data: { href: '#%E4%B8%AD%E6%96%87' }, dirname: '' })
    expect(emit).toHaveBeenCalledWith('reveal-document-link', {
      id: store.currentFile.id, location: { fragment: '中文' }
    })
    expect(send).not.toHaveBeenCalled()
  })

  it('supports exact fragments, visible titles and unique non-empty legacy aliases only', () => {
    const toc = [
      { content: '中文', githubSlug: '中文' },
      { content: 'A 中文', githubSlug: 'a-中文' },
      { content: 'A 中文', githubSlug: 'a-中文-1' },
      { content: 'B 中文', githubSlug: 'b-中文' }
    ]
    expect(findHeading(toc, '中文')).toBe(toc[0])
    expect(findHeading(toc, 'A 中文')).toBe(toc[1])
    expect(findHeading(toc, 'a-中文-1')).toBe(toc[2])
    expect(findHeading(toc, 'b-')).toBe(toc[3])
    expect(findHeading(toc, 'a-')).toBeUndefined()
    expect(findHeading(toc, '')).toBeUndefined()
    expect(findHeading(toc, 'missing')).toBeUndefined()
  })

  it('finds only explicit ids and names inside the document without interpreting selectors', () => {
    const container = document.createElement('div')
    container.innerHTML = '<div id="shell"></div><div class="mu-container"><a name="a:b"></a><div id="a.b"></div></div>'
    expect(explicitAnchor(container, 'shell')).toBeUndefined()
    expect(explicitAnchor(container, 'a:b')).toBe(container.querySelector('a'))
    expect(explicitAnchor(container, 'a.b')).toBe(container.querySelector('[id="a.b"]'))
    expect(explicitAnchor(container, 'a, [id]')).toBeUndefined()
  })

  it('drops late, repeated and cancelled responses', () => {
    const store = useEditorStore()
    const activate = vi.fn()
    store.pendingLinkId = 'latest'
    store.acceptLink({ requestId: 'old' }, activate)
    expect(activate).not.toHaveBeenCalled()
    store.acceptLink({ requestId: 'latest' }, activate)
    store.acceptLink({ requestId: 'latest' }, activate)
    expect(activate).toHaveBeenCalledTimes(1)
  })

  it('ignores a bare "#" (empty anchor slug) without emit or IPC', () => {
    const store = useEditorStore()
    store.listToc = [{ githubSlug: 'installation', slug: 'uid-1', lvl: 2 }]

    const emitSpy = vi.spyOn(bus, 'emit')
    const sendSpy = vi.spyOn(window.electron.ipcRenderer, 'send')

    store.FORMAT_LINK_CLICK({ data: { href: '#' }, dirname: '' })

    expect(emitSpy).not.toHaveBeenCalled()
    expect(sendSpy).not.toHaveBeenCalled()
  })

  it('forwards a non-anchor link to the main process over IPC', () => {
    const store = useEditorStore()
    store.listToc = [{ githubSlug: 'installation', slug: 'uid-1', lvl: 2 }]

    const emitSpy = vi.spyOn(bus, 'emit')
    const sendSpy = vi.spyOn(window.electron.ipcRenderer, 'send')

    const payload = { data: { href: 'http://x' }, dirname: '/docs' }
    store.FORMAT_LINK_CLICK(payload)

    expect(emitSpy).not.toHaveBeenCalledWith('scroll-to-header', expect.anything())
    expect(sendSpy).toHaveBeenCalledWith('annotamd::format-link-click', {
      data: { href: 'http://x' },
      dirname: '/docs'
    })
  })
})

describe('useEditorStore copyGithubSlug', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('copies "#<githubSlug>" of the matched block id to the clipboard and notifies', () => {
    const store = useEditorStore()
    store.listToc = [{ slug: 'uid-1', githubSlug: 'getting-started', lvl: 2 }]

    const writeSpy = vi.spyOn(window.electron.clipboard, 'writeText')

    store.copyGithubSlug('uid-1')

    expect(writeSpy).toHaveBeenCalledWith('#getting-started')
    expect(notice.notify).toHaveBeenCalledTimes(1)
  })

  it('does nothing (no clipboard write, no notify) when the id is not in the TOC', () => {
    const store = useEditorStore()
    store.listToc = [{ slug: 'uid-1', githubSlug: 'getting-started', lvl: 2 }]

    const writeSpy = vi.spyOn(window.electron.clipboard, 'writeText')

    store.copyGithubSlug('missing')

    expect(writeSpy).not.toHaveBeenCalled()
    expect(notice.notify).not.toHaveBeenCalled()
  })
})

describe('useEditorStore EXPORT (title derivation from listToc)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  // currentFile is IFileState; EXPORT only reads { filename, pathname }.
  const setCurrentFile = (store: ReturnType<typeof useEditorStore>) => {
    store.currentFile = {
      filename: 'notes.md',
      pathname: '/x/notes.md'
    } as unknown as typeof store.currentFile
  }

  it('picks the shallowest heading and breaks early when a lvl-1 is reached', () => {
    const store = useEditorStore()
    setCurrentFile(store)
    store.listToc = [
      { lvl: 2, content: 'Sub' },
      { lvl: 1, content: 'Top' }
    ]

    const sendSpy = vi.spyOn(window.electron.ipcRenderer, 'send')

    store.EXPORT({ type: 'pdf', pageOptions: {} })

    expect(sendSpy).toHaveBeenCalledTimes(1)
    const [channel, payload] = sendSpy.mock.calls[0]
    expect(channel).toBe('annotamd::response-export')
    expect(payload).toMatchObject({
      type: 'pdf',
      title: 'Top',
      content: '',
      filename: 'notes.md',
      pathname: '/x/notes.md',
      pageOptions: {}
    })
  })

  it('keeps the first lvl-1 heading and ignores later shallower entries (loop break)', () => {
    const store = useEditorStore()
    setCurrentFile(store)
    // headerRef starts lvl-1 -> loop breaks on first iteration, later lvl-0 ignored.
    store.listToc = [
      { lvl: 1, content: 'First' },
      { lvl: 0, content: 'Shallower-but-skipped' }
    ]

    const sendSpy = vi.spyOn(window.electron.ipcRenderer, 'send')

    store.EXPORT({ type: 'pdf', pageOptions: {} })

    expect(sendSpy.mock.calls[0][1]).toMatchObject({ title: 'First' })
  })

  it('sends an empty title when listToc is empty', () => {
    const store = useEditorStore()
    setCurrentFile(store)
    store.listToc = []

    const sendSpy = vi.spyOn(window.electron.ipcRenderer, 'send')

    store.EXPORT({ type: 'pdf', pageOptions: {} })

    expect(sendSpy).toHaveBeenCalledTimes(1)
    expect(sendSpy.mock.calls[0][1]).toMatchObject({ title: '' })
  })

  it('sends no IPC when currentFile is null (guard)', () => {
    const store = useEditorStore()
    store.currentFile = null
    store.listToc = [{ lvl: 1, content: 'Top' }]

    const sendSpy = vi.spyOn(window.electron.ipcRenderer, 'send')

    store.EXPORT({ type: 'pdf', pageOptions: {} })

    expect(sendSpy).not.toHaveBeenCalled()
  })
})
