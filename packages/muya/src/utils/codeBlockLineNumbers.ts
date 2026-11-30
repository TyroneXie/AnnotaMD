// Visible line count for a code block, matching pre-migration implementation `a028a7c2`:
//   - each `\n` adds a row
//   - a trailing `\n` still counts as the next visible (empty) row in
//     contenteditable, which falls out naturally from "count + 1"
//
// Implemented with a charCode loop (no regex match array allocation —
// this is called on every code-block update, including large pasted blobs).
const LF = 10;

export function computeLineCount(text: string): number {
    let count = 1;
    for (let i = 0; i < text.length; i++) {
        if (text.charCodeAt(i) === LF)
            count++;
    }
    return count;
}

export const LINE_NUMBERS_ROWS_CLASS = 'mu-line-numbers-rows';

// The wrapper starts empty; CodeBlockContent.update() syncs spans on demand
// via `syncLineNumbersSpans` (delta updates, no full innerHTML rewrite).
export function lineNumbersWrapperHTML(): string {
    return `<span class="${LINE_NUMBERS_ROWS_CLASS}" contenteditable="false" aria-hidden="true"></span>`;
}

// Add or remove `<span>` children so wrapper.childElementCount === count.
// O(delta), not O(count) — typing within a line is free once the count
// matches.
export function syncLineNumbersSpans(wrapper: HTMLElement, count: number): void {
    let current = wrapper.childElementCount;
    while (current < count) {
        wrapper.appendChild(wrapper.ownerDocument.createElement('span'));
        current++;
    }
    while (current > count) {
        wrapper.lastElementChild!.remove();
        current--;
    }
}

// Measure every logical line before writing to the gutter. A style write
// between two Range reads can force Chromium to lay out the document again.
export function measureLineNumberSpans(
    wrapper: HTMLElement,
    codeEl: HTMLElement,
): (() => void) | undefined {
    const spans = Array.from(wrapper.children) as HTMLElement[];
    if (spans.length === 0)
        return;

    const text = codeEl.textContent ?? '';

    // Global character offsets where each logical line begins.
    const lineStarts: number[] = [0];
    for (let i = 0; i < text.length; i++) {
        if (text.charCodeAt(i) === LF)
            lineStarts.push(i + 1);
    }

    // Walk all text nodes once, positioning each span when we cross a line start.
    const walker = codeEl.ownerDocument.createTreeWalker(codeEl, NodeFilter.SHOW_TEXT);
    const range = codeEl.ownerDocument.createRange();

    let nodeStart = 0;
    let lineIdx = 0;
    const lineH = Number.parseFloat(getComputedStyle(wrapper).lineHeight) || 24;
    const codeHeight = Math.max(codeEl.scrollHeight, codeEl.getBoundingClientRect().height);
    const tops: number[] = [];
    let lastTop = 0;
    // Origin = the measured top of the first logical line. A collapsed range's
    // rect top sits at the text/caret box (below the line-box leading), so
    // subtracting the wrapper top would offset every number down by that
    // constant leading. Anchoring to the first line cancels it and keeps line 1
    // flush with the gutter top, while preserving correct per-line deltas for
    // wrap mode.
    let baseTop: number | null = null;
    let node = walker.nextNode() as Text | null;

    while (node !== null && lineIdx < lineStarts.length) {
        const nodeLen = (node.textContent ?? '').length;
        const nodeEnd = nodeStart + nodeLen;

        // A line start may be INSIDE this node (< nodeEnd); if it equals nodeEnd
        // it belongs to the next node and will be picked up on the next iteration.
        while (lineIdx < lineStarts.length && lineStarts[lineIdx] < nodeEnd) {
            const offsetInNode = lineStarts[lineIdx] - nodeStart;
            range.setStart(node, offsetInNode);
            range.collapse(true);
            const measured = range.getBoundingClientRect().top;
            if (baseTop === null)
                baseTop = measured;
            let top = measured - baseTop;
            // Off-screen layout can occasionally return a viewport-relative
            // caret rect for one line. A logical line can never start above
            // the previous one or below the code element, so fall back to one
            // normal row instead of letting either jump escape its code block.
            if (
                !Number.isFinite(top)
                || top < lastTop
                || (codeHeight > 0 && top >= codeHeight)
            ) {
                top = lineIdx > 0 ? lastTop + lineH : 0;
            }
            tops.push(top);
            lastTop = top;
            lineIdx++;
        }

        nodeStart = nodeEnd;
        node = walker.nextNode() as Text | null;
    }

    // Lines with no text node to measure from: the trailing empty line after a
    // final "\n", or the single line of a wholly empty code block. The first
    // line is always flush with the top; later ones stack one line-height below
    // their predecessor.
    while (tops.length < spans.length)
        tops.push(tops.length === 0 ? 0 : tops[tops.length - 1] + lineH);

    return () => {
        for (const [index, span] of spans.entries())
            span.style.top = `${tops[index]}px`;
        wrapper.classList.add('is-positioned');
    };
}

