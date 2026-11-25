import { describe, expect, it } from 'vitest';
import { dropEmptiedInlineToken } from '../dropEmptiedInlineToken';

// Deleting a run's visible text leaves its hidden markers in the block: the DOM
// only holds the visible characters. The editor then shows `****`, `` `` `` or a
// bare `(url)` left of an empty link.
const repair = (oldText: string, newText: string) => dropEmptiedInlineToken(oldText, newText, undefined);

describe('dropEmptiedInlineToken', () => {
    it('drops the markers of a bold run whose text was deleted', () => {
        expect(repair('**bold**', '****')).toEqual({ text: '', offset: 0 });
    });

    it('drops emphasis, strikethrough, code and math markers', () => {
        expect(repair('*ital*', '**').text).toBe('');
        expect(repair('~~gone~~', '~~~~').text).toBe('');
        expect(repair('`code`', '``').text).toBe('');
        expect(repair('$x+1$', '$$').text).toBe('');
    });

    it('drops a link whose label was deleted', () => {
        expect(repair('[label](https://e.com/p)', '[](https://e.com/p)')).toEqual({ text: '', offset: 0 });
    });

    it('keeps the surrounding text', () => {
        expect(repair('a **b** c', 'a **** c')).toEqual({ text: 'a  c', offset: 2 });
    });

    it('leaves a partially deleted run alone', () => {
        expect(repair('**bold**', '**od**')).toEqual({ text: '**od**', offset: null });
    });

    it('leaves a replacement (typing over the run) alone', () => {
        expect(repair('**bold**', '**new**')).toEqual({ text: '**new**', offset: null });
    });

    it('leaves unrelated deletions alone', () => {
        expect(repair('plain text', 'plain')).toEqual({ text: 'plain', offset: null });
    });
});
