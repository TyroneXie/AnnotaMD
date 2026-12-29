# Changelog

## 2.28.0 - 2026-12-29

### Added

- Open File → Document history to compare the current text with a local snapshot or a Git commit. Restore a single change or the whole document, with a backup before each restore.
- Capture text before saves, external reloads and Agent runs. Reopen a changed document to recover the last known copy, or watch selected folders to track closed Markdown files while AnnotaMD is running.
- Manage local history, retention limits and watched folders in Settings → General. Recording is on by default, with a 30-day and 256 MiB limit. Folder monitoring is opt-in.

### Fixed

- Replacing or undoing large amounts of text in source mode preserves the original line order.

## 2.27.0 - 2026-12-29

### Added

- Compare unsaved edits with an externally changed file before choosing which version to keep. Autosave pauses while the conflict is unresolved.
- Retry failed comment saves without retyping the draft. Independent comments and replies are merged when another writer updates the same document.

### Changed

- Reading many comment threads at once through MCP is faster on heavily annotated documents.

### Fixed

- Saving no longer marks edits made during a write as saved. Cancelling a save or encountering a write failure keeps the window open. Renaming or moving a file preserves pending edits, and changing encoding or line endings no longer clears the unsaved indicator.
- External changes made immediately after a save are detected. Comments can reconnect when a temporarily unavailable file returns with its original identity.
- An overlapping manual edit no longer blocks further Agent work after a rollback conflict. Keep the current text to finish review and continue the conversation. Saving a new document outside the original project also preserves its chat.
- Saving Markdown preserves diagram attributes and prevents embedded delimiters from closing fenced blocks early.

## 2.26.1 - 2026-12-17

### Fixed

- Documents no longer scroll into a full viewport of blank space below the last block. Clicking the blank area below the end of the document still inserts a paragraph.

## 2.26.0 - 2026-12-15

### Added

- The Ask AI card folds earlier replies behind an "Earlier replies (N)" toggle, keeping the latest reply in view while preserving every turn as context for follow-up questions.

### Fixed

- Bold and italic text wrapped around links, images and inline code renders correctly in Markdown code blocks, paragraphs, lists and quotes. Emphasis markers no longer leak before following text or another link on the same line, and Markdown code blocks now render `__bold__` and `_italic_` formatting without changing ordinary syntax-highlighted code blocks.
- Hovering the Ask AI card no longer reveals the underlying block action button in the editor.

## 2.25.0 - 2026-12-14

### Added

- Return to a previous reading position or go forward with Command+Option+Left/Right on macOS or Alt+Left/Right on other platforms.
- Shift-click a heading's link icon to copy a path relative to the previous document. The link editor suggests headings and shows previews for documents already viewed in this window.
- Follow `#L123`, `#L123-L130` and `file.md:123` links in source mode.

### Fixed

- Follow links from tables and paragraphs to headings in other Markdown files, including paths containing spaces or encoded number signs. Open tabs keep their unsaved changes.
- Chinese, inline-code and repeated headings now have distinct, portable anchors. Missing files and missing headings have separate messages.

## 2.24.1 - 2026-12-14

### Fixed

- Deleting a selection that spans complete headings and paragraphs no longer leaves an empty block above the next section. One undo restores the selection's contents.
- Copying multiple paragraphs into other apps no longer adds blank lines between them. Pasting back into AnnotaMD preserves separate paragraphs.

## 2.24.0 - 2026-12-01

### Added

- The Agent sidebar restores the last selected conversation for each document. Documents without a conversation open with an empty chat.

### Changed

- The document uses the available editor width. One setting controls both side margins in the visual and source editors, with a 68 px minimum that leaves room for block controls.
- The block action button is now 40 × 20 px, with six evenly spaced drag-handle dots. In the Capsule layout, the first tab aligns with the left edge of the editor card.

### Fixed

- Hovering the sidebar no longer triggers the document block button. The button and menu stay inside the editor, clear of the sidebar and list markers, and Escape dismisses the menu.
- Left and right margins stay balanced when zooming or switching between the visual and source editors.

## 2.23.0 - 2026-11-30

### Added

- Ask AI supports follow-up questions in the same card and keeps earlier replies visible.
- The Pi Agent sidebar automatically summarizes older context in long conversations and can continue a turn after a context limit is reached. The sidebar shows when context is being compacted.

### Changed

