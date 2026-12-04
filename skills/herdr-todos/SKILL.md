---
name: herdr-todos
description: Read and edit the user's Herdr Todos panel, the per-space todo list shown in the Herdr desktop app (herdr-app). Use when the user mentions their todos, todo list, task list or checklist, asks you to add, check off, reorder or remove todos, or to track or plan work "in my todos".
---

# Herdr Todos

The Herdr desktop app has a Todos panel with one list per space (workspace).
Each list is a Markdown file the panel follows live, so anything you write
shows up right away:

```
~/.config/herdr-app/todos/<space id>.md     (HERDR_APP_HOME overrides the folder)
```

## Use the helper

Prefer the bundled script (next to this file) over editing the file by hand.
It finds the space your terminal belongs to (through `HC_TERMINAL_ID` and
`herdr-app ls`), falling back to the active space:

```bash
node ~/.agents/skills/herdr-todos/todos.mjs list                  # numbered todos with sections
node ~/.agents/skills/herdr-todos/todos.mjs add "Write the tests"           # above the first section
node ~/.agents/skills/herdr-todos/todos.mjs add "Fix login" --section Bugs   # end of that section, created if needed
node ~/.agents/skills/herdr-todos/todos.mjs section "Later"
node ~/.agents/skills/herdr-todos/todos.mjs done 2 3              # undo 2 to uncheck
node ~/.agents/skills/herdr-todos/todos.mjs edit 1 "New text"
node ~/.agents/skills/herdr-todos/todos.mjs remove 4
node ~/.agents/skills/herdr-todos/todos.mjs spaces                # ids and names of all spaces
node ~/.agents/skills/herdr-todos/todos.mjs path
```

Add `--space <id or name>` to target another space. Numbers count todos only
(not section headers) and come from the latest `list` output; run `list`
again after a change before using numbers again.

## File format

If you edit the file directly, keep this format and write the whole file at once:

```markdown
# Space name (folder)

- [ ] An open todo
- [x] A finished todo

## Section header
- [ ] A todo in that section
```

The first `# ` line is the title and isn't shown. `## ` lines are section
headers. Every other non-empty line is a todo.

## Etiquette

The list belongs to the user. Add, check off or edit items when asked or when
it clearly helps (for example ticking off a todo you just finished). Don't
reorganize, reword or delete the user's items unless asked.
