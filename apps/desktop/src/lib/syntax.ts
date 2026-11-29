export type SyntaxLang =
  | "typescript"
  | "javascript"
  | "json"
  | "html"
  | "css"
  | "rust"
  | "python"
  | "php"
  | "shell"
  | "conf"
  | "yaml"
  | "toml"
  | "sql"
  | "markdown"
  | "plain";

export type TokenKind = "plain" | "comment" | "string" | "keyword" | "number" | "property";

export interface SyntaxToken {
  kind: TokenKind;
  text: string;
}

const LANG_LABELS: Record<SyntaxLang, string> = {
  typescript: "TypeScript",
  javascript: "JavaScript",
  json: "JSON",
  html: "HTML",
  css: "CSS",
  rust: "Rust",
  python: "Python",
  php: "PHP",
  shell: "Shell",
  conf: "Config",
  yaml: "YAML",
  toml: "TOML",
  sql: "SQL",
  markdown: "Markdown",
  plain: "Plain Text",
};

export function languageLabel(lang: SyntaxLang): string {
  return LANG_LABELS[lang];
}

export function detectLanguage(fileName: string): SyntaxLang {
  const lower = fileName.toLowerCase();
  if (lower === "dockerfile" || lower === "makefile" || lower.endsWith(".sh") || lower.endsWith(".bash") || lower.endsWith(".zsh")) {
    return "shell";
  }
  const dot = lower.lastIndexOf(".");
  if (dot < 0) return "plain";
  const ext = lower.slice(dot + 1);
  switch (ext) {
    case "ts":
    case "tsx":
    case "mts":
      return "typescript";
    case "js":
    case "jsx":
    case "mjs":
    case "cjs":
      return "javascript";
    case "json":
    case "jsonc":
      return "json";
    case "html":
    case "htm":
    case "xml":
    case "svg":
      return "html";
    case "css":
    case "scss":
    case "less":
      return "css";
    case "rs":
      return "rust";
    case "py":
      return "python";
    case "php":
      return "php";
    case "conf":
    case "ini":
    case "env":
    case "cfg":
    case "nginx":
      return "conf";
    case "yml":
    case "yaml":
      return "yaml";
    case "toml":
      return "toml";
    case "sql":
      return "sql";
    case "md":
    case "markdown":
      return "markdown";
    default:
      return "plain";
  }
}

const KEYWORD_SETS: Partial<Record<SyntaxLang, Set<string>>> = {
  typescript: new Set([
    "import", "export", "from", "default", "const", "let", "var", "function", "return", "if",
    "else", "for", "while", "switch", "case", "break", "continue", "try", "catch", "finally",
    "throw", "new", "async", "await", "class", "extends", "implements", "interface", "type",
    "enum", "public", "private", "protected", "readonly", "true", "false", "null", "undefined",
    "void", "typeof", "as", "in", "of",
  ]),
  javascript: new Set([
    "import", "export", "from", "default", "const", "let", "var", "function", "return", "if",
    "else", "for", "while", "switch", "case", "break", "continue", "try", "catch", "finally",
    "throw", "new", "async", "await", "class", "extends", "true", "false", "null", "undefined",
    "typeof", "in", "of",
  ]),
  rust: new Set([
    "use", "mod", "pub", "fn", "let", "mut", "const", "static", "struct", "enum", "trait", "impl",
    "for", "while", "loop", "if", "else", "match", "return", "break", "continue", "async", "await",
    "move", "ref", "where", "type", "as", "in", "self", "Self", "super", "crate", "true", "false",
    "Ok", "Err", "Some", "None",
  ]),
  python: new Set([
    "import", "from", "as", "def", "class", "return", "if", "elif", "else", "for", "while", "in",
    "try", "except", "finally", "raise", "with", "yield", "lambda", "async", "await", "pass",
    "break", "continue", "and", "or", "not", "is", "True", "False", "None",
  ]),
  php: new Set([
    "function", "class", "public", "private", "protected", "static", "return", "if", "else",
    "elseif", "foreach", "for", "while", "switch", "case", "break", "continue", "try", "catch",
    "throw", "new", "namespace", "use", "require", "include", "echo", "true", "false", "null",
  ]),
  shell: new Set([
    "if", "then", "else", "elif", "fi", "for", "do", "done", "while", "case", "esac", "in",
    "function", "return", "exit", "export", "local", "set", "echo", "cd", "sudo", "true", "false",
  ]),
  conf: new Set([
    "server", "location", "http", "events", "upstream", "listen", "root", "index", "proxy_pass",
    "include", "ssl", "on", "off", "true", "false", "error_page", "try_files", "return",
  ]),
  sql: new Set([
    "SELECT", "FROM", "WHERE", "INSERT", "INTO", "VALUES", "UPDATE", "SET", "DELETE", "CREATE",
    "TABLE", "INDEX", "PRIMARY", "KEY", "NOT", "NULL", "JOIN", "LEFT", "INNER", "ON", "ORDER",
    "BY", "GROUP", "LIMIT", "AND", "OR", "AS", "DESC", "ASC", "select", "from", "where", "insert",
    "into", "values", "update", "set", "delete", "create", "table", "not", "null", "join", "on",
    "order", "by", "group", "limit", "and", "or", "as",
  ]),
  json: new Set(["true", "false", "null"]),
  yaml: new Set(["true", "false", "null", "yes", "no"]),
  toml: new Set(["true", "false"]),
};

