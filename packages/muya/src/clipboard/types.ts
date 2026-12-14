// Keep Markdown paragraph boundaries on internal paste without exposing the
// extra separator lines to plain-text consumers.
export const INTERNAL_MARKDOWN = 'application/x-annotamd-markdown';

export enum CopyType {
    NORMAL = 'normal',
    COPY_AS_MARKDOWN = 'copyAsMarkdown',
    COPY_AS_HTML = 'copyAsHtml',
    COPY_AS_RICH = 'copyAsRich',
    COPY_CODE_CONTENT = 'copyCodeContent',
}

// Clipboard paste mode. `PASTE_AS_PLAIN_TEXT` (toggled by `pasteAsPlainText()`)
// forces a paste through the plain-text path instead of the HTML converter.
export enum PasteType {
    NORMAL = 'normal',
    PASTE_AS_PLAIN_TEXT = 'pasteAsPlainText',
}
