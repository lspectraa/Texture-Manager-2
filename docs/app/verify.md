# Verify changes

When UI or runtime behavior changed, check the running app. Do not finish from a code read alone. Verify once at the end of the change, not after every edit. Skip when the change has no runtime effect (docs, CI config).

## What to run

| Change | Verify with |
| --- | --- |
| Frontend logic with existing Vitest | `npm test` |
| Type / build break risk | `npm run build` |
| Rust core | `cargo test` in `src-tauri/` |
| Desktop UI / Tauri commands | `npm run tauri dev`, then exercise the tool path |
| Mobile shell layout only | `npm run dev` + `?shell=mobile` (no Tauri invokes) |
| Android device path | `npm run android:dev` when SDK/emulator available |

## Workspace browser tooling

This project’s Cursor rules prefer **IronBee DevTools** (browser + node MCP) for driving a real browser when those servers are enabled. Backend IronBee is off here.

- Frontend-only shell: Vite at `http://localhost:1420`.
- Full tool runs need the Tauri window (`npm run tauri dev`) — browser-only cannot invoke Rust commands.
- Docs-only or CI-config-only changes need no app verification.

## Pass criteria

Exercise the changed path (click/fill/run, not only open the screen). Check console/errors for unexpected failures. On a major change, use [[definition-of-done]]. Stop anything this session started when finished ([[stop-what-you-start]]).

## Release smoke test (manual, before tagging)

Run this on real Windows, macOS, and Linux machines before pushing a `v*` tag, and after any dependency bump that touches the runtime or networking crates (`tauri-runtime-wry`, `wry`, `tao`, `hyper-util`, `reqwest`, `system-configuration`, `windows-registry`). An agent on a Linux box cannot run the Windows or macOS parts; record who ran it and on which OS versions.

### Window paints and survives resize / minimize (Windows, macOS, Linux)

`tauri-runtime-wry` 2.14 dropped `softbuffer`, so check the window itself on every desktop OS.

- [ ] `npm run tauri dev`: the first frame paints the app (no blank, white, black, or transparent window), on each OS.
- [ ] Drag-resize the window larger and smaller, and maximize / restore: content repaints at every size with no stale or transparent regions.
- [ ] Minimize, then restore: the window comes back painted, without needing a resize or a mouse move.
- [ ] Open one tool page and run a small operation (for example Splitter on a sample pack); the preview and the output both render.
- [ ] Linux: repeat on the session type you ship for (X11 and/or Wayland).

### Updater behind a system proxy (Windows, macOS)

The desktop updater uses reqwest with `tauri-plugin-updater`'s default `system-proxy` feature. hyper-util reads the OS proxy settings (`windows-registry` on Windows, `system-configuration` on macOS). On Windows it reads the per-user WinINet settings under `HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings`; `netsh winhttp set proxy` sets the separate WinHTTP proxy, which it does not read.

- [ ] Windows: set a proxy in Settings → Network & internet → Proxy (or Internet Options → LAN settings), including a per-scheme value such as `http=proxy:8080;https=proxy:8080`. Run the in-app update check; the proxy log shows the request to the updater endpoint and the app reports the result (no hang, no TLS error).
- [ ] Windows: add the updater host to the bypass list (`ProxyOverride`) and check again; the request goes direct.
- [ ] macOS: set an HTTP and HTTPS proxy in System Settings → Network → Details → Proxies. Run the in-app update check; it goes through the proxy and reports the result.
- [ ] Windows and macOS: turn the proxy off; the update check still works.