function supportsHashComment(lang: SyntaxLang): boolean {
  return (
    lang === "python" ||
    lang === "shell" ||
    lang === "conf" ||
    lang === "yaml" ||
    lang === "toml" ||
    lang === "php"
  );
}

function supportsSlashComment(lang: SyntaxLang): boolean {
  return (
    lang === "typescript" ||
    lang === "javascript" ||
    lang === "rust" ||
    lang === "php" ||
    lang === "css"
  );
}

function isIdentStart(ch: string): boolean {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_" || ch === "$";
}

function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || (ch >= "0" && ch <= "9") || ch === "-";
}

function pushToken(out: SyntaxToken[], kind: TokenKind, text: string) {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.kind === kind) {
    last.text += text;
  } else {
    out.push({ kind, text });
  }
}

export function tokenizeCode(code: string, lang: SyntaxLang): SyntaxToken[] {
  if (!code || lang === "plain") {
    return code ? [{ kind: "plain", text: code }] : [];
  }

  if (lang === "markdown") {
    const out: SyntaxToken[] = [];
    const lines = code.split("\n");
    lines.forEach((line, idx) => {
      const suffix = idx < lines.length - 1 ? "\n" : "";
      if (/^\s*#{1,6}\s/.test(line)) {
        pushToken(out, "keyword", line + suffix);
      } else if (/^\s*([-*+]|\d+\.)\s/.test(line)) {
        const match = /^(\s*(?:[-*+]|\d+\.)\s)(.*)$/.exec(line);
        if (match) {
          pushToken(out, "property", match[1]);
          pushToken(out, "plain", match[2] + suffix);
        } else {
          pushToken(out, "plain", line + suffix);
        }
      } else if (/^\s*```/.test(line)) {
        pushToken(out, "comment", line + suffix);
      } else {
        pushToken(out, "plain", line + suffix);
      }
    });
    return out;
  }

  const out: SyntaxToken[] = [];
  const keywords = KEYWORD_SETS[lang];
  const n = code.length;
  let i = 0;

  while (i < n) {
    const ch = code[i];
    const next = i + 1 < n ? code[i + 1] : "";

    // HTML / XML comments
    if (lang === "html" && code.startsWith("<!--", i)) {
      const end = code.indexOf("-->", i + 4);
      const stop = end === -1 ? n : end + 3;
      pushToken(out, "comment", code.slice(i, stop));
      i = stop;
      continue;
    }

    // Line comments (//)
    if (supportsSlashComment(lang) && ch === "/" && next === "/") {
      const end = code.indexOf("\n", i);
      const stop = end === -1 ? n : end;
      pushToken(out, "comment", code.slice(i, stop));
      i = stop;
      continue;
    }

    // Block comments (/* ... */)
    if (supportsSlashComment(lang) && ch === "/" && next === "*") {
      const end = code.indexOf("*/", i + 2);
      const stop = end === -1 ? n : end + 2;
      pushToken(out, "comment", code.slice(i, stop));
      i = stop;
      continue;
    }

    // SQL line comments (--)
    if (lang === "sql" && ch === "-" && next === "-") {
      const end = code.indexOf("\n", i);
      const stop = end === -1 ? n : end;
      pushToken(out, "comment", code.slice(i, stop));
      i = stop;
      continue;
    }

    // Hash comments (#)
    if (supportsHashComment(lang) && ch === "#") {
      const end = code.indexOf("\n", i);
      const stop = end === -1 ? n : end;
      pushToken(out, "comment", code.slice(i, stop));
      i = stop;
      continue;
    }

    // Quoted strings
    if (ch === '"' || ch === "'" || (ch === "`" && (lang === "typescript" || lang === "javascript" || lang === "shell"))) {
      const quote = ch;
      let j = i + 1;
      while (j < n) {
        if (code[j] === "\\" && j + 1 < n) {
          j += 2;
          continue;
        }
        if (code[j] === quote) {
          j += 1;
          break;
        }
        if (code[j] === "\n" && quote !== "`") {
          break;
        }
        j += 1;
      }
      const tokenText = code.slice(i, j);
      if (lang === "json") {
        let look = j;
        while (look < n && (code[look] === " " || code[look] === "\t")) look += 1;
        pushToken(out, code[look] === ":" ? "property" : "string", tokenText);
      } else {
        pushToken(out, "string", tokenText);
      }
      i = j;
      continue;
    }

    // HTML / XML tags
    if (lang === "html" && ch === "<") {
      let j = i + 1;
      if (j < n && code[j] === "/") j += 1;
      const startName = j;
      while (j < n && isIdentPart(code[j])) j += 1;
      if (j > startName) {
        pushToken(out, "plain", code.slice(i, startName));
        pushToken(out, "keyword", code.slice(startName, j));
        i = j;
        continue;
      }
    }

    // TOML section headers [workspace]
    if (lang === "toml" && ch === "[") {
      const end = code.indexOf("]", i + 1);
      const nl = code.indexOf("\n", i + 1);
      if (end !== -1 && (nl === -1 || end < nl)) {
        pushToken(out, "keyword", code.slice(i, end + 1));
        i = end + 1;
        continue;
      }
    }

    // Numbers
    if (ch >= "0" && ch <= "9" && (i === 0 || !isIdentPart(code[i - 1]))) {
      let j = i + 1;
      while (j < n && ((code[j] >= "0" && code[j] <= "9") || code[j] === "." || code[j] === "_" || code[j] === "x" || (code[j] >= "a" && code[j] <= "f") || (code[j] >= "A" && code[j] <= "F"))) {
        j += 1;
      }
      pushToken(out, "number", code.slice(i, j));
      i = j;
      continue;
    }

    // Identifiers, keywords, and key/property names
    if (isIdentStart(ch)) {
      let j = i + 1;
      while (j < n && isIdentPart(code[j])) j += 1;
      const word = code.slice(i, j);
      let look = j;
      while (look < n && (code[look] === " " || code[look] === "\t")) look += 1;
      const followedByColon = code[look] === ":";
      const followedByEquals = code[look] === "=" && code[look + 1] !== "=";

      if (keywords?.has(word)) {
        pushToken(out, "keyword", word);
      } else if (
        (lang === "css" || lang === "yaml") && followedByColon
      ) {
        pushToken(out, "property", word);
      } else if ((lang === "toml" || lang === "conf") && followedByEquals) {
        pushToken(out, "property", word);
      } else {
        pushToken(out, "plain", word);
      }
      i = j;
      continue;
    }

    pushToken(out, "plain", ch);
    i += 1;
  }

  return out;
}
