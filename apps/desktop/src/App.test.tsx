import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { backend, resetPreviewState } from "./lib/backend";

describe("LemonFTP modern workstation", () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.dataset.theme = "dark";
    resetPreviewState();
  });

  it("defaults to dark theme and toggles cleanly to light theme via icon button", async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(document.documentElement.dataset.theme).toBe("dark");
    await user.click(screen.getByRole("button", { name: /Switch to light theme/i }));

    expect(document.documentElement.dataset.theme).toBe("light");
    expect(window.localStorage.getItem("lemonftp.theme")).toBe("light");
  });

  it("opens Command Palette, filters commands, and opens File Inspector", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: /Open Command Palette/i }));
    const input = screen.getByLabelText(/Search commands or saved sites/i);
    await user.type(input, "Inspector");
    await user.click(screen.getByRole("option", { name: /Open File Inspector/i }));

    expect(screen.getByRole("heading", { name: "File Inspector" })).toBeInTheDocument();
  });

  it("connects via Host Key verification, redacts passwords in Logs, runs chmod, diff, and inline terminal", async () => {
    const user = userEvent.setup();
    render(<App />);

    // Separate Terminal, Logs, and Transfers tabs; Terminal has inline prompt with no Run button form.
    expect(screen.getByRole("tab", { name: /^Terminal$/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Logs/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Transfers/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Run$/i })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Host"), "files.example.org");
    await user.type(screen.getByLabelText("Username"), "deploy");
    await user.type(screen.getByLabelText("Password"), "super-secret-pass");
    await user.click(screen.getByRole("button", { name: "Connect" }));

    await waitFor(() => {
      expect(screen.getByRole("dialog", { name: /Verify New SSH Host Key/i })).toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: /Trust and Connect/i }));

    await waitFor(() => {
      expect(screen.getByRole("option", { name: /deploy\.sh/i })).toBeInTheDocument();
    });

    // Check Protocol Logs in its dedicated Logs tab
    await user.click(screen.getByRole("tab", { name: /Logs/i }));
    expect(screen.getAllByText(/PASS \[redacted\]/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/super-secret-pass/)).not.toBeInTheDocument();

    // Open Chmod modal on deploy.sh via icon button
    await user.click(screen.getByRole("option", { name: /deploy\.sh/i }));
    await user.click(screen.getByRole("button", { name: /Change permissions \(Chmod\)/i }));
    expect(screen.getByRole("dialog", { name: /Change File Permissions/i })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Apply Permissions" }));

    // Enable Directory Diff via icon button
    await user.click(screen.getByRole("button", { name: /Compare directories/i }));
    await waitFor(() => {
      expect(screen.getByText(/Diff active/i)).toBeInTheDocument();
    });

    // Switch to clean Terminal tab and run inline shell command without clearing Logs
    await user.click(screen.getByRole("tab", { name: /^Terminal$/i }));
    const termInput = screen.getByLabelText(/Terminal command input/i);
    await user.type(termInput, "pwd{enter}");
    await waitFor(() => {
      expect(screen.getByText("/srv/lemonftp", { selector: "pre" })).toBeInTheDocument();
    });

    // Built-in clear command clears only Terminal output, keeping Protocol Logs intact
    await user.type(termInput, "clear{enter}");
    await waitFor(() => {
      expect(screen.queryByText("/srv/lemonftp", { selector: "pre" })).not.toBeInTheDocument();
    });
    await user.click(screen.getByRole("tab", { name: /Logs/i }));
    expect(screen.getAllByText(/PASS \[redacted\]/i).length).toBeGreaterThan(0);
  });

  it("imports FileZilla XML and shows imported profile in Sidebar", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: /Import FileZilla sitemanager\.xml/i }));
    await user.click(screen.getByRole("button", { name: "Load Sample XML" }));
    await user.click(screen.getByRole("button", { name: /Import Profiles/i }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Staging SFTP/i })).toBeInTheDocument();
    });
  });

  it("creates, previews, and deletes local entries using icon toolbar actions", async () => {
    const user = userEvent.setup();
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole("option", { name: /DESIGN\.md/i })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: /Toggle file inspector/i }));
    await user.click(screen.getByRole("option", { name: /DESIGN\.md/i }));
    await waitFor(() => {
      expect(screen.getByText(/LemonFTP Design Direction/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: /New local folder/i }));
    await user.type(screen.getByLabelText("Folder name"), "test-archive");
    await user.click(screen.getByRole("button", { name: "Create Folder" }));

    await waitFor(() => {
      expect(screen.getByRole("option", { name: /test-archive/i })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("option", { name: /test-archive/i }));
    await user.click(screen.getByRole("button", { name: /Delete selected local items/i }));
    // Defaults to Move to Trash, switching to Delete Permanently only when bypass checkbox is checked
    expect(screen.getByRole("button", { name: "Move to Trash" })).toBeInTheDocument();
    await user.click(screen.getByLabelText(/Bypass Recycle Bin/i));
    await user.click(screen.getByRole("button", { name: "Delete Permanently" }));

    await waitFor(() => {
      expect(screen.queryByRole("option", { name: /test-archive/i })).not.toBeInTheDocument();
    });
  });

  it("opens a second session tab and renders the close button inside the session tab card", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: /New session tab/i }));

    const session2Tab = screen.getByRole("tab", { name: /Session 2/i });
    const closeSession2Btn = screen.getByRole("button", { name: /Close tab Session 2/i });
    expect(session2Tab.parentElement).toBe(closeSession2Btn.parentElement);
    expect(session2Tab.parentElement).toHaveClass("session-tab-item", "is-active");

    await user.click(closeSession2Btn);
    expect(screen.queryByRole("tab", { name: /Session 2/i })).not.toBeInTheDocument();
  });

  it("opens a remote file in the built-in Code Editor, edits it, and uploads directly to server", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: /Try SFTP Sandbox/i }));
    await waitFor(() => {
      expect(screen.getByRole("dialog", { name: /Verify New SSH Host Key/i })).toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: /Trust and Connect/i }));

    await waitFor(() => {
      expect(screen.getByRole("option", { name: /nginx\.conf/i })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("option", { name: /nginx\.conf/i }));
    await user.click(screen.getByRole("button", { name: /Edit selected remote file/i }));

    const editor = await screen.findByLabelText(/Code editor for nginx\.conf/i);
    expect(editor).toHaveValue("server {\n  listen 443 ssl;\n  root /srv/lemonftp/public;\n}\n");

    // Default split mode keeps the file explorer visible beside the Code Editor
    expect(screen.getByRole("option", { name: /deploy\.sh/i })).toBeInTheDocument();

    // Fullscreen toggle hides the left file explorer and restores it cleanly
    await user.click(screen.getByRole("button", { name: /Expand editor to full workspace/i }));
    expect(screen.queryByRole("option", { name: /deploy\.sh/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Show file explorer beside editor/i }));
    expect(screen.getByRole("option", { name: /deploy\.sh/i })).toBeInTheDocument();

    await user.type(editor, "# reloaded\n");
    expect(screen.getByLabelText("Unsaved changes")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Save & Upload/i }));
    await waitFor(() => {
      expect(screen.getAllByText(/Uploaded \(/i).length).toBeGreaterThan(0);
    });

    await user.click(screen.getByRole("tab", { name: /Logs/i }));
    expect(screen.getByText(/PUT \/srv\/lemonftp\/nginx\.conf/i)).toBeInTheDocument();
  });

  it("downloads a remote folder recursively into the local pane", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: /Try SFTP Sandbox/i }));
    await waitFor(() => {
      expect(screen.getByRole("dialog", { name: /Verify New SSH Host Key/i })).toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: /Trust and Connect/i }));

    await waitFor(() => {
      expect(screen.getByRole("option", { name: /releases/i })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("option", { name: /releases/i }));
    await user.click(screen.getByRole("button", { name: /Download selected files/i }));

    await waitFor(() => {
      expect(screen.getAllByText(/v0\.2\.0\.tar\.gz/i).length).toBeGreaterThan(0);
    });
    await waitFor(() => {
      expect(screen.getAllByRole("option", { name: /releases/i }).length).toBeGreaterThanOrEqual(2);
    });
  });

  it("reopens the same remote folder repeatedly after going back and clears stale filters", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: /Try SFTP Sandbox/i }));
    await waitFor(() => {
      expect(screen.getByRole("dialog", { name: /Verify New SSH Host Key/i })).toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: /Trust and Connect/i }));

    await waitFor(() => {
      expect(screen.getByRole("option", { name: /releases/i })).toBeInTheDocument();
    });

    // Filter to locate folder, then open it the first time
    const remoteFilter = screen.getByLabelText(/Filter remote filenames/i);
    await user.type(remoteFilter, "rel");
    await user.dblClick(screen.getByRole("option", { name: /releases/i }));

    // Filter resets on folder navigation so contents are immediately visible
    await waitFor(() => {
      expect(screen.getByRole("option", { name: /v0\.2\.0\.tar\.gz/i })).toBeInTheDocument();
    });
    expect(remoteFilter).toHaveValue("");

    // Navigate back to parent and reopen the same folder a second and third time
    await user.click(screen.getByRole("button", { name: /Go to parent remote directory/i }));
    await waitFor(() => {
      expect(screen.getByRole("option", { name: /releases/i })).toBeInTheDocument();
    });

    await user.dblClick(screen.getByRole("option", { name: /releases/i }));
    await waitFor(() => {
      expect(screen.getByRole("option", { name: /v0\.2\.0\.tar\.gz/i })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: /Go to parent remote directory/i }));
    await waitFor(() => {
      expect(screen.getByRole("option", { name: /releases/i })).toBeInTheDocument();
    });

    await user.dblClick(screen.getByRole("option", { name: /releases/i }));
    await waitFor(() => {
      expect(screen.getByRole("option", { name: /v0\.2\.0\.tar\.gz/i })).toBeInTheDocument();
    });
  });

  it("shows an inline alert on permission errors and auto-reconnects when a session closes", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: /Try SFTP Sandbox/i }));
    await waitFor(() => {
      expect(screen.getByRole("dialog", { name: /Verify New SSH Host Key/i })).toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: /Trust and Connect/i }));

    await waitFor(() => {
      expect(screen.getByRole("option", { name: /releases/i })).toBeInTheDocument();
    });

    // 1. Permission error surfaces visibly with Retry / Reconnect buttons instead of failing silently
    const origList = backend.listRemoteDir.bind(backend);
    const listSpy = vi
      .spyOn(backend, "listRemoteDir")
      .mockRejectedValueOnce(new Error("permission denied: /srv/lemonftp/releases"))
      .mockImplementation(origList);

    await user.dblClick(screen.getByRole("option", { name: /releases/i }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/permission denied/i);
    });

    // Retry opens the folder cleanly
    await user.click(screen.getByRole("button", { name: /^Retry$/i }));
    await waitFor(() => {
      expect(screen.getByRole("option", { name: /v0\.2\.0\.tar\.gz/i })).toBeInTheDocument();
    });

    // Go back up, simulate a dropped SSH/SFTP session, and reopen the same folder
    await user.click(screen.getByRole("button", { name: /Go to parent remote directory/i }));
    await waitFor(() => {
      expect(screen.getByRole("option", { name: /releases/i })).toBeInTheDocument();
    });

    listSpy
      .mockRejectedValueOnce(new Error("connection failed: session closed"))
      .mockImplementation(origList);

    await user.dblClick(screen.getByRole("option", { name: /releases/i }));
    await waitFor(() => {
      expect(screen.getByRole("option", { name: /v0\.2\.0\.tar\.gz/i })).toBeInTheDocument();
    });

    listSpy.mockRestore();
  });

  it("handles interactive terminal commands (nano, htop, cd) without sticking and supports Stop/Ctrl+C", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: /Try SFTP Sandbox/i }));
    await waitFor(() => {
      expect(screen.getByRole("dialog", { name: /Verify New SSH Host Key/i })).toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: /Trust and Connect/i }));

    await waitFor(() => {
      expect(screen.getByRole("option", { name: /nginx\.conf/i })).toBeInTheDocument();
    });

    const termInput = screen.getByLabelText(/Terminal command input/i);

    // Bare "nano" returns instant hint instead of hanging on Running...
    await user.type(termInput, "nano{enter}");
    await waitFor(() => {
      expect(screen.getByText(/Interactive editor "nano" requires a PTY/i)).toBeInTheDocument();
    });

    // "htop" returns instant non-interactive alternative instead of hanging
    await user.type(termInput, "htop{enter}");
    await waitFor(() => {
      expect(screen.getByText(/Interactive monitor "htop" requires a PTY/i)).toBeInTheDocument();
    });

    // "nano nginx.conf" opens the file directly in LemonFTP Code Editor
    await user.type(termInput, "nano nginx.conf{enter}");
    const editor = await screen.findByLabelText(/Code editor for nginx\.conf/i);
    expect(editor).toHaveValue("server {\n  listen 443 ssl;\n  root /srv/lemonftp/public;\n}\n");

    // "cd releases" updates the Remote pane directory
    await user.type(termInput, "cd releases{enter}");
    await waitFor(() => {
      expect(screen.getByRole("option", { name: /v0\.2\.0\.tar\.gz/i })).toBeInTheDocument();
    });

    // Long-running command shows Stop button and calls cancelRemoteExec cleanly
    let resolveExec!: (v: { stdout: string; stderr: string; exit_code: number }) => void;
    const execSpy = vi.spyOn(backend, "remoteExec").mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveExec = resolve;
        }),
    );
    const cancelSpy = vi.spyOn(backend, "cancelRemoteExec").mockImplementation(async () => {
      resolveExec({ stdout: "", stderr: "[Command cancelled via Ctrl+C]", exit_code: 130 });
    });

    await user.type(termInput, "sleep 30{enter}");
    const stopBtn = await screen.findByRole("button", { name: /Stop running command/i });
    await user.click(stopBtn);

    await waitFor(() => {
      expect(cancelSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/Command cancelled via Ctrl\+C/i)).toBeInTheDocument();
    });

    execSpy.mockRestore();
    cancelSpy.mockRestore();
  });

  it("exports and restores an encrypted vault backup with passphrase verification", async () => {
    const user = userEvent.setup();
    render(<App />);

    // First save a profile via FileZilla sample import so the vault has a site
    await user.click(screen.getByRole("button", { name: /Import FileZilla sitemanager\.xml/i }));
    await user.click(screen.getByRole("button", { name: "Load Sample XML" }));
    await user.click(screen.getByRole("button", { name: /Import Profiles/i }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Staging SFTP/i })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: /Encrypted Vault Backup/i }));
    expect(screen.getByRole("dialog", { name: /Encrypted Vault Backup/i })).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Encryption passphrase/i), "lemon-pass-2026");
    await user.click(screen.getByRole("button", { name: /Generate Encrypted Backup/i }));

    const outputBox = (await screen.findByLabelText(/Encrypted backup JSON/i)) as HTMLTextAreaElement;
    const exportedPayload = outputBox.value;
    expect(exportedPayload).toContain("lemonftp-vault-v1");

    // Switch to Restore tab and verify wrong passphrase is rejected
    await user.click(screen.getByRole("tab", { name: /Restore Backup/i }));
    const passInput = screen.getByLabelText(/Backup passphrase/i);
    await user.clear(passInput);
    await user.type(passInput, "wrong-pass-999");
    await user.click(screen.getByLabelText(/Encrypted vault JSON/i));
    await user.paste(exportedPayload);
    await user.click(screen.getByRole("button", { name: /Restore Vault/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/Wrong passphrase/i);
    });

    // Correct passphrase restores cleanly
    await user.clear(passInput);
    await user.type(passInput, "lemon-pass-2026");
    await user.click(screen.getByRole("button", { name: /Restore Vault/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/Restored 1 site profile\(s\) \(1 secret\(s\) stored in OS Keychain\)/i),
      ).toBeInTheDocument();
    });
  });

  it("supports S3, WebDAV, and SSH Agent options in Quickconnect and Site Manager", async () => {
    const user = userEvent.setup();
    render(<App />);

    const qcProtocol = screen.getByLabelText("Protocol");
    await user.selectOptions(qcProtocol, "s3");
    expect(screen.getByLabelText("Endpoint")).toBeInTheDocument();
    expect(screen.getByLabelText("Access Key")).toBeInTheDocument();
    expect(screen.getByLabelText("Port")).toHaveValue("443");

    await user.selectOptions(qcProtocol, "webdav");
    expect(screen.getByLabelText("WebDAV URL")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Open Site Manager/i }));
    const authSelect = screen.getByLabelText("Authentication");
    const agentOption = screen.getByRole("option", { name: /SSH Agent/i }) as HTMLOptionElement;
    expect(agentOption.disabled).toBe(false);
    await user.selectOptions(authSelect, "agent");
    expect(screen.queryByLabelText(/Password \(OS Keychain\)/i)).not.toBeInTheDocument();
  });

  it("enables Synchronized Browsing and prompts interactive Conflict Modal on Ask Every Time", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: /Try SFTP Sandbox/i }));
    await waitFor(() => {
      expect(screen.getByRole("dialog", { name: /Verify New SSH Host Key/i })).toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: /Trust and Connect/i }));
    await waitFor(() => {
      expect(screen.getByRole("option", { name: /nginx\.conf/i })).toBeInTheDocument();
    });

    // Toggle Synchronized Browsing on
    await user.click(screen.getByRole("button", { name: /Toggle synchronized browsing/i }));
    expect(screen.getByText(/Sync browsing/i)).toBeInTheDocument();

    // Switch Transfers tab to "Conflict: Ask every time"
    await user.click(screen.getByRole("tab", { name: /Transfers/i }));
    await user.selectOptions(screen.getByLabelText(/File conflict policy/i), "ask");

    // Upload local README.md which already exists on the remote server
    const readmeOptions = screen.getAllByRole("option", { name: /README\.md/i });
    await user.click(readmeOptions[0]);
    await user.click(screen.getByRole("button", { name: /Upload selected files/i }));

    // Conflict modal appears with Overwrite / Resume / Rename / Skip choices
    await waitFor(() => {
      expect(screen.getByRole("dialog", { name: /Target File Already Exists/i })).toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: "Overwrite" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: /Target File Already Exists/i })).not.toBeInTheDocument();
      expect(screen.getAllByText(/README\.md/i).length).toBeGreaterThan(0);
    });
  });

  it("configures BYOK AI Assistant and executes live remote file edit and move tools with approval", async () => {
    const user = userEvent.setup();
    render(<App />);

    // Connect SFTP sandbox first
    await user.click(screen.getByRole("button", { name: /Try SFTP Sandbox/i }));
    await waitFor(() => {
      expect(screen.getByRole("dialog", { name: /Verify New SSH Host Key/i })).toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: /Trust and Connect/i }));
    await waitFor(() => {
      expect(screen.getByRole("option", { name: /nginx\.conf/i })).toBeInTheDocument();
      expect(screen.getByRole("option", { name: /deploy\.sh/i })).toBeInTheDocument();
    });

    // Open AI Assistant via header toggle: lands cleanly on Chat showing "No AI configured"
    await user.click(screen.getByRole("button", { name: /Toggle AI Assistant/i }));
    expect(screen.getByRole("heading", { name: "AI Assistant" })).toBeInTheDocument();
    expect(screen.getByText("No AI configured")).toBeInTheDocument();
    expect(screen.queryByLabelText(/API Key \(OS Keychain\)/i)).not.toBeInTheDocument();

    // Open dedicated Settings view via the CTA button (no overlap with chat)
    await user.click(screen.getByRole("button", { name: /Open AI Settings/i }));
    expect(screen.getByRole("heading", { name: "AI Settings" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "OpenAI" })).toHaveClass("is-active");
    expect(screen.getByRole("button", { name: "Custom /v1" })).not.toHaveClass("is-active");

    await user.type(screen.getByLabelText(/API Key \(OS Keychain\)/i), "sk-byok-demo-key");
    await user.click(screen.getByRole("button", { name: "Save Settings" }));
    // Saving first BYOK key returns straight to Chat ready for prompting
    await waitFor(() => {
      expect(screen.getByLabelText(/Ask AI Assistant/i)).toBeInTheDocument();
    });

    // Simulate a realistic 3-step tool-calling LLM turn:
    // 1) Read nginx.conf (auto-runs) -> 2) Patch nginx.conf & move deploy.sh (prompts approval) -> 3) Final summary
    const aiSpy = vi
      .spyOn(backend, "aiChatTurn")
      .mockResolvedValueOnce({
        content: "Reading nginx.conf first.",
        tool_calls: [
          {
            id: "tc_read",
            name: "read_remote_file",
            arguments: { path: "/srv/lemonftp/nginx.conf" },
          },
        ],
        finish_reason: "tool_calls",
        model: "gpt-4.1-mini",
      })
      .mockResolvedValueOnce({
        content: "Updating listen port and moving deploy.sh into releases.",
        tool_calls: [
          {
            id: "tc_patch",
            name: "patch_remote_file",
            arguments: {
              path: "/srv/lemonftp/nginx.conf",
              find: "443 ssl",
              replace: "8443 ssl",
            },
          },
          {
            id: "tc_move",
            name: "move_remote",
            arguments: {
              from_path: "/srv/lemonftp/deploy.sh",
              to_path: "/srv/lemonftp/releases/deploy.sh",
            },
          },
          {
            id: "tc_del",
            name: "delete_remote",
            arguments: {
              path: "/srv/lemonftp/README.md",
              is_dir: false,
            },
          },
        ],
        finish_reason: "tool_calls",
        model: "gpt-4.1-mini",
      })
      .mockResolvedValueOnce({
        content: "Done: updated nginx.conf to 8443 ssl, moved deploy.sh to releases/, and skipped README.md deletion.",
        tool_calls: [],
        finish_reason: "stop",
        model: "gpt-4.1-mini",
      });

    const promptInput = screen.getByLabelText(/Ask AI Assistant/i);
    await user.type(promptInput, "Ganti port nginx.conf ke 8443 dan pindahkan deploy.sh ke releases{enter}");

    // Approval 1: patch_remote_file -> approve
    await waitFor(() => {
      expect(screen.getByText(/Confirm action: Patch remote file/i)).toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: "Run Action" }));

    // Approval 2: move_remote -> approve
    await waitFor(() => {
      expect(screen.getByText(/Confirm action: Move \/ rename remote item/i)).toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: "Run Action" }));

    // Approval 3: delete_remote -> reject so README.md remains safe
    await waitFor(() => {
      expect(screen.getByText(/Confirm action: Delete remote file/i)).toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: "Reject" }));

    // Final AI response appears and live Remote pane reflects changes
    await waitFor(() => {
      expect(screen.getByText(/updated nginx\.conf to 8443 ssl/i)).toBeInTheDocument();
    });
    expect(screen.queryByRole("option", { name: /deploy\.sh/i })).not.toBeInTheDocument();
    expect(screen.getAllByRole("option", { name: /README\.md/i }).length).toBeGreaterThanOrEqual(2);

    // Open nginx.conf in Code Editor to confirm the live edit was written to the server
    await user.click(screen.getByRole("option", { name: /nginx\.conf/i }));
    await user.click(screen.getByRole("button", { name: /Edit selected remote file/i }));
    const editor = await screen.findByLabelText(/Code editor for nginx\.conf/i);
    expect(editor).toHaveValue("server {\n  listen 8443 ssl;\n  root /srv/lemonftp/public;\n}\n");

    // Switching to a new Session 2 switches to a separate, clean AI chat for Session 2
    await user.click(screen.getByRole("button", { name: /New session tab/i }));
    await waitFor(() => {
      expect(screen.queryByText(/updated nginx\.conf to 8443 ssl/i)).not.toBeInTheDocument();
      expect(screen.getByText(/Session 2 \(Local only\)/i)).toBeInTheDocument();
    });

    // Switching back to sandbox.lemonftp.local restores Session 1's AI chat intact
    await user.click(screen.getByRole("tab", { name: /sandbox\.lemonftp\.local/i }));
    await waitFor(() => {
      expect(screen.getByText(/updated nginx\.conf to 8443 ssl/i)).toBeInTheDocument();
    });

    aiSpy.mockRestore();
  });

  it("renders AI Markdown headings, tables, lists, bold, italic, and code blocks cleanly", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: /Toggle AI Assistant/i }));
    await user.click(screen.getByRole("button", { name: /Open AI Settings/i }));
    await user.type(screen.getByLabelText(/API Key \(OS Keychain\)/i), "sk-md-test");
    await user.click(screen.getByRole("button", { name: "Save Settings" }));

    const mdReply = [
      "## Hasil Perbandingan",
      "",
      "Status: **tidak identik** (*perbedaan normal*) pada `.gitconfig`.",
      "",
      "| File | Status |",
      "|---|---|",
      "| .npmrc | newer_local |",
      "",
      "### Catatan",
      "- Cek `backup.dump` terlebih dahulu",
      "",
      "```bash",
      "ls -la /root",
      "```",
    ].join("\n");

    const aiSpy = vi.spyOn(backend, "aiChatTurn").mockResolvedValueOnce({
      content: mdReply,
      tool_calls: [],
      finish_reason: "stop",
      model: "gpt-4.1-mini",
    });

    const promptInput = await screen.findByLabelText(/Ask AI Assistant/i);
    await user.type(promptInput, "Bandingkan folder{enter}");

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Hasil Perbandingan" })).toBeInTheDocument();
    });
    expect(screen.getByRole("heading", { name: "Catatan" })).toBeInTheDocument();
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByText("newer_local")).toBeInTheDocument();
    expect(screen.getByText("tidak identik").tagName).toBe("STRONG");
    expect(screen.getByText("perbedaan normal").tagName).toBe("EM");
    expect(screen.getByText(".gitconfig").tagName).toBe("CODE");
    expect(screen.getByText("ls -la /root").tagName).toBe("PRE");

    aiSpy.mockRestore();
  });

  it("jumps Local and Remote panes to clicked file and folder paths from AI messages", async () => {
    const user = userEvent.setup();
    render(<App />);

    // Connect demo remote session (/srv/lemonftp)
    await user.click(screen.getByRole("button", { name: /Try SFTP Sandbox/i }));
    const trustBtn = screen.queryByRole("button", { name: /Trust and Connect/i });
    if (trustBtn) {
      await user.click(trustBtn);
    }
    await waitFor(() => {
      expect(screen.getByRole("option", { name: /nginx\.conf/i })).toBeInTheDocument();
    });

    // Open AI Assistant and configure BYOK
    await user.click(screen.getByRole("button", { name: /Toggle AI Assistant/i }));
    await user.click(screen.getByRole("button", { name: /Open AI Settings/i }));
    await user.type(screen.getByLabelText(/API Key \(OS Keychain\)/i), "sk-jump-test");
    await user.click(screen.getByRole("button", { name: "Save Settings" }));

    const aiReply = [
      "File release remote berada di `/srv/lemonftp/releases/v0.2.0.tar.gz`.",
      "Folder crate lokal ada di `C:\\workspace\\lemonftp\\crates`, dan manifest utama di `C:\\workspace\\lemonftp\\Cargo.toml`.",
    ].join("\n\n");

    const aiSpy = vi.spyOn(backend, "aiChatTurn").mockResolvedValueOnce({
      content: aiReply,
      tool_calls: [],
      finish_reason: "stop",
      model: "gpt-4.1-mini",
    });

    const promptInput = await screen.findByLabelText(/Ask AI Assistant/i);
    await user.type(promptInput, "Dimana file release dan Cargo.toml?{enter}");

    const remotePathBtn = await screen.findByRole("button", {
      name: "/srv/lemonftp/releases/v0.2.0.tar.gz",
    });
    const localFolderBtn = screen.getByRole("button", {
      name: "C:\\workspace\\lemonftp\\crates",
    });
    const localFileBtn = screen.getByRole("button", {
      name: "C:\\workspace\\lemonftp\\Cargo.toml",
    });

    // Click remote file path -> Remote pane enters /srv/lemonftp/releases and selects v0.2.0.tar.gz
    await user.click(remotePathBtn);
    await waitFor(() => {
      const releaseRow = screen.getByRole("option", { name: /v0\.2\.0\.tar\.gz/i });
      expect(releaseRow).toHaveAttribute("aria-selected", "true");
    });

    // Click local folder path -> Local pane opens crates/ showing lemon-vfs
    await user.click(localFolderBtn);
    await waitFor(() => {
      expect(screen.getByRole("option", { name: /lemon-vfs/i })).toBeInTheDocument();
    });

    // Click local file path -> Local pane jumps back to C:\workspace\lemonftp and highlights Cargo.toml
    await user.click(localFileBtn);
    await waitFor(() => {
      const cargoRow = screen.getByRole("option", { name: /Cargo\.toml/i });
      expect(cargoRow).toHaveAttribute("aria-selected", "true");
    });

    aiSpy.mockRestore();
  });
});