interface CodeGutter {
    code: HTMLElement;
    wrapper: HTMLElement;
    dirty: boolean;
}

export class CodeBlockLineNumberLayout {
    private readonly gutters = new Map<Element, CodeGutter>();
    private readonly nearby = new Set<CodeGutter>();
    private readonly pending = new Set<CodeGutter>();
    private frame: number | null = null;

    private readonly resize = typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(entries => {
            for (const { target } of entries) {
                const gutter = this.gutters.get(target);
                if (gutter)
                    this.invalidate(gutter);
            }
        });

    private readonly intersection = typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(entries => {
            for (const { target, isIntersecting } of entries) {
                const gutter = this.gutters.get(target);
                if (!gutter)
                    continue;
                if (isIntersecting) {
                    this.nearby.add(gutter);
                    this.schedule(gutter);
                }
                else {
                    this.nearby.delete(gutter);
                    this.pending.delete(gutter);
                }
            }
        }, { rootMargin: '240px 0px', scrollMargin: '240px 0px' });

    private readonly removals = new MutationObserver(records => {
        for (const { removedNodes } of records) {
            for (const node of removedNodes) {
                if (!(node instanceof Element))
                    continue;
                this.removeDetached(node);
                node.querySelectorAll('.mu-codeblock-content').forEach(code => this.removeDetached(code));
            }
        }
    });

    constructor(private readonly root: HTMLElement) {}

    update(code: HTMLElement, wrapper: HTMLElement): void {
        let gutter = this.gutters.get(code);
        if (!gutter) {
            if (this.gutters.size === 0)
                this.removals.observe(this.root, { childList: true, subtree: true });
            gutter = { code, wrapper, dirty: true };
            this.gutters.set(code, gutter);
            this.resize?.observe(code);
            if (this.intersection)
                this.intersection.observe(code);
            else
                this.nearby.add(gutter);
        }
        this.invalidate(gutter);
    }

    // The tab switch restores scroll before showing the editor. Position the
    // first viewport now, since IntersectionObserver reports it after layout.
    flushViewport(): void {
        if (this.gutters.size === 0)
            return;
        const viewport = this.root.getBoundingClientRect();
        const visible = [];
        for (const gutter of this.gutters.values()) {
            if (!gutter.dirty || !gutter.code.isConnected)
                continue;
            const rect = gutter.code.getBoundingClientRect();
            if (rect.height > 0 && rect.bottom > viewport.top && rect.top < viewport.bottom)
                visible.push(gutter);
        }
        this.flush(visible);
    }

    reset(): void {
        this.resize?.disconnect();
        this.intersection?.disconnect();
        this.removals.disconnect();
        this.gutters.clear();
        this.nearby.clear();
        this.pending.clear();
        if (this.frame !== null)
            cancelAnimationFrame(this.frame);
        this.frame = null;
    }

    private removeDetached(code: Element): void {
        const gutter = this.gutters.get(code);
        if (!gutter || this.root.contains(code))
            return;
        this.resize?.unobserve(code);
        this.intersection?.unobserve(code);
        this.gutters.delete(code);
        this.nearby.delete(gutter);
        this.pending.delete(gutter);
        if (this.gutters.size === 0)
            this.removals.disconnect();
    }

    private invalidate(gutter: CodeGutter): void {
        gutter.dirty = true;
        if (this.nearby.has(gutter))
            this.schedule(gutter);
    }

    private schedule(gutter: CodeGutter): void {
        if (!gutter.dirty)
            return;
        this.pending.add(gutter);
        this.frame ??= requestAnimationFrame(() => {
            this.frame = null;
            this.flush(this.pending);
            this.pending.clear();
        });
    }

    private flush(gutters: Iterable<CodeGutter>): void {
        const writes: (() => void)[] = [];
        for (const gutter of gutters) {
            if (!gutter.dirty || !gutter.code.isConnected || !gutter.wrapper.isConnected)
                continue;
            const write = measureLineNumberSpans(gutter.wrapper, gutter.code);
            if (write)
                writes.push(write);
            gutter.dirty = false;
        }
        writes.forEach(write => write());
    }
}