- Switching to documents with many code blocks is faster. Line numbers stay aligned with wrapped code, and each tab restores its scroll position.
- Removed the document-wide comment entry at the end of the document. Existing document-wide comments can still be viewed and replied to.
- The Ask AI card follows its text selection while scrolling and stays at the viewport edge when the selection moves offscreen. Requests that exceed the model context limit keep the draft and show an error.

### Fixed

- Deleting all the text inside an inline format removes its empty Markdown markers. Copying a link preserves its address, and links labelled with their URL copy as plain URLs.
- Standalone URLs typed inside highlight blocks can resolve their page titles. Deleting a block while a title is loading keeps the editor responsive.

## 2.22.1 - 2026-11-24

### Fixed

- Copying bold, italic, strikethrough, inline code or inline math text keeps the Markdown markers balanced, so a pasted run no longer starts with a stray `**` and loses its closing marker.
- Links that cite a source location (`path/to/file.py:11395`) open the referenced file instead of doing nothing.
- A link whose target is missing or cannot be opened now reports it instead of failing silently.

## 2.22.0 - 2026-11-23

### Added

- Added a workspace layout option under Settings → Appearance → Style: Capsule keeps the floating cards, Classic restores the edge-to-edge layout, and the choice is independent of the color theme.
- The selection popover can now be dragged by its quote header, and Agent replies inside it render as Markdown.

### Changed

- Refreshed the desktop chrome: a slimmer title bar with the file path centered across the whole top band, flat file tabs, and the comment toggle moved into the tab row on every platform.
- Restyled Settings pages with grouped rows, hairline dividers, and no duplicated section titles.
- The Agent, search, outline and comment panels now share one sidebar width with a 320px floor, so switching panels no longer resizes the sidebar; narrow Agent panels stack their cards and collapse the permission label.
- Long Agent reasoning scrolls inside a fixed-height box instead of stretching the conversation.

### Fixed

- A failed tool call no longer marks the whole Agent turn as failed: only a run that ends without a result reads as failed, and failed groups stay collapsed.
- The sidebar and comment pane resize handles now sit centered in the gap between cards and can be dragged directly without opening the paragraph hover menu.
- Removed the near-white separator line on Settings pages and fixed vertical alignment of the title bar path.
- Provider keys can still be saved when the system keychain is unavailable (development builds, or packaged builds started with the ANNOTAMD_LOCAL_SECRETS environment variable).

## 2.21.0 - 2026-11-22

### Added

- Added the bundled Pi Agent with provider and model settings, document and comment context, tool approvals, and reviewable document changes.
- Added Ask AI beside selected text for independent questions and editing requests, plus explicit quoting into the Agent draft.
- Added image rows with two or more images, coordinated resizing, drag reordering, and enlarged image previews.
- Added a shortcut at the bottom of the comment pane to jump to the first comment and new-chat suggestions for addressing all document comments.

### Changed

- Redesigned Agent conversations, provider settings, and comment threads for clearer, more compact layouts.
- Model discovery now lets users choose which models to add; the Agent model menu opens immediately and loads model capabilities in the background.
- Simplified block and section copy actions and removed the settings search box.

### Fixed

- Fixed provider logos, code-language icons, model selection, and model-specific reasoning controls.
- Kept image resizing active through a continuous drag and prevented image rows from changing size on selection.
- Kept table headers visible when folding and unfolding nearby sections.
- Restricted document resource access and desktop actions to authorized application windows and file locations.

## 2.20.0 - 2026-11-12

### Added

- Download macOS updates inside the app with visible progress, then click Restart to install and reopen AnnotaMD.
- Preserve unsaved documents across an update and restore the previous application if the new version fails to start.

### Changed

- macOS updates now wait for an explicit download click and a separate restart click; the automatic-download preference is no longer shown on macOS.

### Fixed

- Allow macOS builds with ad-hoc signatures to update in place from a writable application folder instead of always opening GitHub downloads.

## 2.19.0 - 2026-11-12

### Added

- Double-click blank space between blocks, around images and tables, or at document boundaries to create an editable line with a visible cursor.
- Double-click the blank area below an image in a table cell to continue typing or insert another image.

### Changed

- Enter and Shift+Enter insert a line break within a table cell; Cmd/Ctrl+Enter inserts a table row.

### Fixed

