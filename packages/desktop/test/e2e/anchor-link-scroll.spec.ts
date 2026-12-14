import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { launchWithMarkdown, expectNoRendererErrors } from './helpers'

// The portable slug is not stamped on the heading DOM. Exercise the rendered
// wrapper, TOC lookup and actual scroll position together for both click modes.
const LINK_WRAPPER = 'span.mu-link'

// Many filler paragraphs so the document overflows the viewport and the target
// heading starts well below the fold. The link sits at the very top, so a
// successful jump scrolls DOWN (scrollTop 0 -> large positive).
const filler = Array.from({ length: 60 }, (_, i) => `Filler paragraph number ${i + 1}.`).join(
  '\n\n'
)

const DOC = `[go](#my-section)\n\n${filler}\n\n## My Section\n\nThe destination paragraph under My Section.\n`

// Read the live scroll container's scrollTop. getScrollContainer() in editor.vue
// returns muya's root domNode, which is the same element as `.editor-component`
// (muya copies the mount node's attributes onto its replacement div, so it
// carries both `.editor-component` and `.mu-editor`).
const scrollTop = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const el = document.querySelector('.editor-component') as HTMLElement | null
    return el ? el.scrollTop : -1
  })

const modifierClickLink = async(page: Page): Promise<boolean> =>
  page.evaluate((selector) => {
    const el = document.querySelector(selector) as HTMLElement | null
    if (!el) return false
    const evt = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      metaKey: true,
      ctrlKey: true
    })
    el.dispatchEvent(evt)
    return true
  }, LINK_WRAPPER)

test.describe('In-document anchor link click scrolls the editor (item 236)', () => {
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async() => {
    const launched = await launchWithMarkdown(DOC, { suppressErrorDialog: true })
    app = launched.app
    page = launched.page
    // The markdown link renders to its preview `span.mu-link` wrapper once the
    // document is parsed; wait for it before interacting.
    await page.waitForSelector(LINK_WRAPPER, { state: 'attached', timeout: 15000 })
  })

  test.afterAll(async() => {
    if (app) await app.close()
  })

  test('the rendered link resolves its href to the in-doc anchor and the heading is present', async() => {
    // The link carries the bare anchor href via the snabbdom DOM property, and
    // the destination heading (`## My Section`) is a top-level `.mu-container`
    // child — exactly the set resolveTocHeadingElement enumerates by index.
    const wiring = await page.evaluate((selector) => {
      const link = document.querySelector(selector) as HTMLElement | null
      const heading = document.querySelector('.mu-container > h2')
      return {
        // getLinkInfo (packages/muya/src/utils/getLinkInfo.ts) reads the real
        // `href` attribute first; for this markdown link the engine renders it
        // as an attribute on the wrapper.
        hrefAttr: link ? link.getAttribute('href') : null,
        // The `data-raw` payload is what FORMAT_LINK_CLICK's caller forwards;
        // its presence confirms this is the rendered link wrapper.
        raw: link ? link.dataset.raw ?? null : null,
        headingText: heading ? heading.textContent : null
      }
    }, LINK_WRAPPER)

    expect(wiring.hrefAttr).toBe('#my-section')
    expect(wiring.raw).toBe('[go](#my-section)')
    expect(wiring.headingText).toContain('My Section')
  })

  test('Cmd/Ctrl-clicking the link scrolls the editor down to the heading', async() => {
    // Start at the top of the document.
    await page.evaluate(() => {
      const el = document.querySelector('.editor-component') as HTMLElement | null
      if (el) el.scrollTop = 0
    })
    await expect.poll(() => scrollTop(page)).toBe(0)

    const clicked = await modifierClickLink(page)
    expect(clicked).toBe(true)

    await expect(page.locator('.mu-container > h2')).toBeInViewport()
    await expect.poll(() => scrollTop(page)).toBeGreaterThan(100)
    const headingTop = await page.evaluate(() => {
      const heading = document.querySelector('.mu-container > h2')
      return heading ? heading.getBoundingClientRect().top : null
    })
    expect(headingTop).not.toBeNull()
    expect(headingTop as number).toBeLessThan(500)
    expect(headingTop as number).toBeGreaterThan(-200)

    await expectNoRendererErrors(app)
  })

  test('a plain click follows the rendered link (v2.6.0)', async() => {
    await page.locator('.editor-component').evaluate(el => { el.scrollTop = 0 })
    await expect.poll(() => scrollTop(page)).toBe(0)
    await page.locator(LINK_WRAPPER).click()
    await expect(page.locator('.mu-container > h2')).toBeInViewport()
    await expect.poll(() => scrollTop(page)).toBeGreaterThan(100)
    await expectNoRendererErrors(app)
  })
})
