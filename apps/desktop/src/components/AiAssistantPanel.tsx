import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  AI_PROVIDER_PRESETS,
  extractToolJumpTarget,
  summarizeToolCall,
  type AiProviderPreset,
  type AiWorkspaceSnapshot,
} from "../lib/aiTools";
import { renderMarkdown, type PathScopeHint } from "../lib/markdown";
import type { AiConfig, AiProvider, AiToolCall, SaveAiConfigInput } from "../types/lemon";
import {
  AssistantIcon,
  CheckIcon,
  ClearIcon,
  CloseIcon,
  SendIcon,
  SettingsIcon,
} from "./Icons";

export interface AiToolExecutionRecord {
  id: string;
  call: AiToolCall;
  status: "running" | "done" | "error" | "rejected";
  result: string;
}

export interface AiUiMessage {
  id: string;
  role: "user" | "assistant" | "error";
  content: string;
  tools?: AiToolExecutionRecord[];
}

export interface PendingAiApproval {
  call: AiToolCall;
  resolve: (decision: "approve" | "approve_all" | "reject") => void;
}

interface AiAssistantPanelProps {
  open: boolean;
  sessionLabel: string;
  config: AiConfig;
  workspace: AiWorkspaceSnapshot;
  messages: AiUiMessage[];
  busy: boolean;
  pendingApproval: PendingAiApproval | null;
  onClose: () => void;
  onSaveConfig: (input: SaveAiConfigInput) => Promise<void>;
  onTestConnection: () => Promise<string>;
  onSendMessage: (prompt: string) => Promise<void>;
  onStopRun: () => void;
  onClearChat: () => void;
  onOpenPath: (path: string, scopeHint?: PathScopeHint) => void;
}

function detectPresetId(provider: AiProvider, baseUrl: string): string {
  const normalized = baseUrl.trim().replace(/\/+$/, "").toLowerCase();
  const matched = AI_PROVIDER_PRESETS.find(
    (p) =>
      p.id !== "custom" &&
      p.provider === provider &&
      normalized.startsWith(p.base_url.replace(/\/+$/, "").toLowerCase()),
  );
  return matched ? matched.id : "custom";
}