- Keep the cursor visible on empty lines created inside table cells.
- Remove table-cell line breaks cleanly with Backspace or Delete, without exposing partial HTML tags.
- Save pasted clipboard images using the selected image storage strategy instead of embedding large base64 strings in Markdown.

## 2.18.0 - 2026-11-06

### Added

- Added a saved side-margin setting, defaulting to 56px per side, while the document expands with the available window width.

### Changed

- Removed the paragraph duplication action from block menus, the Edit menu, commands, and shortcuts; Copy Markdown and Copy Plain Text remain available.
- Kept block menu buttons compact and aligned their top edges with paragraphs, headings, lists, and visible table borders.

### Fixed

- Fixed narrow or displaced text columns after adding or deleting resized table columns; tables now recalculate their layout from the remaining content.

## 2.17.1 - 2026-11-01

### Fixed

- Fixed heading-section deletion requiring repeated clicks; one click now deletes the section, and Undo restores it in one step.
- Corrected the Windows title-bar control order to minimize, maximize/restore, and close.
- Removed the gap beside the Windows close button so its clickable area and hover background reach the window's right edge.

## 2.17.0 - 2026-09-07

### Added

- Added an Agent entry to the left activity bar and selection toolbar, so selected document text can be sent directly into the Agent workspace without passing through Comments.
- Added an Agent text-size preference with a smaller default for denser long-form conversations.
- Added project-aware native CLI sessions rooted in a dedicated AnnotaMD Agent workspace while preserving access to the active document's actual directory.

### Changed

- Moved the Agent workspace from the right inspector to the left sidebar alongside Files, Search, and Outline, while keeping Comments focused on document review.
- Rebuilt Agent execution output as a chronological timeline: narration, reasoning, and consecutive tool calls retain their real order; completed runs collapse into one compact process row and keep the final answer separate.
- Grouped AnnotaMD-created native CLI conversations under the AnnotaMD project and derived new conversation titles from the user's actual request instead of the injected context preamble.
- Removed the redundant Agent consultation actions and readiness indicator from Comments, and restored concise hover labels across the inline formatting toolbar.

### Fixed

- Fixed Agent turns losing their active-document identity, rejecting unchanged non-canonical Markdown as `candidate-not-canonical`, or comparing a normalized editor snapshot directly with the original disk serialization.
- Fixed running-state alignment, missing reasoning and tool activity, duplicated process nesting, and completed turns that incorrectly treated opening narration as the final answer.
- Fixed the text-style control failing to open near editor boundaries and aligned the comment, Agent, and formatting toolbar controls.

## 2.16.0 - 2026-08-30

### Added

- Added a persistent Agent workspace beside the editor with streaming messages, tool activity, attachments, suggested document tasks, searchable and renameable conversation history, and model and reasoning-effort selection.
- Added local CLI Agent profiles for Codex, Claude Code, OpenCode, Cursor, CodeBuddy, Qoder, Grok, and Pi, with executable detection, connection testing, and provider-specific model discovery.
- Added native CLI approval forwarding with Request Approval and Full Access modes, plus document change review with per-turn Diff, keep, and rollback actions.
- Added current-document, selected-text, unsaved-buffer, and comment context for Agent conversations, along with setup guides and copyable Skills and MCP configuration.
- Added image copying from the image toolbar, block menu, and native context menu, together with direct image downloading from the context menu.

### Changed

- Reworked Agent settings into a denser bordered layout with compact CLI configuration rows, clearer status results, and manual external-Agent setup instructions.
- Unified Comments and Agent in the same adjustable right pane, moved their switches into the top bar, and kept the selected Agent, model, reasoning effort, and permission mode consistent when consulting from comments.
- Redesigned Agent messages as compact opposing bubbles: user messages use a restrained green surface on the right, while Agent replies use a neutral surface on the left.
- Improved image resize lifecycle, editor floating-menu boundaries, and continuous comment underlines across mixed inline content.

### Fixed

- Fixed Agent model and permission menus closing before all options were selected, inconsistent Comments and Agent pane widths, and history rows failing to identify the active conversation in green.
- Fixed image resize tasks continuing after the selected image had been removed, image and diagram copy actions failing for local or remote sources, and stale image controls causing renderer errors.
- Fixed floating format controls overflowing the editor edges and comment highlights breaking around inline formatting.

## 2.15.0 - 2026-08-02

### Added

