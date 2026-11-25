import type Format from '../block/base/format';
import type { TBlockPath } from '../block/types';
import type { Token } from '../inlineRenderer/types';
import type { Muya } from '../muya';
import type { Nullable } from '../types';
import { tokenizer } from '../inlineRenderer/lexer';
import { getPageTitle } from './paste';

// A bare URL can land in a block as a GFM autolink (typed), the extension
// variant, or the `[url](url)` form the paste pipeline writes before the title
// arrives. All three are eligible for the title view.
const LINK_TOKEN_TYPES: Set<Token['type']> = new Set(['link', 'auto_link', 'auto_link_extension']);
const AUTO_TITLE_TIMEOUT_MS = 8000;

export function escapeLinkLabel(value: string): string {
    return value.replace(/\s+/g, ' ').trim().replace(/([\\[\]])/g, '\\$1');
}

/**
 * The one link token that makes up the whole block, or null when the block
 * holds anything else. Title view only applies to a standalone URL: an inline
 * link keeps its own text.
 */
export function findStandaloneLink(block: Format): Nullable<Token> {
    const text = block.text;
    if (!text.trim())
        return null;

    const tokens = tokenizer(text, {
        hasBeginRules: false,
        options: block.muya.options,
    });
    if (tokens.length !== 1)
        return null;

    const [token] = tokens;
    if (!LINK_TOKEN_TYPES.has(token.type) || token.raw.trim() !== text.trim())
        return null;

    return token;
}

// The address a link token points at. `auto_link_extension` keeps it only in
// the raw source; every other variant exposes `href`.
function linkHrefOf(token: Token): Nullable<string> {
    const { href } = token as { href?: unknown };
    if (typeof href === 'string' && href)
        return href;

    return token.type === 'auto_link_extension' ? token.raw.trim() : null;
}

/**
 * http(s) href when the block is exactly one bare URL, or null.
 *
 * A link whose label differs from its address already carries a title, so it
 * is skipped — otherwise converting a URL once would re-fetch it forever.
 */
export function standaloneBareUrl(block: Format): Nullable<string> {
    const token = findStandaloneLink(block);
    if (!token)
        return null;

    const href = linkHrefOf(token);
    if (!href || !/^https?:\/\//i.test(href))
        return null;

    const { anchor } = token as { anchor?: unknown };
    return typeof anchor === 'string' && anchor !== href ? null : href;
}

export async function resolveLinkMetadata(
    muya: Muya,
    href: string,
): Promise<{ title: string; icon: string }> {
    const hostMetadata = await muya.options.resolveLinkMetadata?.(href);
    if (hostMetadata?.title)
        return { title: hostMetadata.title, icon: hostMetadata.icon ?? '' };

    return { title: await getPageTitle(href), icon: '' };
}

// Locate the block that still holds the bare URL. The caller may split the
// block after capturing its path (Enter does: the empty continuation takes the
// old path), so fall back to the content block whose text is exactly the URL.
function findUrlBlock(muya: Muya, blockPath: TBlockPath, href: string): Nullable<Format> {
    // The block qualifies when its whole content is one link to `href`, which
    // covers both the bare URL and the shortened rich-link label a paste writes
    // before the title arrives.
    const holdsHref = (block: Format): boolean => {
        const link = findStandaloneLink(block);
        return Boolean(link && linkHrefOf(link) === href);
    };

    const byPath = muya.editor.scrollPage?.queryBlock([...blockPath]);
    if (byPath?.isContent() && holdsHref(byPath as Format))
        return byPath as Format;

    let node = muya.editor.scrollPage?.firstContentInDescendant() ?? null;
    while (node) {
        const candidate = node as Format;
        if (holdsHref(candidate))
            return candidate;

        node = candidate.nextContentInContext?.() ?? null;
    }

    return null;
}

/**
 * Replace a standalone bare URL in one block with `[title](href)` and mark the
 * new range as the title view. Used by the paste pipeline and by the typed-URL
 * path when the line is finished.
 */
export async function autoTitleStandaloneLink(
    muya: Muya,
    blockPath: TBlockPath,
    href: string,
): Promise<void> {
    const initial = findUrlBlock(muya, blockPath, href);
    if (!initial)
        return;

    const link = findStandaloneLink(initial);
    if (!link || linkHrefOf(link) !== href)
        return;

    initial.setLinkLoading(link.range, href, true);
    const timeout = new Promise<null>((resolve) => {
        setTimeout(resolve, AUTO_TITLE_TIMEOUT_MS, null);
    });
    let metadata: { title: string; icon: string } | null = null;
    try {
        metadata = await Promise.race([resolveLinkMetadata(muya, href), timeout]);
    }
    catch {
        metadata = null;
    }

    const target = findUrlBlock(muya, blockPath, href);
    const liveLink = target ? findStandaloneLink(target) : null;
    if (!target || !liveLink || linkHrefOf(liveLink) !== href) {
        target?.setLinkLoading({ start: 0, end: 0 }, href, false);
        return;
    }

    if (!metadata?.title) {
        target.setLinkLoading(liveLink.range, href, false);
        return;
    }

    const title = escapeLinkLabel(metadata.title);
    if (!title) {
        target.setLinkLoading(liveLink.range, href, false);
        return;
    }

    const nextRaw = `[${title}](${href})`;
    target.text = `${target.text.slice(0, liveLink.range.start)}${nextRaw}${target.text.slice(liveLink.range.end)}`;
    target.setLinkView(
        { start: liveLink.range.start, end: liveLink.range.start + nextRaw.length },
        href,
        false,
        metadata.icon,
    );
    muya.flush?.();
    muya.eventCenter.emit('content-change', { block: target });
}
