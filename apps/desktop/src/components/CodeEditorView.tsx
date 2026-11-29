import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type SyntheticEvent,
} from "react";
import { formatBytes } from "../lib/format";
import { detectLanguage, languageLabel, tokenizeCode } from "../lib/syntax";
import {
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  CodeIcon,
  ColumnsIcon,
  ExternalLinkIcon,
  HardDriveIcon,
  MaximizeIcon,
  MinimizeIcon,
  RefreshIcon,
  SaveIcon,
  SearchIcon,
  ServerIcon,
  UploadIcon,
  WrapIcon,
} from "./Icons";

export interface EditorDocument {
  id: string;
  source: "remote" | "local";
  sessionId: string | null;
  remoteTarget: string | null;
  path: string;
  name: string;
  content: string;
  savedContent: string;
  size: number;
  loading: boolean;
  saving: boolean;
  error: string | null;
  isBinary: boolean;
  savedMessage: string | null;
}

interface CodeEditorViewProps {
  documents: EditorDocument[];
  activeDocId: string | null;
  expanded: boolean;
  onSelectDoc: (id: string) => void;
  onChangeContent: (id: string, nextContent: string) => void;
  onSaveDoc: (id: string) => Promise<boolean>;
  onReloadDoc: (id: string) => Promise<void>;
  onCloseDoc: (id: string) => void;
  onOpenExternal?: (doc: EditorDocument) => void;
  onToggleExpand: () => void;
  onBackToFiles: () => void;
}

function getLineAndCol(text: string, selectionStart: number): { line: number; col: number } {
  const before = text.slice(0, selectionStart);
  const lines = before.split("\n");
  return {
    line: lines.length,
    col: (lines[lines.length - 1]?.length ?? 0) + 1,
  };
}