- Added an image toolbar for alignment and related image actions, with keyboard access and clear active-state feedback.
- Added explicit Standard and Full Access permission modes for Claude Code CLI profiles.
- Added the ability to consult the selected Agent from the latest unsent Local message without duplicating that message in its comment thread.

### Changed

- Automatically scrolls an active comment thread to every newly added Local or Agent message, keeps reply editors visible as they grow, and places message actions in a compact overflow menu.
- Uses “Reply” and “Consult” as the two comment actions, keeps Agent readiness stable during background checks, and shows lightweight activity feedback without flashing the entire status control.
- Opens newly inserted Mermaid, Vega, and sequence diagrams in code-and-chart view, while existing diagrams continue to open in chart view; empty diagram workspaces are larger and their menus can extend beyond the chart surface.
- Makes the project file tree denser with VS Code-like row spacing, and keeps the outline selection synchronized with headings activated in the document.
- Draws comment underlines and strikethroughs as one continuous geometric line per visual row, keeping mixed fonts and inline code aligned.

### Fixed

- Fixed Mermaid and other quick-insert blocks crashing when their original paragraph was replaced or detached during insertion.
- Fixed image tools appearing at the window corner, overlapping the text format toolbar, or keeping stale alignment state.
- Fixed comment drafts moving to a later text selection after writing had begun and long threads leaving their newest message below the visible area.
- Fixed diagram view menus being clipped by short chart surfaces and empty diagrams leaving too little room to edit.

## 2.14.0 - 2026-07-24

### Added

- Added direct Agent sending from new comments and thread replies, with configurable local CLI profiles and live progress and results inside the comment thread.

### Changed

- Separated direct comment sending readiness from live MCP application access, with two clear channel indicators in the comment header.
- Automatically enlarged only clipped, undersized comment cards for easier reading, while long threads keep their internal scrolling and a visible collapse action.
- Unified blockquote appearance across editor themes.

### Fixed

- Fixed Agent readiness states treating saved MCP configuration or recent connection history as a currently connected Agent application.
- Fixed Agent status popovers staying open after outside clicks, being clipped by narrow comment panes, and showing misaligned header controls.
- Fixed manual update checks providing no feedback and prevented unsupported ad-hoc macOS builds from attempting automatic installation.

## 2.13.0 - 2026-07-22

### Added

- Added cross-block comments for selections spanning paragraphs and list items, with one thread and one continuous anchor for the complete selection.
- Added safe cross-block formatting and block conversion for multi-paragraph selections, while protecting code blocks from incompatible formatting.
- Added live MCP Agent connection status, recent-connection history, and guided comment-workflow setup for Codex, Claude Code, and other compatible Agents.
- Added previous/next comment navigation, collapsible conversation threads, and independent editing or deletion for each Local message.

### Changed

- Kept comment resolution under user control: Agents can list comments, read complete threads, and reply, while Local-ending threads clearly identify work that still needs Agent attention.
- Anchored the selected comment card to its text while nearby cards yield in both directions, and compacted inactive threads to their latest message.
- Let overlong selected threads scroll inside the card with native momentum without moving the document, while the editor and comment pane share one synchronized scrollbar.
- Preserved comments through partial edits to annotated text and expanded the anchor when text is appended at its boundary.

### Fixed

- Fixed long comment threads jumping the document when replying, expanding, collapsing, switching threads, or beginning the first scroll.
- Fixed new comments created over an existing highlighted range appearing below the visible viewport.
- Fixed comment cards lingering after their text anchor left the viewport and repaired underline gaps around inline code.
- Fixed the inline format toolbar closing after applying bold or another format to an ordinary single-block selection.
- Fixed code-block language suggestions appearing at the window corner after a code-block title was cleared.

## 2.12.0 - 2026-07-20

### Added

- Added in-app update checks with a compact sidebar download indicator that appears only when a newer version is available.
- Added update controls in Settings for automatic downloads, manual checks, download progress, and user-controlled restart installation.

### Changed

- Kept update controls visually aligned with the surrounding Settings layout and removed the redundant footnote note.
- Automatically unregister and detach mounted AnnotaMD installer images after launching an installed macOS copy, reducing duplicate AnnotaMD entries in “Open With”.

### Fixed

- Prevented the update indicator from occupying sidebar space when the current version is already up to date.
- Stabilized Settings typography while asynchronous preferences load and aligned annotated switches with their primary label line.

## 2.11.0 - 2026-07-20

### Added

