import { beforeEach, afterEach, test, expect, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import { createDocumentState } from '@/store/help'
import { SyntheticHistory } from '@/components/editorWithTabs/syntheticHistory'
import bus from '@/bus'

const { send, on, snapshot } = vi.hoisted(() => {
  const send = vi.fn()
  const on = vi.fn(() => vi.fn())
  Object.assign(window, {
    path: { sep: '/', dirname: () => '/tmp', basename: () => 'new.md' },
    electron: { ipcRenderer: { send, on } }
  })
  return { send, on, snapshot: vi.fn() }
})
vi.mock('@/services/notification', () => ({ default: { notify: vi.fn() } }))
vi.mock('@/store/bufferedState', () => ({
  debouncedSendBufferedState: vi.fn(),
  sendBufferedState: snapshot
}))
const emit = (name: string, ...args: unknown[]) => {
  const calls = on.mock.calls as unknown as Array<[string, (...args: unknown[]) => void]>
  for (const [key, cb] of calls) if (key === 'annotamd::' + name) cb(null, ...args)
}
const setup = () => {
  const store = useEditorStore()
  const tracker = new SyntheticHistory('A')
  store.tabs = [
    createDocumentState(
      { pathname: '/tmp/a.md', filename: 'a.md', markdown: 'A', trimTrailingNewline: 0 },
      'x'
    )
  ]
  store.currentFile = store.tabs[0]
  store.tabIdToIndex = { x: 0 }
  store.LISTEN_FOR_SET_PATHNAME()
  usePreferencesStore().autoSave = true
  const edit = (markdown: string) =>
    store.LISTEN_FOR_CONTENT_CHANGE({
      id: 'x',
      markdown,
      history: tracker.build(markdown) as never
    })
  edit('B')
  return { store, file: store.tabs[0], edit }
}
const receipt = () => {
  const [, , , pathname, markdown, options] = send.mock.calls[0]
  return { pathname, markdown, options }
}
beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

test('late confirmation only saves the requested revision, including Agent preflight', async() => {
  const { store, file, edit } = setup()
  store.FILE_SAVE()
  const first = receipt()
  edit('C')
  const waiting = store.SAVE_CURRENT_FOR_AGENT()
  emit('tab-saved', 'x', first)
  expect(file.isSaved).toBe(false)
  edit('D')
  emit('tab-saved', 'x', { ...first, markdown: 'C', options: send.mock.calls[1][5] })
  expect(await waiting).toBe(false)
  vi.advanceTimersByTime(1500)
  expect(send.mock.calls.map((call) => call[4])).toEqual(['B', 'C', 'D'])
})

test('save as advances the undo baseline and retires the old path', () => {
  const { store, edit, file } = setup()
  store.FILE_SAVE_AS()
  emit('set-pathname', { id: 'x', pathname: '/tmp/b.md', filename: 'b.md', receipt: receipt() })
  edit('A')
  expect(file.isSaved).toBe(false)
  vi.advanceTimersByTime(1500)
  expect(send.mock.calls.at(-1)?.slice(3, 5)).toEqual(['/tmp/b.md', 'A'])
})

test.each(['move', 'sidebar'])(
  'autosave follows %s rename without marking dirty content saved',
  (mode) => {
    const { store, file } = setup()
    const dest = '/tmp/new.md'
    if (mode === 'move') emit('set-pathname', { id: 'x', pathname: dest, filename: 'new.md' })
    else store.RENAME_IF_NEEDED({ src: file.pathname, dest })
    expect(file.isSaved).toBe(false)
    vi.advanceTimersByTime(1500)
    expect(send.mock.calls.at(-1)?.slice(3, 5)).toEqual([dest, 'B'])
  }
)

test('line ending stays dirty even after undoing a text edit', () => {
  const { store, edit, file } = setup()
  store.SET_LINE_ENDING('crlf')
  edit('A')
  expect(file.isSaved).toBe(false)
  vi.advanceTimersByTime(1500)
  expect(send.mock.calls.at(-1)?.[5]).toMatchObject({ lineEnding: 'crlf' })
})

test.each([false, 'reject'])(
  'failed restore snapshot does not authorize close (%s)',
  async(result) => {
    const { store } = setup()
    usePreferencesStore().startUpAction = 'restoreAll'
    if (result === false) snapshot.mockResolvedValueOnce(false)
    else snapshot.mockRejectedValueOnce(Error('unavailable'))
    store.LISTEN_FOR_CLOSE()
    emit('ask-for-close')
    await vi.advanceTimersByTimeAsync(1)
    expect(send).not.toHaveBeenCalledWith('annotamd::close-window')
    expect(send).toHaveBeenCalledWith('annotamd::close-window-confirm', expect.any(Array))
  }
)

test('flushes the active editor before requesting save on tab close', () => {
  const { store, edit } = setup()
  const commit = () => edit('last edit')
  bus.on('flush-active-editor', commit)
  try {
    store.CLOSE_TAB()
  } finally {
    bus.off('flush-active-editor', commit)
  }
  expect(send.mock.calls[0][1][0].markdown).toBe('last edit')
})

test('dirty external change pauses autosave and offers a reload', () => {
  const { store, file, edit } = setup()
  window.fileUtils = {
    isSamePathSync: (a: string, b: string) => a === b
  } as typeof window.fileUtils
  store.LISTEN_FOR_FILE_CHANGE()
  emit('update-file', {
    type: 'change',
    change: { pathname: file.pathname, data: { filename: 'a.md', markdown: 'external' } }
  })
  expect(file.markdown).toBe('B')
  expect(file.notifications[0]?.showConfirm).toBe(true)
  edit('C')
  vi.advanceTimersByTime(1500)
  expect(send).not.toHaveBeenCalled()
})
