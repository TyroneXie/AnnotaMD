// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import type { Muya } from '../../muya';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Muya as MuyaClass } from '../../muya';
import { SelectionCaretType, SelectionDirection } from '../../selection/types';
import { CopyType } from '../types';

// Cross-block copy with a leaf-block endpoint (heading / code-block):
//  - an atx heading's `# ` marker rides along in the selected text and is
//    dropped only when the selection starts past it (paragraph either way);
//  - a code-block endpoint keeps its fence + language and truncates its body
//    to the caret instead of dumping the whole block.

vi.mock('../../utils/prism/index', () => ({
    default: {},
    walkTokens: () => null,
    loadedLanguages: new Set(),
    transformAliasToOrigin: (s: string) => s,
    languageDisplayName: (s: string) => s,
    loadLanguage: () => Promise.resolve([]),
    search: () => [],
}));

const bootedHosts: HTMLElement[] = [];

beforeEach(() => {
    window.MUYA_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length)
        bootedHosts.pop()!.remove();
    delete (window as Partial<Window>).MUYA_VERSION;
});

function bootMuya(markdown: string): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new MuyaClass(host, { markdown } as ConstructorParameters<typeof MuyaClass>[1]);
    muya.init();
    bootedHosts.push(muya.domNode);
    return muya;
}

function stub(muya: Muya, ab: Content, ao: number, fb: Content, fo: number) {
    muya.editor.selection.getSelection = () => ({
        anchor: { offset: ao, block: ab, path: ab.path },
        focus: { offset: fo, block: fb, path: fb.path },
        isCollapsed: false,
        isSelectionInSameBlock: false,
        direction: SelectionDirection.FORWARD,
        type: SelectionCaretType.RANGE,
    });
}

describe('normal cross-block copy for external editors', () => {
    function copy(muya: Muya, type = CopyType.NORMAL) {
        const page = muya.editor.scrollPage!;
        const last = page.lastContentInDescendant()!;
        stub(muya, page.firstContentInDescendant()!, 0, last, last.text.length);
        const data = new DataTransfer();
        muya.editor.clipboard.copyType = type;
        muya.editor.clipboard.copyHandler(new ClipboardEvent('copy', { clipboardData: data }));
        return data;
    }

    it('writes one line per paragraph without changing the Markdown copy command', () => {
        const markdown = '大幅a\n\n大幅\n\n大\n';
        const muya = bootMuya(markdown);
        const data = copy(muya);
        expect(data.getData('text/plain')).toBe('大幅a\n大幅\n大');
        expect(data.getData('text/html')).toBe('');
        expect(copy(muya, CopyType.COPY_AS_MARKDOWN).getData('text/plain')).toBe(markdown);
    });

    it('preserves soft breaks, explicit empty paragraphs and blank lines in code', () => {
        const muya = bootMuya('first\nline\n\nempty\n\n```js\na\n\nb\n```\n\nlast\n');
        muya.editor.scrollPage!.firstContentInDescendant()!.nextContentInContext()!.text = '';
        expect(copy(muya).getData('text/plain')).toBe('first\nline\n\n```js\na\n\nb\n```\nlast');
    });

    it('keeps independent paragraphs when pasting the same clipboard back into Muya', async () => {
        const markdown = 'one\n\ntwo\n\nthree\n';
        const data = copy(bootMuya(markdown));
        const target = bootMuya('');
        const block = target.editor.scrollPage!.firstContentInDescendant()!;
        block.setCursor(0, 0, true);
        await target.editor.clipboard.pasteHandler(new ClipboardEvent('paste', { clipboardData: data }));
        target.flush();
        expect(target.getMarkdown()).toBe(markdown);
        expect(target.editor.scrollPage!.length()).toBe(3);
    });
});

describe('cross-block copy with an atx-heading endpoint', () => {
    it('keeps the whole heading (with marker) when selected from its start', () => {
        const muya = bootMuya('# Heading\n\npara\n');
        const sp = muya.editor.scrollPage!;
        const heading = sp.firstContentInDescendant()!;
        const para = sp.lastContentInDescendant()!;
        // from offset 0 of "# Heading" through "pa"
        stub(muya, heading, 0, para, 2);

        const { text } = muya.editor.clipboard.getClipboardData();
        // marker rides in the text; re-parses to a heading on paste
        expect(text).toBe('# Heading\n\npa\n');
    });

    it('drops the marker when the selection starts after it', () => {
        const muya = bootMuya('# Heading\n\npara\n');
        const sp = muya.editor.scrollPage!;
        const heading = sp.firstContentInDescendant()!;
        const para = sp.lastContentInDescendant()!;
        // from offset 2 ("# |Heading") through "pa"
        stub(muya, heading, 2, para, 2);

        const { text } = muya.editor.clipboard.getClipboardData();
        expect(text).toBe('Heading\n\npa\n');
    });
});

describe('cross-block copy with a setext-heading endpoint', () => {
    it('keeps the whole setext heading when selected from its start', () => {
        const muya = bootMuya('Heading\n===\n\npara\n');
        const sp = muya.editor.scrollPage!;
        const heading = sp.firstContentInDescendant()!;
        const para = sp.lastContentInDescendant()!;
        stub(muya, heading, 0, para, 2);

        const { text } = muya.editor.clipboard.getClipboardData();
        expect(text).toBe('Heading\n===\n\npa\n');
    });

    it('keeps the heading (underline from meta) on a partial selection', () => {
        const muya = bootMuya('Heading\n===\n\npara\n');
        const sp = muya.editor.scrollPage!;
        const heading = sp.firstContentInDescendant()!;
        const para = sp.lastContentInDescendant()!;
        // from offset 2 ("He|ading") through "pa"
        stub(muya, heading, 2, para, 2);

        const { text } = muya.editor.clipboard.getClipboardData();
        expect(text).toBe('ading\n===\n\npa\n');
    });
});

describe('cross-block copy with a code-block endpoint', () => {
    it('truncates the code body to the caret and keeps the fence + language', () => {
        const muya = bootMuya('para\n\n```js\nconst a = 1\n```\n');
        const sp = muya.editor.scrollPage!;
        const para = sp.firstContentInDescendant()!;
        const codeBody = sp.lastContentInDescendant()!;
        // from "pa" of para to after "co" in the code body
        stub(muya, para, 2, codeBody, 2);

        const { text } = muya.editor.clipboard.getClipboardData();
        expect(text).toBe('ra\n\n```js\nco\n```\n');
    });

    it('keeps the whole code block when its body is fully selected', () => {
        const muya = bootMuya('para\n\n```js\nconst a = 1\n```\n');
        const sp = muya.editor.scrollPage!;
        const para = sp.firstContentInDescendant()!;
        const codeBody = sp.lastContentInDescendant()!;
        stub(muya, para, 2, codeBody, codeBody.text.length);

        const { text } = muya.editor.clipboard.getClipboardData();
        expect(text).toBe('ra\n\n```js\nconst a = 1\n```\n');
    });
});