- Added Feishu-style heading numbering for H1–H6, including hierarchical auto-numbering, clickable numbers, and continue, restart, or custom-number controls.
- Added richer block conversion between text, headings, code blocks, quotes, lists, task lists, and highlight blocks, with inline formatting available from text selections inside code blocks.
- Added smart Title View for standalone pasted web addresses, with automatic title and site-icon retrieval, a visible loading state, and reliable Link View fallback.

### Changed

- Made block menus more compact and consistent, added complete keyboard navigation, and kept all six heading levels directly available.
- Treated thematic breaks as selectable blocks, reduced task-checkbox size, hid inactive block-link affordances, and rendered table-cell `<br>` markers as line breaks.
- Kept links created from selected text as ordinary inline links, while reserving Link/Title View switching for standalone pasted addresses.

### Fixed

- Fixed code-block line numbers leaking over following content when opening long documents.
- Fixed heading-number sequences skipping values or inheriting from the wrong heading level.
- Fixed link hover tools disappearing during pointer movement, links breaking when Enter is pressed at the visible end, and fetched titles being lost when switching views.
- Fixed root URLs ending in `/`, browser-formatted pasted links, broken favicon placeholders, and title links reopening without their title-view state.
- Prevented incompatible multi-block selections from being partially converted and preserved code-block language when converting to a highlight block.

## 2.10.1 - 2026-07-19

### Changed

- Added a mandatory five-platform preflight build on the exact release commit before creating an immutable version tag.

### Fixed

- Fixed Linux release builds for Electron 43 by rebuilding native modules with Clang instead of GCC.

## 2.10.0 - 2026-07-19

### Changed

- Upgraded the desktop runtime from Electron 42.1.0 to Electron 43.1.1, bringing the latest Chromium, Node.js, V8, preload bytecode caching, and renderer startup improvements.
- Split editor and Settings routes, loaded Element Plus components on demand, and reduced the initial renderer JavaScript bundle by about 78% and initial CSS by about 52%.
- Reused editor state snapshots and deferred non-critical document statistics, outline refreshes, history serialization, comment layout, and persistence work outside the per-keystroke hot path.
- Made large workspaces load metadata without reading every Markdown file, batch file-tree updates, use native macOS file events by default, and retain polling as an explicit network/cloud-volume fallback.
- Enabled Agent access to local AnnotaMD comments by default for new installations while preserving the Settings switch and existing user preferences.

### Fixed

- Removed an approximately quadratic reference-definition scan that made table-heavy documents slow to open; the 137 KB validation document improved from 4,063 ms to 430 ms in a running production build.
- Avoided rebuilding the same new document twice and reduced sticky-table-header, comment-highlight, comment-card, logging, and file-tree layout work during editing and scrolling.
- Prevented renderer bootstrap events from being lost while lazy routes load and delayed showing the editor window until its route is ready, avoiding an empty startup frame.

## 2.9.0 - 2026-07-19

### Added

- Added local SQLite comment storage so selection comments, full-document comments, replies, and resolution state remain private without changing Markdown files or creating sidecar folders.
- Added stable comment anchors that follow ordinary document edits and section movement, distinguish repeated text, and discard a comment when its own quoted text changes.
- Added the AnnotaMD MCP service with tools for discovering commented documents, reading complete Markdown and comment threads, replying to comments, applying exact anchored edits, and resolving discussions.
- Added Agent settings with ChatGPT and Claude Code detection/configuration plus a copyable standard configuration for other local STDIO MCP clients.

### Changed

- Preserved comments when the same file is renamed or moved, kept copied files clean, and automatically removed missing-document records after seven days.
- Refined the right comment pane with a compact header, narrower default width, clearer comment count, Agent reply labels, and direct MCP settings access.
- Let the opened-file sidebar use its available height while keeping the “Open Folder” action centered in the remaining blank area.
- Let long document-outline entries scroll horizontally instead of hiding their full titles.

### Fixed

- Fixed comment persistence failures caused by passing Vue reactive proxies across Electron IPC boundaries.
- Fixed ChatGPT and Claude Code rows appearing late or briefly exposing untranslated detection placeholders when opening Agent settings.
- Fixed stale or missing file tabs remaining active after files changed outside the application.
- Fixed the settings window failing to surface when it was already open but hidden or minimized.

## 2.8.1 - 2026-07-18

### Fixed

- Synchronized pnpm override metadata into the lockfile so frozen dependency installation succeeds on every release platform.