export function CodeEditorView({
  documents,
  activeDocId,
  expanded,
  onSelectDoc,
  onChangeContent,
  onSaveDoc,
  onReloadDoc,
  onCloseDoc,
  onOpenExternal,
  onToggleExpand,
  onBackToFiles,
}: CodeEditorViewProps) {
  const [wordWrap, setWordWrap] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [replaceQuery, setReplaceQuery] = useState("");
  const [matchCursor, setMatchCursor] = useState(0);
  const [cursorPos, setCursorPos] = useState({ line: 1, col: 1 });
  const [pendingCloseId, setPendingCloseId] = useState<string | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const preRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const saveBtnRef = useRef<HTMLButtonElement>(null);

  const activeDoc = useMemo(
    () => documents.find((d) => d.id === activeDocId) ?? documents[0] ?? null,
    [documents, activeDocId],
  );

  const lang = useMemo(
    () => (activeDoc ? detectLanguage(activeDoc.name) : "plain"),
    [activeDoc],
  );

  const tokens = useMemo(
    () => (activeDoc && !activeDoc.isBinary ? tokenizeCode(activeDoc.content, lang) : []),
    [activeDoc, lang],
  );

  const lineCount = useMemo(() => {
    if (!activeDoc) return 1;
    return activeDoc.content.split("\n").length;
  }, [activeDoc]);

  const matchIndices = useMemo(() => {
    if (!activeDoc || !findQuery) return [];
    const haystack = activeDoc.content.toLowerCase();
    const needle = findQuery.toLowerCase();
    const hits: number[] = [];
    let pos = 0;
    while (pos <= haystack.length - needle.length) {
      const idx = haystack.indexOf(needle, pos);
      if (idx === -1) break;
      hits.push(idx);
      pos = idx + Math.max(1, needle.length);
    }
    return hits;
  }, [activeDoc, findQuery]);

  useEffect(() => {
    setMatchCursor(0);
  }, [findQuery, activeDoc?.id]);

  useEffect(() => {
    if (activeDoc && !activeDoc.loading && !activeDoc.isBinary) {
      setCursorPos({ line: 1, col: 1 });
      if (textareaRef.current) {
        textareaRef.current.scrollTop = 0;
        textareaRef.current.scrollLeft = 0;
      }
      if (preRef.current) {
        preRef.current.scrollTop = 0;
        preRef.current.scrollLeft = 0;
      }
      if (gutterRef.current) {
        gutterRef.current.scrollTop = 0;
      }
    }
  }, [activeDoc?.id, activeDoc?.loading, activeDoc?.isBinary]);

  function syncScroll() {
    const ta = textareaRef.current;
    if (!ta) return;
    if (preRef.current) {
      preRef.current.scrollTop = ta.scrollTop;
      preRef.current.scrollLeft = ta.scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = ta.scrollTop;
    }
  }

  function updateCursor(event: SyntheticEvent<HTMLTextAreaElement>) {
    const ta = event.currentTarget;
    setCursorPos(getLineAndCol(ta.value, ta.selectionStart));
  }

  function jumpToMatch(index: number) {
    if (!activeDoc || matchIndices.length === 0) return;
    const normalized = ((index % matchIndices.length) + matchIndices.length) % matchIndices.length;
    setMatchCursor(normalized);
    const start = matchIndices[normalized];
    const end = start + findQuery.length;
    const ta = textareaRef.current;
    if (ta) {
      ta.focus();
      ta.setSelectionRange(start, end);
      setCursorPos(getLineAndCol(activeDoc.content, start));
      const approxLine = activeDoc.content.slice(0, start).split("\n").length;
      ta.scrollTop = Math.max(0, (approxLine - 4) * 21);
      syncScroll();
    }
  }

  function handleReplaceCurrent() {
    if (!activeDoc || !findQuery || matchIndices.length === 0) return;
    const idx = matchIndices[Math.min(matchCursor, matchIndices.length - 1)];
    const next =
      activeDoc.content.slice(0, idx) +
      replaceQuery +
      activeDoc.content.slice(idx + findQuery.length);
    onChangeContent(activeDoc.id, next);
  }

  function handleReplaceAll() {
    if (!activeDoc || !findQuery || matchIndices.length === 0) return;
    const escaped = findQuery.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const next = activeDoc.content.replace(new RegExp(escaped, "gi"), () => replaceQuery);
    onChangeContent(activeDoc.id, next);
  }

  function requestCloseTab(doc: EditorDocument) {
    if (doc.content !== doc.savedContent) {
      setPendingCloseId(doc.id);
      onSelectDoc(doc.id);
    } else {
      onCloseDoc(doc.id);
    }
  }

  function handleTextareaKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!activeDoc) return;

    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      if (!activeDoc.saving && !activeDoc.loading && !activeDoc.isBinary) {
        void onSaveDoc(activeDoc.id);
      }
      return;
    }

    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
      event.preventDefault();
      setFindOpen(true);
      window.requestAnimationFrame(() => findInputRef.current?.focus());
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      if (findOpen) {
        setFindOpen(false);
      } else {
        saveBtnRef.current?.focus();
      }
      return;
    }

    const ta = event.currentTarget;
    const { selectionStart, selectionEnd, value } = ta;

    if (event.key === "Tab") {
      event.preventDefault();
      if (!event.shiftKey) {
        const next = value.slice(0, selectionStart) + "  " + value.slice(selectionEnd);
        onChangeContent(activeDoc.id, next);
        window.requestAnimationFrame(() => {
          ta.setSelectionRange(selectionStart + 2, selectionStart + 2);
          setCursorPos(getLineAndCol(next, selectionStart + 2));
        });
      } else {
        const lineStart = value.lastIndexOf("\n", selectionStart - 1) + 1;
        const linePrefix = value.slice(lineStart, lineStart + 2);
        const removeCount = linePrefix === "  " ? 2 : value[lineStart] === " " || value[lineStart] === "\t" ? 1 : 0;
        if (removeCount > 0) {
          const next = value.slice(0, lineStart) + value.slice(lineStart + removeCount);
          const nextCursor = Math.max(lineStart, selectionStart - removeCount);
          onChangeContent(activeDoc.id, next);
          window.requestAnimationFrame(() => {
            ta.setSelectionRange(nextCursor, nextCursor);
            setCursorPos(getLineAndCol(next, nextCursor));
          });
        }
      }
      return;
    }

    if (event.key === "Enter") {
      const lineStart = value.lastIndexOf("\n", selectionStart - 1) + 1;
      const currentLine = value.slice(lineStart, selectionStart);
      const indentMatch = /^([ \t]*)/.exec(currentLine);
      const indent = indentMatch ? indentMatch[1] : "";
      if (indent) {
        event.preventDefault();
        const insert = `\n${indent}`;
        const next = value.slice(0, selectionStart) + insert + value.slice(selectionEnd);
        const nextPos = selectionStart + insert.length;
        onChangeContent(activeDoc.id, next);
        window.requestAnimationFrame(() => {
          ta.setSelectionRange(nextPos, nextPos);
          setCursorPos(getLineAndCol(next, nextPos));
        });
      }
    }
  }

  const pendingCloseDoc = pendingCloseId
    ? documents.find((d) => d.id === pendingCloseId) ?? null
    : null;
  const isDirty = activeDoc ? activeDoc.content !== activeDoc.savedContent : false;
  const byteSize = activeDoc ? new TextEncoder().encode(activeDoc.content).length : 0;

  return (
    <section
      className="code-editor-shell"
      aria-label="Built-in Code Editor"
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s" && activeDoc) {
          event.preventDefault();
          if (!activeDoc.saving && !activeDoc.loading && !activeDoc.isBinary) {
            void onSaveDoc(activeDoc.id);
          }
        }
      }}
    >
      <div className="editor-topbar">
        <div className="editor-tabs-strip" role="tablist" aria-label="Open editor files">
          <button
            type="button"
            className="btn btn-compact btn-ghost"
            title="Back to dual-pane file browser"
            aria-label="Back to file browser"
            onClick={onBackToFiles}
          >
            <ColumnsIcon />
            <span>Files</span>
          </button>

          {documents.map((doc) => {
            const selected = activeDoc?.id === doc.id;
            const dirty = doc.content !== doc.savedContent;
            return (
              <div
                key={doc.id}
                className={`session-tab-item has-close ${selected ? "is-active" : ""}`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className="session-tab"
                  title={doc.path}
                  onClick={() => onSelectDoc(doc.id)}
                  onAuxClick={(event) => {
                    if (event.button === 1) {
                      event.preventDefault();
                      requestCloseTab(doc);
                    }
                  }}
                >
                  {doc.source === "remote" ? <ServerIcon /> : <HardDriveIcon />}
                  <span>{doc.name}</span>
                  {dirty ? (
                    <span className="editor-dirty-dot" aria-label="Unsaved changes" title="Unsaved changes" />
                  ) : null}
                </button>
                <button
                  type="button"
                  className="tab-close-btn"
                  title={`Close ${doc.name}`}
                  aria-label={`Close ${doc.name}`}
                  onClick={() => requestCloseTab(doc)}
                >
                  <CloseIcon />
                </button>
              </div>
            );
          })}
        </div>

        {activeDoc ? (
          <div className="header-actions" style={{ flexWrap: "nowrap" }}>
            <button
              type="button"
              className={`btn btn-icon btn-ghost ${findOpen ? "btn-active-toggle" : ""}`}
              aria-pressed={findOpen}
              title="Find and replace (Ctrl+F)"
              aria-label="Toggle Find and Replace"
              disabled={activeDoc.loading || activeDoc.isBinary}
              onClick={() => {
                setFindOpen((prev) => {
                  const next = !prev;
                  if (next) window.requestAnimationFrame(() => findInputRef.current?.focus());
                  return next;
                });
              }}
            >
              <SearchIcon />
            </button>

            <button
              type="button"
              className={`btn btn-icon btn-ghost ${wordWrap ? "btn-active-toggle" : ""}`}
              aria-pressed={wordWrap}
              title="Toggle word wrap"
              aria-label="Toggle word wrap"
              disabled={activeDoc.loading || activeDoc.isBinary}
              onClick={() => setWordWrap((prev) => !prev)}
            >
              <WrapIcon />
            </button>

            <button
              type="button"
              className={`btn btn-icon btn-ghost editor-expand-btn ${expanded ? "btn-active-toggle" : ""}`}
              aria-pressed={expanded}
              title={expanded ? "Show file explorer beside editor" : "Expand editor to full workspace"}
              aria-label={expanded ? "Show file explorer beside editor" : "Expand editor to full workspace"}
              onClick={onToggleExpand}
            >
              {expanded ? <MinimizeIcon /> : <MaximizeIcon />}
            </button>

            {activeDoc.source === "remote" && onOpenExternal ? (
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                title="Open in OS external editor (auto-upload on save)"
                aria-label="Open in external editor"
                disabled={activeDoc.loading || activeDoc.saving}
                onClick={() => onOpenExternal(activeDoc)}
              >
                <ExternalLinkIcon />
              </button>
            ) : null}

            <button
              type="button"
              className="btn btn-icon btn-ghost"
              title={activeDoc.source === "remote" ? "Reload from server" : "Reload from disk"}
              aria-label="Reload file"
              disabled={activeDoc.loading || activeDoc.saving}
              onClick={() => void onReloadDoc(activeDoc.id)}
            >
              <RefreshIcon />
            </button>

            <button
              ref={saveBtnRef}
              type="button"
              className="btn btn-compact btn-primary"
              disabled={activeDoc.loading || activeDoc.saving || activeDoc.isBinary}
              title={
                activeDoc.source === "remote"
                  ? "Save and upload to server (Ctrl+S)"
                  : "Save local file (Ctrl+S)"
              }
              onClick={() => void onSaveDoc(activeDoc.id)}
            >
              {activeDoc.source === "remote" ? <UploadIcon /> : <SaveIcon />}
              <span>
                {activeDoc.saving
                  ? activeDoc.source === "remote"
                    ? "Uploading..."
                    : "Saving..."
                  : activeDoc.source === "remote"
                    ? "Save & Upload"
                    : "Save"}
              </span>
            </button>
          </div>
        ) : null}
      </div>

      {pendingCloseDoc ? (
        <div className="editor-banner is-warning" role="alert">
          <span>
            Unsaved changes in <strong className="font-mono-tech">{pendingCloseDoc.name}</strong>.
          </span>
          <div className="header-actions">
            <button
              type="button"
              className="btn btn-compact btn-primary"
              onClick={async () => {
                const ok = await onSaveDoc(pendingCloseDoc.id);
                if (ok) {
                  setPendingCloseId(null);
                  onCloseDoc(pendingCloseDoc.id);
                }
              }}
            >
              {pendingCloseDoc.source === "remote" ? "Save & Upload" : "Save"}
            </button>
            <button
              type="button"
              className="btn btn-compact btn-danger"
              onClick={() => {
                setPendingCloseId(null);
                onCloseDoc(pendingCloseDoc.id);
              }}
            >
              Discard
            </button>
            <button
              type="button"
              className="btn btn-compact"
              onClick={() => setPendingCloseId(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {findOpen && activeDoc && !activeDoc.loading && !activeDoc.isBinary ? (
        <div className="editor-find-bar" role="region" aria-label="Find and Replace">
          <input
            ref={findInputRef}
            type="search"
            className="field-input font-mono-tech"
            placeholder="Find..."
            aria-label="Find text"
            value={findQuery}
            onChange={(event) => setFindQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                jumpToMatch(event.shiftKey ? matchCursor - 1 : matchCursor + 1);
              } else if (event.key === "Escape") {
                event.preventDefault();
                setFindOpen(false);
                textareaRef.current?.focus();
              }
            }}
          />
          <span className="file-cell-secondary tabular-nums" style={{ fontSize: "0.75rem" }}>
            {findQuery
              ? matchIndices.length > 0
                ? `${Math.min(matchCursor + 1, matchIndices.length)}/${matchIndices.length}`
                : "0/0"
              : ""}
          </span>
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            disabled={matchIndices.length === 0}
            title="Previous match"
            aria-label="Previous match"
            onClick={() => jumpToMatch(matchCursor - 1)}
          >
            <ArrowUpIcon />
          </button>
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            disabled={matchIndices.length === 0}
            title="Next match"
            aria-label="Next match"
            onClick={() => jumpToMatch(matchCursor + 1)}
          >
            <ChevronDownIcon />
          </button>
          <input
            type="text"
            className="field-input font-mono-tech"
            placeholder="Replace..."
            aria-label="Replace text"
            value={replaceQuery}
            onChange={(event) => setReplaceQuery(event.target.value)}
          />
          <button
            type="button"
            className="btn btn-compact"
            disabled={matchIndices.length === 0}
            onClick={handleReplaceCurrent}
          >
            Replace
          </button>
          <button
            type="button"
            className="btn btn-compact"
            disabled={matchIndices.length === 0}
            onClick={handleReplaceAll}
          >
            All
          </button>
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            title="Close find bar"
            aria-label="Close find bar"
            onClick={() => {
              setFindOpen(false);
              textareaRef.current?.focus();
            }}
          >
            <CloseIcon />
          </button>
        </div>
      ) : null}

      {!activeDoc ? (
        <div className="state-box" style={{ flex: 1 }}>
          <p className="state-box-title">No file open in editor</p>
          <p>
            Select any file in the Remote or Local pane and click the Edit Code icon (or press F4)
            to edit and upload directly from LemonFTP.
          </p>
          <div className="state-actions">
            <button type="button" className="btn btn-primary" onClick={onBackToFiles}>
              <ColumnsIcon />
              <span>Return to Files</span>
            </button>
          </div>
        </div>
      ) : activeDoc.loading ? (
        <div className="state-box" role="status" style={{ flex: 1 }}>
          <p className="state-box-title">Loading {activeDoc.name}...</p>
          <p className="font-mono-tech">{activeDoc.path}</p>
        </div>
      ) : activeDoc.error && !activeDoc.content && !activeDoc.savedContent ? (
        <div className="state-box" role="alert" style={{ flex: 1 }}>
          <p className="state-box-title state-box-error">Unable to open file</p>
          <p>{activeDoc.error}</p>
          <div className="state-actions">
            <button type="button" className="btn" onClick={() => void onReloadDoc(activeDoc.id)}>
              Retry
            </button>
            <button type="button" className="btn" onClick={onBackToFiles}>
              Return to Files
            </button>
          </div>
        </div>
      ) : activeDoc.isBinary ? (
        <div className="state-box" style={{ flex: 1 }}>
          <p className="state-box-title">Binary file cannot be edited</p>
          <p>
            <span className="font-mono-tech">{activeDoc.name}</span> contains binary data. Download
            it to open in a dedicated application.
          </p>
          <div className="state-actions">
            <button type="button" className="btn" onClick={() => onCloseDoc(activeDoc.id)}>
              Close Tab
            </button>
          </div>
        </div>
      ) : (
        <div className="editor-workspace">
          <div ref={gutterRef} className="editor-gutter font-mono-tech tabular-nums" aria-hidden="true">
            {Array.from({ length: lineCount }, (_, idx) => {
              const lineNum = idx + 1;
              return (
                <div
                  key={lineNum}
                  className={`editor-line-num ${cursorPos.line === lineNum ? "is-current" : ""}`}
                >
                  {lineNum}
                </div>
              );
            })}
          </div>

          <div className="editor-code-stage">
            <pre
              ref={preRef}
              aria-hidden="true"
              className={`editor-highlight font-mono-tech ${wordWrap ? "is-wrapped" : ""}`}
            >
              {tokens.map((tok, index) =>
                tok.kind === "plain" ? (
                  <span key={index}>{tok.text}</span>
                ) : (
                  <span key={index} className={`tok-${tok.kind}`}>
                    {tok.text}
                  </span>
                ),
              )}
              {activeDoc.content.endsWith("\n") ? " " : ""}
            </pre>

            <label htmlFor="code-editor-textarea" className="sr-only">
              Code editor for {activeDoc.name}
            </label>
            <textarea
              ref={textareaRef}
              id="code-editor-textarea"
              className={`editor-textarea font-mono-tech ${wordWrap ? "is-wrapped" : ""}`}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              autoCorrect="off"
              value={activeDoc.content}
              onScroll={syncScroll}
              onKeyDown={handleTextareaKeyDown}
              onKeyUp={updateCursor}
              onClick={updateCursor}
              onSelect={updateCursor}
              onChange={(event) => {
                onChangeContent(activeDoc.id, event.target.value);
                updateCursor(event);
              }}
            />
          </div>
        </div>
      )}

      {activeDoc ? (
        <div className="editor-statusbar">
          <div className="editor-status-left">
            <span className="editor-source-pill">
              {activeDoc.source === "remote" ? <ServerIcon /> : <HardDriveIcon />}
              <span>{activeDoc.source === "remote" ? activeDoc.remoteTarget ?? "Remote" : "Local"}</span>
            </span>
            <span className="font-mono-tech editor-path-text" title={activeDoc.path}>
              {activeDoc.path}
            </span>
            {activeDoc.error ? (
              <span className="editor-feedback is-error" role="alert">
                {activeDoc.error}
              </span>
            ) : activeDoc.savedMessage ? (
              <span className="editor-feedback is-ok" role="status">
                <CheckIcon />
                <span>{activeDoc.savedMessage}</span>
              </span>
            ) : isDirty ? (
              <span className="editor-feedback is-dirty">Modified</span>
            ) : null}
          </div>

          <div className="editor-status-right tabular-nums">
            <span>
              Ln {cursorPos.line}, Col {cursorPos.col}
            </span>
            <span>{lineCount} lines</span>
            <span>{formatBytes(byteSize)}</span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <CodeIcon />
              <span>{languageLabel(lang)}</span>
            </span>
            <span>UTF-8</span>
          </div>
        </div>
      ) : null}
    </section>
  );
}
