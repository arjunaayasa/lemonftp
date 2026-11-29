import type { ReactNode } from "react";

export type PathScopeHint = "local" | "remote";

export interface MarkdownRenderOptions {
  onOpenPath?: (path: string, scopeHint?: PathScopeHint) => void;
}

export function detectNavigablePath(
  raw: string,
): { path: string; scopeHint?: PathScopeHint } | null {
  const trimmed = raw.trim().replace(/^['"]|['"]$/g, "");
  if (!trimmed || trimmed.length > 400) return null;
  if (/^https?:\/\//i.test(trimmed) || /^(sftp|ftp|ftps|mailto):\/\//i.test(trimmed)) {
    return null;
  }

  if (trimmed.startsWith("remote:")) {
    const rest = trimmed.slice(7).trim();
    if (rest.startsWith("/")) return { path: rest, scopeHint: "remote" };
  }
  if (trimmed.startsWith("local:")) {
    const rest = trimmed.slice(6).trim();
    if (rest.length > 1) return { path: rest, scopeHint: "local" };
  }

  // Windows absolute path (e.g. C:\Users\ROG\.gitconfig or C:/Users/ROG)
  if (/^[A-Za-z]:[\\/]/.test(trimmed)) {
    return { path: trimmed, scopeHint: "local" };
  }

  // POSIX absolute path (e.g. /www/wwwroot/app/.env, /root/backup.dump, /var/www)
  if (
    trimmed.startsWith("/") &&
    !trimmed.startsWith("//") &&
    !/^\/[A-Za-z]$/.test(trimmed) &&
    !/^\/[A-Za-z]=/.test(trimmed) &&
    /^\/[A-Za-z0-9._~+@%:\-/ ]+$/.test(trimmed)
  ) {
    // Reject obvious CLI flags or date/ratio strings
    if (trimmed.length >= 2 && !trimmed.includes("  ")) {
      return { path: trimmed };
    }
  }

  return null;
}

function renderPlainSegmentWithPaths(
  segment: string,
  keyPrefix: string,
  onOpenPath?: (path: string, scopeHint?: PathScopeHint) => void,
): ReactNode[] {
  if (!onOpenPath) return [segment];

  // Match plain-text Windows paths (C:\Users\... or C:/Users/...) or POSIX paths (/var/www/app/.env)
  const plainPathRegex =
    /(^|[\s([{"'])([A-Za-z]:[\\/][^\s),;'"<>|\]]+|\/(?:[A-Za-z0-9._~+-]+\/)+[A-Za-z0-9._~+-]+|\/(?:root|home|var|etc|srv|opt|tmp|usr|www)\b(?:\/[A-Za-z0-9._~+-]+)*)/g;

  const out: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = plainPathRegex.exec(segment)) !== null) {
    const prefix = match[1] ?? "";
    const candidate = match[2] ?? "";
    const cleaned = candidate.replace(/[.,;:!?]+$/, "");
    const trailing = candidate.slice(cleaned.length);
    const detected = detectNavigablePath(cleaned);

    if (!detected) continue;

    const start = match.index + prefix.length;
    if (start > lastIndex) {
      out.push(segment.slice(lastIndex, start));
    }

    out.push(
      <button
        key={`${keyPrefix}-pp-${idx++}`}
        type="button"
        className="ai-path-link font-mono-tech"
        title={`Jump to ${detected.path} in LemonFTP`}
        onClick={() => onOpenPath(detected.path, detected.scopeHint)}
      >
        {cleaned}
      </button>,
    );

    if (trailing) {
      out.push(trailing);
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex === 0) return [segment];
  if (lastIndex < segment.length) {
    out.push(segment.slice(lastIndex));
  }
  return out;
}

function renderInlineMarkdown(
  text: string,
  keyPrefix: string,
  options?: MarkdownRenderOptions,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRegex =
    /(`[^`\n]+`|\*\*[^*\n]+?\*\*|__[^_\n]+?__|~~[^~\n]+?~~|\*[^*\n]+?\*|\[([^\]\n]+)\]\(((?:https?|remote|local):\/\/[^\s)]+)\))/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(
        ...renderPlainSegmentWithPaths(
          text.slice(lastIndex, match.index),
          `${keyPrefix}-p-${idx}`,
          options?.onOpenPath,
        ),
      );
    }

    const token = match[0];
    const key = `${keyPrefix}-in-${idx++}`;

    if (token.startsWith("`") && token.endsWith("`")) {
      const inner = token.slice(1, -1);
      const detected = options?.onOpenPath ? detectNavigablePath(inner) : null;
      if (detected && options?.onOpenPath) {
        const handler = options.onOpenPath;
        nodes.push(
          <button
            key={key}
            type="button"
            className="ai-path-link font-mono-tech"
            title={`Jump to ${detected.path} in LemonFTP`}
            onClick={() => handler(detected.path, detected.scopeHint)}
          >
            {inner}
          </button>,
        );
      } else {
        nodes.push(
          <code key={key} className="ai-inline-code font-mono-tech">
            {inner}
          </code>,
        );
      }
    } else if (
      (token.startsWith("**") && token.endsWith("**")) ||
      (token.startsWith("__") && token.endsWith("__"))
    ) {
      nodes.push(
        <strong key={key}>{renderInlineMarkdown(token.slice(2, -2), key, options)}</strong>,
      );
    } else if (token.startsWith("~~") && token.endsWith("~~")) {
      nodes.push(<del key={key}>{renderInlineMarkdown(token.slice(2, -2), key, options)}</del>);
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(<em key={key}>{renderInlineMarkdown(token.slice(1, -1), key, options)}</em>);
    } else if (match[2] && match[3]) {
      const href = match[3];
      if ((href.startsWith("remote://") || href.startsWith("local://")) && options?.onOpenPath) {
        const scope: PathScopeHint = href.startsWith("remote://") ? "remote" : "local";
        const rawTarget = href.replace(/^(remote|local):\/\//, "");
        const target = scope === "local" && rawTarget.startsWith("/") && /^\/[A-Za-z]:/.test(rawTarget)
          ? rawTarget.slice(1)
          : rawTarget;
        const handler = options.onOpenPath;
        nodes.push(
          <button
            key={key}
            type="button"
            className="ai-path-link font-mono-tech"
            title={`Jump to ${target} in LemonFTP`}
            onClick={() => handler(target, scope)}
          >
            {match[2]}
          </button>,
        );
      } else {
        nodes.push(
          <a
            key={key}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="ai-md-link"
          >
            {match[2]}
          </a>,
        );
      }
    } else {
      nodes.push(token);
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(
      ...renderPlainSegmentWithPaths(
        text.slice(lastIndex),
        `${keyPrefix}-tail`,
        options?.onOpenPath,
      ),
    );
  }

  return nodes;
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  return trimmed.split("|").map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

function isBlockStart(line: string, nextLine: string | undefined): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (/^```/.test(trimmed)) return true;
  if (/^#{1,6}\s+/.test(trimmed)) return true;
  if (/^([-*_])\1{2,}$/.test(trimmed)) return true;
  if (/^>\s?/.test(trimmed)) return true;
  if (/^[-*+]\s+/.test(trimmed)) return true;
  if (/^\d+[.)]\s+/.test(trimmed)) return true;
  if (trimmed.includes("|") && nextLine !== undefined && isTableSeparator(nextLine)) return true;
  return false;
}

export function renderMarkdown(markdown: string, options?: MarkdownRenderOptions): ReactNode[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let blockIdx = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    const key = `md-${blockIdx++}`;

    // Fenced code block
    const fenceMatch = /^```([a-zA-Z0-9_+-]*)\s*$/.exec(trimmed);
    if (fenceMatch) {
      const lang = fenceMatch[1] || "";
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(
        <div key={key} className="ai-code-wrap">
          {lang ? <div className="ai-code-lang font-mono-tech">{lang}</div> : null}
          <pre className="ai-code-block font-mono-tech">{codeLines.join("\n")}</pre>
        </div>,
      );
      continue;
    }

    // Horizontal rule
    if (/^([-*_])\1{2,}$/.test(trimmed)) {
      blocks.push(<hr key={key} className="ai-md-hr" />);
      i += 1;
      continue;
    }

    // Headings (# to ######)
    const headingMatch = /^(#{1,6})\s+(.+?)\s*#*$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = renderInlineMarkdown(headingMatch[2], key, options);
      if (level <= 2) {
        blocks.push(
          <h3 key={key} className="ai-md-h2">
            {content}
          </h3>,
        );
      } else {
        blocks.push(
          <h4 key={key} className="ai-md-h3">
            {content}
          </h4>,
        );
      }
      i += 1;
      continue;
    }

    // GFM Pipe Table
    if (trimmed.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(rawLine);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length) {
        const rowTrim = lines[i].trim();
        if (!rowTrim || !rowTrim.includes("|")) break;
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push(
        <div key={key} className="ai-md-table-wrap">
          <table className="ai-md-table">
            <thead>
              <tr>
                {headers.map((h, hIdx) => (
                  <th key={`${key}-h-${hIdx}`}>
                    {renderInlineMarkdown(h, `${key}-h-${hIdx}`, options)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((cells, rIdx) => (
                <tr key={`${key}-r-${rIdx}`}>
                  {headers.map((_, cIdx) => (
                    <td key={`${key}-r-${rIdx}-c-${cIdx}`}>
                      {renderInlineMarkdown(cells[cIdx] ?? "", `${key}-r-${rIdx}-c-${cIdx}`, options)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push(
        <blockquote key={key} className="ai-md-quote">
          {renderInlineMarkdown(quoteLines.join("\n"), key, options)}
        </blockquote>,
      );
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ""));
        i += 1;
      }
      blocks.push(
        <ul key={key} className="ai-md-list">
          {items.map((item, idx) => (
            <li key={`${key}-li-${idx}`}>
              {renderInlineMarkdown(item, `${key}-li-${idx}`, options)}
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ""));
        i += 1;
      }
      blocks.push(
        <ol key={key} className="ai-md-list is-ordered">
          {items.map((item, idx) => (
            <li key={`${key}-ol-${idx}`}>
              {renderInlineMarkdown(item, `${key}-ol-${idx}`, options)}
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph (collect consecutive non-block lines)
    const paraLines: string[] = [rawLine];
    i += 1;
    while (i < lines.length && !isBlockStart(lines[i], lines[i + 1])) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push(
      <p key={key} className="ai-md-p">
        {paraLines.map((line, lIdx) => (
          <span key={`${key}-l-${lIdx}`}>
            {lIdx > 0 ? <br /> : null}
            {renderInlineMarkdown(line, `${key}-l-${lIdx}`, options)}
          </span>
        ))}
      </p>,
    );
  }

  return blocks;
}
