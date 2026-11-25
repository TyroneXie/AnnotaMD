import type { ITokenizerFacOptions, Token } from '../inlineRenderer/types';
import type { Nullable } from '../types';
import diff from 'fast-diff';
import { tokenizer } from '../inlineRenderer/lexer';

// Inline markers are rendered as zero-width `.mu-hide` spans, so a selection that
// covers exactly a run's visible text never includes its `**`, backticks or
// `](href)`. The browser deletes only the visible characters and the block keeps
// an empty pair — `****`, a bare `(url)` left of an `[](url)` link — which then
// renders as literal markers. Removing the visible run must remove the whole
// token.

export interface IVisibleRange {
    outerStart: number;
    outerEnd: number;
    innerStart: number;
    innerEnd: number;
}

// The source span of a token's visible text, or null when the token is not a
// marker-wrapped inline run. Shared with the clipboard so copying and deleting
// agree on what a run's visible text is.
export function visibleRangeOf(token: Token): Nullable<IVisibleRange> {
    const { start, end } = token.range;

    switch (token.type) {
        case 'strong':
        case 'em':
        case 'del':
        case 'inline_code':
        case 'inline_math':
        case 'emoji':
        case 'super_sub_script': {
            const marker = token.marker.length;
            if (end - start <= marker * 2)
                return null;

            return { outerStart: start, outerEnd: end, innerStart: start + marker, innerEnd: end - marker };
        }

        case 'link':
        case 'reference_link': {
            const innerStart = start + 1 + token.backlash.first.length;
            const innerEnd = innerStart + token.anchor.length;

            return { outerStart: start, outerEnd: end, innerStart, innerEnd };
        }

        default:
            return null;
    }
}

function collectVisibleRanges(tokens: Token[], out: IVisibleRange[]): void {
    for (const token of tokens) {
        const range = visibleRangeOf(token);
        if (range)
            out.push(range);

        if ('children' in token && Array.isArray(token.children))
            collectVisibleRanges(token.children, out);
    }
}

export interface IEmptiedTokenRepair {
    text: string;
    /** Caret offset once the emptied token is gone, or null when nothing changed. */
    offset: Nullable<number>;
}

/**
 * Drop the marker pair of an inline token whose whole visible text was just
 * deleted, so deleting a bold word, an inline code span or a link label cannot
 * leave `****` / `` `` `` / `[](url)` behind.
 *
 * Only a pure deletion whose range equals one token's visible span qualifies:
 * partially deleting a run, typing over it, or typing the markers themselves all
 * keep the current meaning.
 */
export function dropEmptiedInlineToken(
    oldText: string,
    newText: string,
    options: ITokenizerFacOptions | undefined,
): IEmptiedTokenRepair {
    if (!oldText || oldText.length <= newText.length)
        return { text: newText, offset: null };

    // A selection delete diffs as `equal / delete / equal`; anything else is a
    // replacement or a multi-part edit, which keeps its markers.
    const parts = diff(oldText, newText);
    const removed = parts.filter(part => part[0] !== diff.EQUAL);
    if (removed.length !== 1 || removed[0][0] !== diff.DELETE)
        return { text: newText, offset: null };

    const deleteIndex = parts.findIndex(part => part[0] === diff.DELETE);
    const from = parts.slice(0, deleteIndex).reduce((sum, part) => sum + part[1].length, 0);
    const to = from + parts[deleteIndex][1].length;

    const ranges: IVisibleRange[] = [];
    collectVisibleRanges(tokenizer(oldText, { hasBeginRules: false, options }), ranges);

    // Deepest first: deleting the content of a nested run should drop that run,
    // not the enclosing one.
    const match = ranges
        .filter(range => range.innerStart >= from && range.innerEnd <= to)
        .sort((a, b) => (b.outerEnd - b.outerStart) - (a.outerEnd - a.outerStart))
        .pop();
    if (!match)
        return { text: newText, offset: null };

    return {
        text: oldText.slice(0, match.outerStart) + oldText.slice(match.outerEnd),
        offset: match.outerStart,
    };
}