## 2.8.0 - 2026-07-18

### Added

- Added an Emoji block picker and reliable emoji insertion in WYSIWYG documents.
- Added rendered HTML block previews with safe handling for empty HTML blocks.
- Added eleven switchable action-icon themes backed by local official icon libraries, with a shared icon system across editor menus and toolbars.
- Added live theme previews and consolidated appearance controls for themes, language, typography, code blocks, and icon style.

### Changed

- Reorganized Settings into clearer Appearance, Editing, General, Image, and Custom CSS sections, with denser aligned controls and fewer redundant expert options.
- Unified paragraph, heading, quote, highlight, HTML, code, list, diagram, image, and toolbar block glyphs across quick-insert and block menus.
- Kept opened-file navigation synchronized with the active document and let the opened-file list use the available sidebar height.
- Distinguished copy, duplicate, insert, heading-level, and section-move actions in every icon theme so adjacent block-menu actions no longer reuse the same glyph.

### Fixed

- Fixed Emoji content disappearing after reopening a document.
- Fixed HTML and other rendered blocks exposing incorrect text-block controls or source-only presentation in WYSIWYG mode.
- Fixed heading block-menu labels and icons briefly overlapping while the pointer entered the paragraph gutter.
- Fixed settings list spacing and removed the obsolete sidebar exclude-pattern field.

## 2.7.1 - 2026-07-17

### Fixed

- Fixed a crash when deleting a table column after the table had been detached from the document, by guarding against null table/row references in the table row/column menu.

### Changed

- Redesigned README with a professional showcase hero image featuring feature callouts and app screenshot.

## 2.7.0 - 2026-07-16

### Added

- Added comment-card collision avoidance and direct visual association between annotated text and its corresponding comment.
- Added automatic disk saving by default in both WYSIWYG and source modes, with regression coverage for both editing paths.
- Added file sorting to the sidebar and scrollbar visibility to the View menu so frequently used display controls stay close to the document.

### Changed

- Reload externally modified files automatically without showing a confirmation prompt, while cancelling stale delayed saves before applying disk content.
- Default editor text to 15px and enable code-block line numbers by default across static, schema, renderer, and Muya configuration.
- Keep comments in the right rail and emphasize a comment only while its text or card is hovered, focused, or selected.
- Replace the ambiguous insert-above and insert-below block-menu glyphs with explicit block-and-plus direction icons.
- Reworked Settings into a denser, aligned layout with right-aligned controls, compact numeric steppers, clearer labels, and selectable light/dark themes.
- Removed redundant expert-facing save-delay and bulk-save controls while keeping reliable automatic saving with an internal delay.

### Fixed

- Fixed table column highlights and insertion guides remaining active after the pointer moved to the tab bar or outside the editor viewport.
- Fixed the settings window sometimes opening as a persistent blank white surface by waiting for its first rendered frame before showing it.

## 2.6.1 - 2026-07-16

### Changed

- Let compact table columns release unused width while preserving single-line header labels, reducing unnecessary horizontal scrolling.
- Kept narrow Mermaid and other rendered diagrams at their intrinsic size while continuing to shrink diagrams that exceed the editor width.

### Fixed

- Fixed sticky table headers drifting from the inner table boundary or using mismatched typography after columns become compact.
- Fixed off-screen code-block line numbers receiving negative offsets and leaking over unrelated rendered content.

## 2.6.0 - 2026-07-16

### Added

- Added four-corner proportional image resizing with persisted Markdown width, content-edge guidance, and magnetic full-width snapping.
- Added a Feishu-style image block affordance that appears over the actual image area and remains anchored to the paragraph gutter while resizing.
- Added ordinary single-click navigation for rendered web, local Markdown, and anchor links while preserving the existing safe desktop routing.

### Changed

- Centered standalone images by default and kept mixed inline images inline unless an explicit alignment is stored.
- Made editor font-size preferences apply consistently to table text, numbers, dates, and inline code.
- Replaced the selected-image darkening effect with a light outline and invisible in-frame corner resize targets.
- Moved image editing, toggleable inline/alignment, and deletion actions from the click toolbar into a dedicated vertical image block menu, with deletion kept last.

### Fixed

- Fixed image resize cursors appearing away from the visible bitmap and made the resize outline remain stable while moving between the image and corner targets.
- Fixed image paragraphs showing text-block `T` controls or duplicate controls from inactive editor instances, and kept the image block control reachable across the whole image row while moving to its menu.
- Fixed rendered links lacking a pointer cursor or requiring Cmd/Ctrl-click before opening their destination.

