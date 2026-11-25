// @vitest-environment happy-dom

import type { Muya } from '../../../muya';
import type Format from '../format';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Muya as MuyaClass } from '../../../muya';

// A bare URL typed as the whole line is a GFM autolink; only pasting it used to
// fetch the page title. Typing the same URL left it as a plain URL, so the same
// link looked different depending on how it got into the document.

vi.mock('../../utils/prism/index', () => ({
    default: {},
    walkTokens: () => null,
    loadedLanguages: new Set(),
    transformAliasToOrigin: (s: string) => s,
    loadLanguage: () => null,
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

function bootMuya(markdown: string, options: Record<string, unknown> = {}): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new MuyaClass(host, { markdown, ...options } as ConstructorParameters<typeof MuyaClass>[1]);
    muya.init();
    bootedHosts.push(muya.domNode);
    return muya;
}

function firstContent(muya: Muya) {
    return muya.editor.scrollPage!.firstContentInDescendant() as Format;
}

describe('autoTitleTypedUrl', () => {
    it('turns a typed standalone URL into a title link', async () => {
        const url = 'https://example.com/page';
        const resolveLinkMetadata = vi.fn(async () => ({ title: 'Example Page', icon: '' }));
        const muya = bootMuya(`${url}\n`, { resolveLinkMetadata });

        firstContent(muya).autoTitleTypedUrl();

        await vi.waitFor(() => {
            expect(muya.getMarkdown()).toBe('[Example Page](https://example.com/page)\n');
        });
        expect(resolveLinkMetadata).toHaveBeenCalledWith(url);
    });

    it('leaves an inline URL alone', async () => {
        const resolveLinkMetadata = vi.fn(async () => ({ title: 'Example Page', icon: '' }));
        const muya = bootMuya('see https://example.com/page here\n', { resolveLinkMetadata });

        firstContent(muya).autoTitleTypedUrl();
        await new Promise(resolve => setTimeout(resolve, 30));

        expect(resolveLinkMetadata).not.toHaveBeenCalled();
        expect(muya.getMarkdown()).toBe('see https://example.com/page here\n');
    });

    it('does not re-resolve a link that already carries a title', async () => {
        const resolveLinkMetadata = vi.fn(async () => ({ title: 'Example Page', icon: '' }));
        const muya = bootMuya('[Example Page](https://example.com/page)\n', { resolveLinkMetadata });

        firstContent(muya).autoTitleTypedUrl();
        await new Promise(resolve => setTimeout(resolve, 30));

        expect(resolveLinkMetadata).not.toHaveBeenCalled();
    });
});