export function AiAssistantPanel({
  open,
  sessionLabel,
  config,
  workspace,
  messages,
  busy,
  pendingApproval,
  onClose,
  onSaveConfig,
  onTestConnection,
  onSendMessage,
  onStopRun,
  onClearChat,
  onOpenPath,
}: AiAssistantPanelProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [provider, setProvider] = useState<AiProvider>(config.provider);
  const [baseUrl, setBaseUrl] = useState(config.base_url);
  const [model, setModel] = useState(config.model);
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [clearStoredKey, setClearStoredKey] = useState(false);
  const [autoApprove, setAutoApprove] = useState(config.auto_approve_mutations);
  const [savingSettings, setSavingSettings] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [settingsStatus, setSettingsStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const [promptDraft, setPromptDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);

  const isLocalModel =
    config.base_url.includes("127.0.0.1") ||
    config.base_url.includes("localhost") ||
    config.base_url.includes(":11434");
  const needsConfig = !config.has_api_key && !isLocalModel;
  const activePresetId = detectPresetId(provider, baseUrl);

  useEffect(() => {
    setProvider(config.provider);
    setBaseUrl(config.base_url);
    setModel(config.model);
    setAutoApprove(config.auto_approve_mutations);
  }, [config]);

  useEffect(() => {
    if (!open || settingsOpen) return;
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [open, settingsOpen, messages, pendingApproval, busy]);

  if (!open) return null;

  function applyPreset(preset: AiProviderPreset) {
    setProvider(preset.provider);
    setBaseUrl(preset.base_url);
    if (preset.model) setModel(preset.model);
    setSettingsStatus(null);
  }

  async function handleSaveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingSettings(true);
    setSettingsStatus(null);
    const wasUnconfigured = needsConfig;
    try {
      await onSaveConfig({
        provider,
        base_url: baseUrl.trim(),
        model: model.trim(),
        auto_approve_mutations: autoApprove,
        api_key: clearStoredKey ? "" : apiKeyDraft.trim().length > 0 ? apiKeyDraft.trim() : null,
      });
      setApiKeyDraft("");
      setClearStoredKey(false);
      setSettingsStatus({ ok: true, text: "BYOK settings saved (API key stored in OS Keychain)." });
      const nowLocal =
        baseUrl.includes("127.0.0.1") ||
        baseUrl.includes("localhost") ||
        baseUrl.includes(":11434");
      if (wasUnconfigured && !clearStoredKey && (apiKeyDraft.trim().length > 0 || nowLocal)) {
        setSettingsOpen(false);
      }
    } catch (err) {
      setSettingsStatus({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleQuickToggleAutoApprove(next: boolean) {
    setAutoApprove(next);
    await onSaveConfig({
      provider: config.provider,
      base_url: config.base_url,
      model: config.model,
      auto_approve_mutations: next,
      api_key: null,
    });
  }

  async function handleTest() {
    setTestingConn(true);
    setSettingsStatus(null);
    try {
      if (
        apiKeyDraft.trim().length > 0 ||
        baseUrl !== config.base_url ||
        model !== config.model ||
        provider !== config.provider
      ) {
        await onSaveConfig({
          provider,
          base_url: baseUrl.trim(),
          model: model.trim(),
          auto_approve_mutations: autoApprove,
          api_key: apiKeyDraft.trim().length > 0 ? apiKeyDraft.trim() : null,
        });
        setApiKeyDraft("");
      }
      const msg = await onTestConnection();
      setSettingsStatus({ ok: true, text: msg });
    } catch (err) {
      setSettingsStatus({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setTestingConn(false);
    }
  }

  async function submitPrompt() {
    const cleaned = promptDraft.trim();
    if (!cleaned || busy || needsConfig) return;
    setPromptDraft("");
    await onSendMessage(cleaned);
    window.requestAnimationFrame(() => promptRef.current?.focus());
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submitPrompt();
    }
  }

  const starterPrompts: { label: string; text: string }[] = [
    workspace.connected
      ? {
          label: "Summarize remote folder",
          text: `List and summarize the files in ${workspace.remoteCwd ?? "/"}.`,
        }
      : {
          label: "Summarize local folder",
          text: "List and summarize the files in the current local directory.",
        },
    ...(workspace.connected
      ? [
          {
            label: "Compare Local vs Remote",
            text: "Compare the current local and remote directories and tell me what differs.",
          },
        ]
      : []),
    ...(workspace.selectedItem
      ? [
          {
            label: `Inspect ${workspace.selectedItem.path.split(/[\\/]/).pop()}`,
            text: `Read and explain ${workspace.selectedItem.source} file ${workspace.selectedItem.path}.`,
          },
        ]
      : []),
  ];

  const approvalSummary = pendingApproval ? summarizeToolCall(pendingApproval.call) : null;
  const approvalJumpTarget = pendingApproval ? extractToolJumpTarget(pendingApproval.call) : null;

  return (
    <aside className="ai-drawer" aria-label="AI Assistant (BYOK)">
      <div className="pane-header ai-drawer-header">
        <div className="pane-title-wrap">
          <AssistantIcon />
          <h2 className="pane-title">{settingsOpen ? "AI Settings" : "AI Assistant"}</h2>
          {!settingsOpen && !needsConfig ? (
            <span
              className="ai-model-badge font-mono-tech"
              title={`${config.provider}: ${config.model}`}
            >
              {config.model || "No model"}
            </span>
          ) : null}
        </div>

        <div className="header-actions" style={{ flexWrap: "nowrap" }}>
          {!settingsOpen && !needsConfig ? (
            <button
              type="button"
              className={`btn btn-compact btn-ghost ${config.auto_approve_mutations ? "btn-active-toggle" : ""}`}
              aria-pressed={config.auto_approve_mutations}
              title={
                config.auto_approve_mutations
                  ? "Auto-run ON: AI executes file edits and moves without asking"
                  : "Safe mode ON: AI asks approval before editing, moving, or deleting files"
              }
              onClick={() => void handleQuickToggleAutoApprove(!config.auto_approve_mutations)}
            >
              <span>{config.auto_approve_mutations ? "Auto-run" : "Confirm"}</span>
            </button>
          ) : null}

          <button
            type="button"
            className={`btn btn-icon btn-ghost ${settingsOpen ? "btn-active-toggle" : ""}`}
            aria-expanded={settingsOpen}
            title={settingsOpen ? "Back to AI Chat" : "AI Provider Settings (BYOK)"}
            aria-label="Toggle AI Settings"
            onClick={() => {
              setSettingsOpen((prev) => !prev);
              setSettingsStatus(null);
            }}
          >
            <SettingsIcon />
          </button>

          {!settingsOpen ? (
            <button
              type="button"
              className="btn btn-icon btn-ghost"
              disabled={messages.length === 0 || busy}
              title="Clear AI conversation"
              aria-label="Clear AI conversation"
              onClick={onClearChat}
            >
              <ClearIcon />
            </button>
          ) : null}

          <button
            type="button"
            className="btn btn-icon btn-ghost"
            title="Close AI Assistant"
            aria-label="Close AI Assistant"
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </div>
      </div>

      {settingsOpen ? (
        <form className="ai-settings-view" onSubmit={handleSaveSettings} noValidate>
          <div className="ai-settings-scroll">
            <div className="ai-preset-row" role="group" aria-label="Provider presets">
              {AI_PROVIDER_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`ai-preset-chip ${activePresetId === preset.id ? "is-active" : ""}`}
                  onClick={() => applyPreset(preset)}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="ai-settings-grid">
              <div className="form-field">
                <label htmlFor="ai-provider-select">API Format</label>
                <select
                  id="ai-provider-select"
                  className="field-select"
                  value={provider}
                  onChange={(event) => setProvider(event.target.value as AiProvider)}
                >
                  <option value="openai_compatible">OpenAI-Compatible (/chat/completions)</option>
                  <option value="anthropic">Anthropic Claude (/v1/messages)</option>
                  <option value="gemini">Google Gemini (generateContent)</option>
                </select>
              </div>

              <div className="form-field">
                <label htmlFor="ai-base-url">Base URL</label>
                <input
                  id="ai-base-url"
                  type="text"
                  className="field-input font-mono-tech"
                  placeholder="https://api.openai.com/v1"
                  value={baseUrl}
                  onChange={(event) => setBaseUrl(event.target.value)}
                />
              </div>

              <div className="form-field">
                <label htmlFor="ai-model-input">Model ID</label>
                <input
                  id="ai-model-input"
                  type="text"
                  className="field-input font-mono-tech"
                  placeholder="gpt-4.1-mini"
                  value={model}
                  onChange={(event) => setModel(event.target.value)}
                />
              </div>

              <div className="form-field">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <label htmlFor="ai-api-key">API Key (OS Keychain)</label>
                  {config.has_api_key && !clearStoredKey ? (
                    <span className="ai-key-stored-tag">Stored in Keychain</span>
                  ) : null}
                </div>
                <input
                  id="ai-api-key"
                  type="password"
                  autoComplete="off"
                  className="field-input font-mono-tech"
                  placeholder={
                    config.has_api_key
                      ? "Leave blank to keep stored key"
                      : "sk-... (optional for local Ollama)"
                  }
                  value={apiKeyDraft}
                  onChange={(event) => {
                    setApiKeyDraft(event.target.value);
                    setClearStoredKey(false);
                  }}
                />
              </div>

              <label className="ai-checkbox-row">
                <input
                  type="checkbox"
                  checked={autoApprove}
                  onChange={(event) => setAutoApprove(event.target.checked)}
                />
                <span>Auto-approve file edits, moves, and commands</span>
              </label>

              {config.has_api_key ? (
                <label className="ai-checkbox-row">
                  <input
                    type="checkbox"
                    checked={clearStoredKey}
                    onChange={(event) => setClearStoredKey(event.target.checked)}
                  />
                  <span>Remove stored API key from OS Keychain</span>
                </label>
              ) : null}
            </div>

            {settingsStatus ? (
              <p
                role={settingsStatus.ok ? "status" : "alert"}
                className={settingsStatus.ok ? "editor-feedback is-ok" : "qc-error-bar"}
                style={{ marginTop: 10, marginBottom: 0 }}
              >
                {settingsStatus.text}
              </p>
            ) : null}
          </div>

          <div className="ai-settings-footer">
            <button
              type="button"
              className="btn btn-compact btn-ghost"
              onClick={() => setSettingsOpen(false)}
            >
              Back to Chat
            </button>
            <div className="header-actions" style={{ flexWrap: "nowrap" }}>
              <button
                type="button"
                className="btn btn-compact"
                disabled={testingConn || savingSettings}
                onClick={() => void handleTest()}
              >
                {testingConn ? "Testing..." : "Test Connection"}
              </button>
              <button
                type="submit"
                className="btn btn-compact btn-primary"
                disabled={savingSettings || testingConn}
              >
                {savingSettings ? "Saving..." : "Save Settings"}
              </button>
            </div>
          </div>
        </form>
      ) : (
        <>
          <div ref={scrollRef} className="ai-messages-scroll" aria-live="polite">
            {needsConfig && messages.length === 0 ? (
              <div className="ai-unconfigured-state">
                <div className="ai-unconfigured-icon">
                  <AssistantIcon />
                </div>
                <p className="state-box-title">No AI configured</p>
                <p className="file-cell-secondary" style={{ margin: 0, whiteSpace: "normal", textAlign: "center" }}>
                  Connect your own API key (OpenAI, Anthropic, Gemini, OpenRouter, DeepSeek, or
                  local Ollama) to edit, move, and inspect files directly inside LemonFTP.
                </p>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    setSettingsStatus(null);
                    setSettingsOpen(true);
                  }}
                >
                  <SettingsIcon />
                  <span>Open AI Settings</span>
                </button>
              </div>
            ) : messages.length === 0 ? (
              <div className="ai-empty-state">
                <p className="state-box-title">Ask LemonFTP AI</p>
                <p className="file-cell-secondary" style={{ margin: 0, whiteSpace: "normal" }}>
                  Inspect folders, patch config files, move items, or run SSH commands directly on
                  your active workspace.
                </p>
                <div className="ai-starter-list">
                  {starterPrompts.map((sp) => (
                    <button
                      key={sp.label}
                      type="button"
                      className="ai-starter-btn"
                      disabled={busy}
                      onClick={() => void onSendMessage(sp.text)}
                    >
                      {sp.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div key={msg.id} className={`ai-msg is-${msg.role}`}>
                  <div className="ai-msg-meta">
                    <span>
                      {msg.role === "user"
                        ? "You"
                        : msg.role === "error"
                          ? "Error"
                          : config.model || "Assistant"}
                    </span>
                  </div>

                  {msg.tools && msg.tools.length > 0 ? (
                    <div className="ai-tool-list">
                      {msg.tools.map((record) => {
                        const summary = summarizeToolCall(record.call);
                        const jumpTarget = extractToolJumpTarget(record.call);
                        return (
                          <div key={record.id} className={`ai-tool-card is-${record.status}`}>
                            <div className="ai-tool-header">
                              <span className="ai-tool-badge font-mono-tech">{summary.badge}</span>
                              <span className="ai-tool-title">{summary.title}</span>
                              <span className={`ai-tool-status is-${record.status}`}>
                                {record.status === "running"
                                  ? "Running..."
                                  : record.status === "done"
                                    ? "Done"
                                    : record.status === "rejected"
                                      ? "Rejected"
                                      : "Error"}
                              </span>
                            </div>
                            {jumpTarget ? (
                              <button
                                type="button"
                                className="ai-path-link ai-tool-path-btn font-mono-tech"
                                title={`Jump to ${jumpTarget.path} in ${jumpTarget.scope === "remote" ? "Remote" : "Local"} pane`}
                                onClick={() => onOpenPath(jumpTarget.path, jumpTarget.scope)}
                              >
                                {summary.detail}
                              </button>
                            ) : (
                              <div className="ai-tool-detail font-mono-tech">{summary.detail}</div>
                            )}
                            {record.result ? (
                              <details className="ai-tool-output-details">
                                <summary>Output</summary>
                                <pre className="ai-tool-output font-mono-tech">{record.result}</pre>
                              </details>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  ) : null}

                  {msg.content ? (
                    <div className="ai-msg-body">
                      {msg.role === "assistant"
                        ? renderMarkdown(msg.content, { onOpenPath })
                        : msg.content}
                    </div>
                  ) : null}
                </div>
              ))
            )}

            {pendingApproval && approvalSummary ? (
              <div className="ai-approval-card" role="region" aria-label="Pending AI action approval">
                <div className="ai-approval-head">
                  <span className="ai-tool-badge font-mono-tech">{approvalSummary.badge}</span>
                  <strong>Confirm action: {approvalSummary.title}</strong>
                </div>
                {approvalJumpTarget ? (
                  <button
                    type="button"
                    className="ai-path-link ai-tool-path-btn font-mono-tech"
                    title={`Jump to ${approvalJumpTarget.path} in ${approvalJumpTarget.scope === "remote" ? "Remote" : "Local"} pane`}
                    onClick={() => onOpenPath(approvalJumpTarget.path, approvalJumpTarget.scope)}
                  >
                    {approvalSummary.detail}
                  </button>
                ) : (
                  <div className="ai-tool-detail font-mono-tech">{approvalSummary.detail}</div>
                )}
                {approvalSummary.preview ? (
                  <pre className="ai-code-block font-mono-tech" style={{ maxHeight: 120 }}>
                    {approvalSummary.preview}
                  </pre>
                ) : null}
                <div className="ai-approval-actions">
                  <button
                    type="button"
                    className="btn btn-compact btn-primary"
                    onClick={() => pendingApproval.resolve("approve")}
                  >
                    <CheckIcon />
                    <span>Run Action</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-compact"
                    onClick={() => pendingApproval.resolve("approve_all")}
                  >
                    Run All
                  </button>
                  <button
                    type="button"
                    className="btn btn-compact btn-danger"
                    onClick={() => pendingApproval.resolve("reject")}
                  >
                    Reject
                  </button>
                </div>
              </div>
            ) : null}

            {busy && !pendingApproval ? (
              <div className="ai-thinking-row" role="status">
                <span>Thinking and running tools...</span>
              </div>
            ) : null}
          </div>

          {!needsConfig ? (
            <div className="ai-composer">
              <label htmlFor="ai-prompt-input" className="sr-only">
                Ask AI Assistant to inspect, edit, or move files
              </label>
              <textarea
                ref={promptRef}
                id="ai-prompt-input"
                className="ai-composer-input"
                rows={2}
                placeholder="Ask AI to edit a file, move files, run chmod, or check logs (Enter to send)..."
                value={promptDraft}
                disabled={busy}
                onKeyDown={handleComposerKeyDown}
                onChange={(event) => setPromptDraft(event.target.value)}
              />
              <div className="ai-composer-bar">
                <span
                  className="file-cell-secondary font-mono-tech"
                  style={{ fontSize: "0.7rem", minWidth: 0, flex: 1 }}
                  title={
                    workspace.connected
                      ? `${sessionLabel}: ${workspace.remoteCwd ?? "/"}`
                      : `${sessionLabel}: Local only`
                  }
                >
                  {workspace.connected
                    ? `${sessionLabel}: ${workspace.remoteCwd ?? "/"}`
                    : `${sessionLabel} (Local only)`}
                </span>
                {busy ? (
                  <button
                    type="button"
                    className="btn btn-compact btn-danger"
                    onClick={onStopRun}
                  >
                    <CloseIcon />
                    <span>Stop</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-compact btn-primary"
                    disabled={!promptDraft.trim()}
                    aria-label="Send message to AI Assistant"
                    onClick={() => void submitPrompt()}
                  >
                    <SendIcon />
                    <span>Send</span>
                  </button>
                )}
              </div>
            </div>
          ) : null}
        </>
      )}
    </aside>
  );
}