## 2.5.0 - 2026-07-15

### Added

- Added link creation to the shared inline toolbar for regular paragraphs, lists, and table cells.
- Added Feishu-style link editing for both visible text and destination, plus copy-link and copy-original-URL actions.

### Changed

- Kept Markdown delimiters hidden while editing rendered links, inline code, emphasis, strong text, strikethrough, and headings in WYSIWYG mode.
- Limited link display choices to the Markdown-backed link and title views instead of exposing unsupported card and preview modes.
- Unified action-icon sizing across inline, link, image, preview, and table toolbars, with refreshed edit, more, link-copy, and web-link shapes.
- Matched inline-code height to surrounding text and aligned strikethrough rules across prose and inline code.

### Fixed

- Fixed mismatched strikethrough baselines when a deleted range contains inline code.
- Fixed link actions being unavailable from paragraph and table-cell selection toolbars.

## 2.4.1 - 2026-07-15

### Fixed

- Fixed the code-block language picker automatically expanding the full Prism language catalogue when opened for an uncommon language.
- Reset the language picker to the common-language list every time it opens, while keeping the current uncommon language available as a single entry.

## 2.4.0 - 2026-07-15

### Added

- Added “Copy File Name” and “Copy Full Path” actions to editor-tab and opened-file context menus.
- Added continuous line numbers for every line in source mode.

### Changed

- Matched the source-mode editing width to the WYSIWYG editor's maximum text width.
- Removed block editing controls and the inner scrollbar from source mode.
- Always start new application sessions in WYSIWYG mode instead of restoring transient source, typewriter, or focus modes.

### Fixed

- Fixed Mermaid fenced blocks whose three-backtick closing fence is attached directly to a final statement such as `end`, so the diagram and following Markdown render correctly.

## 2.3.0 - 2026-07-15

### Added

- Added table column resizing by dragging any column boundary horizontally.
- Added a dashed content-edge guide and magnetic snapping when the table's right edge approaches the editor's maximum text width.

### Changed

- Kept every cell in a resized column synchronized through a shared table column layout.
- Kept narrow resized columns usable with a minimum width and safe text wrapping.
- Kept column resizing as a session-level visual adjustment without changing the Markdown source.

## 2.2.0 - 2026-07-13

### Added

- Added Feishu-inspired block menus, text formatting toolbars, table controls, and consistent icon tooltips.
- Added selection and document comments stored outside Markdown, including comment highlights and direct navigation.
- Added richer code-block controls, diagram view controls, image preview improvements, and sticky table headers.
- Added a first-run/open-file experience, multi-folder sidebar improvements, and clearer open-file tabs.
- Added a draggable, persistent-width comment pane.

### Changed

- Unified action icons and interaction styling across text, table, block, image, and preview toolbars.
- Improved table row/column selection, movement, resizing, overflow behavior, and responsive layouts.
- Improved editor, sidebar, settings, search, and empty-state styling for a more compact AnnotaMD interface.
- Replaced remaining user-facing 旧品牌 branding and paths with AnnotaMD equivalents where migrated.

### Fixed

- Fixed comment positioning, selection highlighting, diagram fullscreen overlays, and toolbar layering issues.
- Fixed first-tab visibility, persisted sidebar defaults, application data paths, and packaged-build layout differences.

## 2.0.0 - 2026-07-10

- 基于 Electron、Vue 与 Muya 重构 AnnotaMD V2。
- 默认提供所见即所得的 Markdown 快编辑体验。
- 新增多文件夹工作区、多标签页、文件树和大纲导航。
- 新增选区批注、全文批注及本地批注存储。
- 新增飞书风格的块菜单、浮动格式工具栏和三栏界面。
- 改进代码块语言选择、行号、自动换行和复制操作。
- 改进 Mermaid 图表视图、全屏缩放和背景色控制。
- 改进表格横向滚动、标题行吸顶和窄窗口适配。
- 统一设置页样式、中英文界面和 AnnotaMD 品牌信息。
- 修复安装包、应用窗口和关于页面误用 旧品牌 图标的问题，统一使用 AnnotaMD 品牌图标。
- 修复发布版继承 旧品牌 旧布局状态、首次启动不显示左侧边栏的问题。
