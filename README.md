# power-watch

Plugins update. What they can do updates with them. power-watch is a Claude Code mod that tells you when an installed plugin **gains or changes a power** between two versions.

```
power-watch: some-plugin@some-marketplace gained or changed powers
  + mod call: $.http.fetch
  + network host: example.com
  Disable: claude plugin disable some-plugin@some-marketplace
Accept: /power-watch ok
```

## How it works

1. On its first run it records what each installed plugin can do, and raises no alert.
2. At each session start it re-checks, in the background, only the plugins whose recorded version, update date or source folder changed.
3. When something was added or changed, a band above the prompt says so. It stays until you run `/power-watch ok`. Removals are silent.
4. A plugin it cannot analyze is listed as such, keeps its previous record, and is retried at the next start.

| Command | Does |
| --- | --- |
| `/power-watch` | Lists every pending change |
| `/power-watch ok` | Accepts them as the new reference |

## What counts as a power

- For mods: hooked events and their filters, API calls, environment variables read or written, network hosts, changes made to the mods API, and WebAssembly files. This comes from `claude plugin validate`, which reads the code without running it.
- For any plugin: settings hooks (grouped by event and matcher) and MCP servers.

## What it does not do

- **It is not a security boundary.** Another mod can interfere with it. It never says a plugin is safe or dangerous.
- It does not block or disable anything. An update may already be loaded when you see the alert.
- It does not judge what was installed before the first record, nor a plugin you install later: that is recorded silently.
- It misses a change that leaves the declared powers identical, for example an edited script behind an unchanged hook command, or a different file path or shell command inside a mod.
- It misses an edit that moves neither the version, the update date nor the source folder.
- It does not watch skills, agents, commands, LSP servers, monitors or `bin/` files.
- A new Claude Code release may report powers differently, which can surface as new entries at a plugin's next update.

For plugins whose name Claude Code's validator rejects as reserved (such as names starting with `claude-`), hooks are read from the plugin's own hook files. Hooks declared only in a marketplace entry are not seen for those.

## What power-watch itself can do

You should check this too: run `claude plugin validate` on this folder.

| Power | Why |
| --- | --- |
| Runs programs (`$.process.run`) | Only `claude plugin list` and `claude plugin validate` |
| Reads files (`$.fs.read`, `$.fs.exists`) | Each installed plugin's manifest and hook files |
| Reads `CLAUDE_CODE_EXECPATH` | To find the `claude` program, else it uses the one on your PATH |
| Stores data (`$.store`, `$.state`) | The records and the pending alerts |
| Registers a command and a scheduled task | `/power-watch` and the background check |
| Draws in the interface | The band and a toast |

It makes no network request of its own.

**Secrets:** MCP server arguments, headers and environment values are not stored. Only a short fingerprint of them is, to detect changes; it is not a cryptographic hash. Hook commands and MCP command names are shown and stored in shortened form, with a best-effort mask on text that looks like a credential.

## Install

At the prompt of a terminal session:

```
/plugin install power-watch --marketplace Munkkkk/power-watch
```

From a shell:

```
claude plugin install power-watch --marketplace Munkkkk/power-watch
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins, Add marketplace with `Munkkkk/power-watch`, then Add plugin.

Early release: mods are new and their API may change. Tested on Windows only. The band has been tested against the test engine, not yet checked by eye.

## Develop

```
claude plugin test .
claude plugin validate .
```

## License

MIT
