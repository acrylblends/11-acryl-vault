# ACRYL Vault desktop app

**Download, open, choose a master password.** ACRYL Vault is your own password vault and agent broker in one installer for macOS, Windows and Linux. Your items are encrypted on your computer with the same formats as the Bitwarden apps; agents use credentials through the local broker without ever seeing a raw key.

## Download

Ready-to-install apps from the latest [GitHub release](https://github.com/acrylblends/11-acryl-vault/releases/latest):

| OS | CPU | Installer |
|---|---|---|
| macOS | Apple Silicon | [ACRYL-Vault-mac-arm64.dmg](https://github.com/acrylblends/11-acryl-vault/releases/latest/download/ACRYL-Vault-mac-arm64.dmg) |
| macOS | Intel | [ACRYL-Vault-mac-x64.dmg](https://github.com/acrylblends/11-acryl-vault/releases/latest/download/ACRYL-Vault-mac-x64.dmg) |
| Windows | x64 | [ACRYL-Vault-win-x64.exe](https://github.com/acrylblends/11-acryl-vault/releases/latest/download/ACRYL-Vault-win-x64.exe) |
| Linux (Debian, Ubuntu) | x64 | [ACRYL-Vault-linux-x64.deb](https://github.com/acrylblends/11-acryl-vault/releases/latest/download/ACRYL-Vault-linux-x64.deb) |
| Linux (portable) | x64 | [ACRYL-Vault-linux-x64.tar.gz](https://github.com/acrylblends/11-acryl-vault/releases/latest/download/ACRYL-Vault-linux-x64.tar.gz) |

No Node, npm, terminal, port number, certificate or flag is needed. Open the app, choose your master password on the **Create your vault** screen, and your vault and broker are running on this computer. The app lives in your tray / menu bar with **Open vault**, **Lock**, **Copy server URL for Bitwarden apps**, **Start at login** and **Quit**. Your data stays in the OS app-data folder (`~/Library/Application Support/ACRYL Vault`, `%APPDATA%\ACRYL Vault`, or `~/.config/ACRYL Vault`).

First start of an unsigned build: macOS may ask you to right-click > Open once; Windows SmartScreen may ask More info > Run anyway. The app updates itself from this repository's Latest release.

## Set up with an AI agent

Copy this prompt into Claude Code, DeepSeek or another agent. It installs ACRYL Vault for you, opens the browser so you choose your master password, and connects itself.

<!-- agent-setup-prompt:start -->
```text
Set up ACRYL Vault for me. Read https://acryl.dev/acrylmicrovmts/install.md and follow it for this computer: download the ACRYL Vault installer for my operating system and CPU, install and start it, and open the browser at the "Create your vault" page so I can choose my master password. After I have created the vault, connect yourself as an agent named "desktop-agent" with the scope the guide lists for a fresh vault, verify the MCP connection, and tell me the one-line MCP command. Do not ask me to run terminal commands, install Node, or paste any key; never print or store my master password.
```
<!-- agent-setup-prompt:end -->

The machine-readable install guide is in [docs/install.md](docs/install.md) and [docs/llms.txt](docs/llms.txt), served at <https://acryl.dev/acrylmicrovmts/install.md> and <https://acryl.dev/acrylmicrovmts/llms.txt>.

## What is inside

- Our zero-knowledge web client, sign-in, **Create your vault** on first run with no setup code, Items, Agents, Activity and Settings.
- The vault server and the credential broker as local child processes on `127.0.0.1` only, carried by the app's own Electron Node runtime.
- ACRYL microVM isolation where the computer supports it: macOS Apple Silicon and Linux with `/dev/kvm` accessible run the vault and broker inside one local microVM, with its loopback ports published to this computer only. Native Windows and Intel Macs run the same services as ordinary local processes and say the plain reason in Settings.
- Bitwarden compatibility: the local HTTPS URL works with Bitwarden desktop and the Bitwarden CLI on the same machine; Settings shows the URL, a copy button and the three illustrated steps.
- An MCP server for agents (`--mcp`), reachable from the one line shown when an agent is connected; a fresh desktop vault offers the built-in `vault-status` scope so an agent can connect on first run.
- Auto-update from this repository's GitHub Latest release, start at login, and a tray menu.

## How it is built

This is a public Blend repository on the ACRYL Blends desktop frame: the Electron window security settings, single-instance lock, startup log and GitHub release updater come from the Blends desktop shell (`plugins/desktop-shell`), carried as this app's own copy and extended with the local service supervisor, tray, start-at-login and local CA trust. It is packed with `acrylblends pack` and released by the standard `acrylblends release-workflow` workflow. The engine is [acrylmicrovmts](https://github.com/acryldev/acrylmicrovmts), the same package used by server installs.

## Development

The app needs Node 22.19+ and npm. `npm install` fetches the pinned engine tarball in `vendor/`; `npm test` checks the local pieces; `npm run check` runs the repository checks. Packaging on each OS uses `npx @acryldev/blends@1.7.45 pack --from . --product "ACRYL Vault"` (the release workflow does it on GitHub runners for macOS arm64/x64, Windows x64 and Linux x64).

MIT licence. Engine and protocol: [acryldev/acrylmicrovmts](https://github.com/acryldev/acrylmicrovmts).
