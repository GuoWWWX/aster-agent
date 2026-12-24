---
name: terminal-use
description: Use a requested visible persistent terminal, interactive command or reusable SSH shell; recover PTY IDs and read incremental output safely.
---

# Side terminals

Ordinary finite commands/builds/tests use run_command. terminal_control is a persistent PTY, not a batch-command substitute. Default to presentation=inline for persistent interactive work (expand create detail for direct input). Use sidebar only when the user requests it or inline is unavailable after explaining the switch. Both modes reuse the same ID for subsequent write/read/list/close calls and persist across turns until closed or app exit. Reuse a returned terminalId; list only when the ID/context is unknown. User-created tabs are not automatically owned by this conversation.

| action | fields | result / next step |
| --- | --- | --- |
| create | optional name and presentation=inline or sidebar | terminalId and resolvedName; terminal is rendered in the chosen surface |
| list | none | owned live IDs and local/SSH context |
| write | terminalId, command; optional afterCursor, expectedContext, yieldTimeMs | command delivery and output settled within yieldTimeMs; omit afterCursor to read from the cursor before this write |
| read | terminalId, afterCursor=previous nextCursor; optional maxChars | only new output and nextCursor |
| close | terminalId | closes PTY and tab |

A successful write confirms delivery, NOT completion. Verify completion from command output or the prompt before reporting success.

Omit unrelated fields; null is also accepted. write appends Enter, defaults yieldTimeMs to 1500ms (capped at 8000ms), and returns early once new output stays quiet for 450ms. Pass yieldTimeMs=3000-8000 for slower remote commands (e.g. sampling, systemctl, package queries) to avoid extra empty read calls. Read when fresh output is needed; avoid empty polling loops. Never rerun a command for its output. Keep persistent terminals (especially SSH/Telnet/serial/REPL) alive after finishing a task so subsequent turns can reuse or reconnect them; only call close when the user asks to disconnect or the session is permanently broken. Reuse the actual resolvedName and ID rather than guessing. Users can click any active terminal in the top-right background panel to attach an interactive xterm view and take over typing at any time.

## SSH

When the user asks for the side terminal or SSH, use terminal_control rather than run_command or desktop control. Choose the requested or already established remote protocol; when troubleshooting an authorized host with an unknown management protocol, check the relevant SSH endpoint (normally TCP 22) as well as other indicated endpoints before concluding there is no shell. A failure to create the visible tab is not an SSH network or authentication failure. Report it and recover the terminal first; never switch tools silently.

Start an interactive `ssh [options] user@host` without a trailing remote command; complete authentication, then read until terminalContext.kind is ssh_connected. Keep the original options such as `-p`, `-i`, `-J` and `-l` when reconnecting. Do not put passwords in `ssh://` URLs, and do not send SSH commands that contain line breaks. For every later remote command pass expectedContext=ssh. The tool refuses delivery after disconnection; do not remove the guard to retry locally. A one-shot `ssh host command` returns to local and is not a reusable remote session. When SSH requests a password, passphrase, host-key confirmation or MFA and the user has provided the value or asked you to proceed, send it via write after seeing the prompt; if credentials were not provided, ask the user to provide them or enter them directly in the terminal. Do not call remote commands until connected.
