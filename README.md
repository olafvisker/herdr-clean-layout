# Herdr Clean

A minimal, dark layout for [Herdr](https://herdr.dev). Panes fill the whole window, with thin dividers instead of cards, and the chrome stays out of your way.

![Herdr Clean](docs/preview.png)

## What's in it

- **Dark theme** (`clean-dark`): near-black sidebar and tab bar, slightly lighter panes, soft grey text instead of pure white.
- **Edge-to-edge panes**: no padding, no rounded corners, 1px dividers between split panes. The focused pane is marked by a lighter header, not an outline.
- **Collapsible sidebar**: drag it no narrower than 177px, or collapse it with the button to an icon-only rail. The logo turns into the expand button on hover, spaces show as colored tiles, and agents show their program icon with a status badge.
- **Agent creatures**: every agent gets its own little one-eyed creature instead of a program icon, in the sidebar and in its pane header. Shape and color are picked from its address, so it keeps its look. Now and then it blinks or glances around.
- **Right-click** in a terminal copies the selection or pastes, with no menu (`my-menu`).
- **Add agent** button next to the + starts the last agent you opened.
- **Mouse shortcuts**
  - Middle-click a **tab** to close it.
  - Middle-click a **pane header** to close that pane.
  - Middle-click a **space** to close it (asks first).
  - Middle-click an **agent** in the sidebar to close its pane.
  - Left-click the **+** after the last tab for a new terminal, right-click it for the full menu.
- **Ctrl+W** closes the current pane (and its tab, once it's the last pane). This takes Ctrl+W from terminal programs (readline's delete-word); Ctrl+Backspace still deletes a word.
- **Todos panel** (`my-todos`, the checklist button in the top bar): a todo list per space that types like a text editor. The button shows how many todos are still open.
  - Click the empty space or **+** to add a todo. **Enter** starts a new one (or splits the line at the cursor), **Backspace** at the start of a line joins it to the one above, and **↑/↓** move between lines.
  - **Ctrl+Enter** or the checkbox checks it off, **Alt+↑/↓** or the grip moves it, **Ctrl+Shift+K** or **×** removes it, and **Clear done** removes everything that's checked.
  - Each space's list is a plain Markdown file, `~/.config/herdr-app/todos/<space id>.md`, with lines like `- [ ] task` and `- [x] done`. The first line names the space and its folder. Edit it with anything, including your agents (`herdr-app ls` shows the space ids). The panel picks up changes right away.
- **Tooltips with hotkeys** on every icon button.
- **Settings and Add machine** live in the top bar next to the window buttons. The window close button turns red on hover.
- No status bar, and a bit of breathing room between the items in the spaces and agents lists.

## Install

Herdr's interface is just files, so installing is copying folders.

1. Copy the contents of this repo into your Herdr config folder:
   - Windows: `%USERPROFILE%\.config\herdr-app`
   - macOS / Linux: `~/.config/herdr-app`

   You should end up with `layouts/Clean.json`, `themes/clean-dark.json` and the `mods/my-*` folders next to your existing files. Nothing is overwritten unless you already have files with those names.
2. Merge `keys.json` into your own (it binds `ctrl-w` to `pane.close`).
3. Switch to it: press `Ctrl+Shift+L` to cycle layouts, or pick **Clean** in Settings.

Herdr applies changes live, so no restart is needed.

## Notes

- It builds on Herdr's own mods (`new-menu`, `menu`, ...), so those still need to be there. They ship with Herdr.
- The `my-*` mods are copies of Herdr's `tabs`, `pane`, `spaces`, `agents`, `workspace-chrome`, `files` and `changes` mods with the changes above (`my-todos` is new). Herdr never updates cloned mods, so they won't pick up upstream changes.
- Made and tested on Herdr 0.1.18 (Windows). It uses only documented features, but other platforms are untested.
- Want a different look? Edit the colors in `themes/clean-dark.json`.
