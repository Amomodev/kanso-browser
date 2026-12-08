# Kanso Browser

A sober, Zen Browser-inspired desktop web browser built with **Electron**, **React**, and **TypeScript**.

## Highlights
- **Zen Vertical Sidebar & Workspaces**: Collapsible/compact sidebar, pinned Essentials, Tab Groups, and side-by-side **Split View** (`Ctrl+Alt+S`).
- **MRU Tab Switching & Ergonomic Shortcuts**: `Ctrl+Tab` switches to your last visited tab (like `Alt+Tab`), `Alt+A` / `Alt+Z` + 2-finger touchpad swipe navigate back/forward effortlessly on laptops, `Ctrl+T` focuses search immediately, and `Ctrl+E` / `Ctrl+L` focuses & selects the URL.
- **Built-in PDF & File Viewer**: Opens PDFs, images, HTML, media, and text files directly in browser tabs (`Ctrl+O`, drag-and-drop, or web PDF links).
- **Encrypted Password Manager**: Local AES-256-GCM vault (`scrypt` + optional Windows DPAPI auto-unlock) with in-page autofill dropdown, password generator, and CSV import/export.
- **Chrome Extensions Support**: Install directly from the Chrome Web Store, `.crx`/`.zip` archives, or unpacked folders.
- **Built-in Ad, Tracker & YouTube Ad Blocker**: Network + player-level ad filtering.
- **Memory Saver & Media Tools**: Auto/manual tab hibernation, Picture-in-Picture video, and `Ctrl+Shift+S` instant page screenshots.
- **Automatic Updates**: Supports **GitHub Releases** auto-updates (`electron-updater` + GitHub Actions) as well as private LAN sync (`perso` / `parents`).

## Development & Packaging

```bash
npm install
npm run dev        # Build & run locally
npm run dist:win   # Package Windows NSIS installer & unpacked executable in release/
```

## Publishing an Automatic GitHub Update

Pushing a version tag (`v*`) triggers [`.github/workflows/release.yml`](.github/workflows/release.yml), which automatically builds the Windows installer + `latest.yml` on GitHub Actions and publishes a GitHub Release:

```bash
npm run release:github         # Bumps patch version (e.g. 1.0.0 -> 1.0.1), tags, and pushes
npm run release:github minor   # Bumps minor version
```
