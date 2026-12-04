import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, ScrollHandle, Scrollbar } from "gpui-base";
import { theme, settings, spaces, run, appHome, readTextFile, writeTextFile, watchFolder, checking } from "herdr";

// A todo list that types like a text editor. It lives in a plain Markdown file
// (`- [ ] task` / `- [x] task`, `## Section`), so agents and editors can change
// it too; the panel follows edits to the file live.
const ROW = 30;
const icon = (name) => svg(`mods/my-todos/${name}.svg`);
const TASK = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\](?:\s+(.*))?$/;
const BULLET = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/;
const HEADING = /^\s*(#{1,6})(?:\s+(.*))?$/;

// Every non-empty line is a todo and every heading a section, except a
// level-1 heading on the first line: that's the file's title.
function parse(text) {
  const items = [];
  let first = true;
  for (const line of (text ?? "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const heading = HEADING.exec(line);
    if (heading) {
      if (heading[2]?.trim() && !(first && heading[1].length === 1)) items.push({ section: true, done: false, text: heading[2].trim() });
      first = false;
      continue;
    }
    first = false;
    const task = TASK.exec(line);
    if (task) { items.push({ section: false, done: task[1] !== " ", text: (task[2] ?? "").trim() }); continue; }
    const bullet = BULLET.exec(line);
    items.push({ section: false, done: false, text: (bullet ? bullet[1] : line).trim() });
  }
  return items;
}

function serialize(items, title) {
  const lines = [];
  for (const item of items) {
    const text = item.text.trim();
    if (!text) continue;
    if (item.section) { if (lines.length) lines.push(""); lines.push(`## ${text}`); }
    else lines.push(`- [${item.done ? "x" : " "}] ${text}`);
  }
  return lines.length ? `${title ? `# ${title}\n\n` : ""}${lines.join("\n")}\n` : "";
}

// One list per space: ~/.config/herdr-app/todos/<space id>.md
export default class Todos extends View {
  init(_props, cx) {
    this.items = [];
    this.seq = 0;
    this.home = appHome().replace(/\\/g, "/");
    this.list = null; // {space, path, title, disk}; disk is the file's text as last read or written
    this.focusedId = null;
    this.hoverId = null;
    this.drag = null;
    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    if (checking()) return;
    this.watch(cx);
  }

  async close() {
    this.watching?.cancel();
    await this.flush();
  }

  // Writes the shown list now if an edit is still waiting for its save.
  flush() {
    const list = this.list;
    if (!this.dirty || !list || checking()) return Promise.resolve();
    this.dirty = false;
    const text = serialize(this.snapshot(), list.title);
    if (text === list.disk) return Promise.resolve();
    return writeTextFile(list.path, text, list.disk ?? null).then(() => { list.disk = text; }, () => {});
  }

  // Shows the active space's list, saving the one before it.
  sync(cx) {
    const space = spaces().find(s => s.active);
    if (!space) return;
    const title = `${space.name || space.id}${space.folder ? ` (${space.folder.replace(/\\/g, "/")})` : ""}`;
    if (this.list?.space === space.id) { this.list.title = title; return; }
    this.flush();
    for (const item of this.items) item.state.release();
    this.items = [];
    this.focusedId = this.hoverId = this.drag = null;
    this.error = null;
    this.list = { space: space.id, path: `${this.home}/todos/${space.id}.md`, title, disk: undefined };
    this.load(cx);
  }

  // Empty rows exist only while typing: drop them once the cursor has gone elsewhere.
  prune(cx) {
    cx.spawn(async (cx) => {
      await cx.sleep(50);
      if (this.inside) return;
      const before = this.items.length;
      for (let i = this.items.length - 1; i >= 0; i--)
        if (this.items[i].id !== this.focusedId && !this.items[i].state.value().trim()) this.remove(i);
      if (this.items.length !== before) { this.save(cx); cx.notify(); }
    });
  }

  snapshot() { return this.items.map(i => ({ section: i.section, done: i.done, text: i.state.value() })); }

  makeItem(text, done = false, section = false) {
    const state = InputState.new({ value: text, placeholder: "New todo" });
    const item = { id: ++this.seq, done: section ? false : done, section, state };
    state.on("focus", (_e, cx) => { this.focusedId = item.id; cx.notify(); });
    state.on("blur", (_e, cx) => {
      if (this.focusedId === item.id) this.focusedId = null;
      // A click inside the panel lands somewhere that may refocus a row: tidy up only when leaving it.
      if (!this.inside) this.prune(cx);
      cx.notify();
    });
    state.on("change", (_e, cx) => {
      // Typing "# " at the start of a todo makes it a section, as in Markdown.
      const value = state.value(), mark = /^#{1,6} /.exec(value);
      // A header with all its text deleted is a plain (empty) line again.
      if (item.section && !value) { item.section = false; cx.notify(); }
      if (mark && !item.section) {
        const at = Math.max(0, state.selected_range().start - mark[0].length);
        item.section = true;
        item.done = false;
        state.set_value(value.slice(mark[0].length));
        state.set_selected_range({ start: at, end: at });
        cx.notify();
      }
      this.save(cx);
    });
    state.on("submit", (e, cx) => this.enter(item, Boolean(e?.secondary), cx));
    return item;
  }

  // Enter can reach both the Input's submit and the root key handler; act once.
  enter(item, secondary, cx) {
    const now = Date.now();
    if (now - (this.enterAt ?? 0) < 60) return;
    this.enterAt = now;
    const i = this.index(item.id);
    if (i < 0) return;
    if (secondary) { if (!item.section) item.done = !item.done; }
    else {
      const text = item.state.value(), sel = item.state.selected_range();
      // At the start of a row, open one above and keep the row (and its check) intact.
      if (sel.start === sel.end && sel.start === 0 && text) { this.insert(i); this.focusAt(i + 1, 0); }
      else {
        item.state.set_value(text.slice(0, sel.start));
        this.insert(i + 1, text.slice(sel.end));
        this.focusAt(i + 1, 0);
      }
    }
    this.save(cx);
    cx.notify();
  }

  // Takes a list from the file, keeping the rows (and the one being typed in) that didn't change.
  apply(parsed) {
    const pool = [...this.items];
    const focused = this.items.find(i => i.id === this.focusedId);
    const next = parsed.map((p, i) => {
      const at = pool[i]?.state.value() === p.text ? i : pool.findIndex(o => o?.state.value() === p.text);
      if (at < 0) return this.makeItem(p.text, p.done, p.section);
      const item = pool[at];
      pool[at] = null;
      item.done = p.done;
      item.section = p.section;
      return item;
    });
    // A fresh empty row isn't in the file yet: keep it where it was.
    if (focused && pool.includes(focused) && !focused.state.value().trim()) {
      pool[pool.indexOf(focused)] = null;
      next.splice(Math.min(this.items.indexOf(focused), next.length), 0, focused);
    }
    for (const o of pool) o?.state.release();
    this.items = next;
  }

  load(cx) {
    const list = this.list;
    if (!list) return;
    cx.spawn(async (cx) => {
      let text;
      try { text = await readTextFile(list.path); }
      catch (e) { if (this.list === list) { this.error = `Cannot read ${list.path}: ${e}`; cx.notify(); } return; }
      // A local edit on its way to the file wins; the save merges what changed meanwhile.
      if (this.list !== list || this.dirty || this.saving || text === list.disk) return;
      list.disk = text;
      this.error = null;
      this.apply(parse(text));
      cx.notify();
    });
  }

  watch(cx) {
    const dir = this.home;
    cx.spawn(async (cx) => {
      for (;;) {
        let paths;
        try {
          this.watching = watchFolder(dir);
          paths = await this.watching;
        } catch {
          await cx.sleep(3000); // Out of watches: poll instead.
          this.load(cx);
          continue;
        }
        const norm = (p) => p.replace(/\\/g, "/").replace(/\/$/, "").toLowerCase();
        const mine = this.list && norm(this.list.path);
        if (paths.some(p => norm(p) === mine || norm(p) === norm(`${dir}/todos`) || norm(p) === norm(dir))) this.load(cx);
      }
    });
  }

  save(cx, delay = 250) {
    if (checking()) return;
    this.dirty = true;
    this.saveAt = Date.now() + delay;
    if (this.saving) return;
    this.saving = true;
    cx.spawn(async (cx) => {
      try {
        while (this.dirty) {
          const wait = this.saveAt - Date.now();
          if (wait > 0) { await cx.sleep(wait); continue; }
          const list = this.list;
          if (!list) break;
          this.dirty = false;
          const text = serialize(this.snapshot(), list.title);
          if (text === list.disk) continue;
          try {
            await writeTextFile(list.path, text, list.disk ?? null);
            list.disk = text;
          } catch {
            // Someone else (an agent) changed the file since it was read: keep their new todos.
            const now = await readTextFile(list.path).catch(() => null);
            if (this.list !== list) continue;
            const before = new Set(parse(list.disk).map(i => i.text));
            const mine = new Set(this.snapshot().map(i => i.text));
            for (const p of parse(now)) if (!before.has(p.text) && !mine.has(p.text)) this.items.push(this.makeItem(p.text, p.done, p.section));
            const merged = serialize(this.snapshot(), list.title);
            try { await writeTextFile(list.path, merged, now); list.disk = merged; this.error = null; }
            catch (e) { this.error = `Cannot save ${list.path}: ${e}`; }
            cx.notify();
          }
        }
      } finally { this.saving = false; }
    });
  }

  index(id) { return this.items.findIndex(i => i.id === id); }

  insert(at, text = "", done = false) {
    const item = this.makeItem(text, done);
    this.items.splice(at, 0, item);
    return item;
  }

  remove(i) {
    const [item] = this.items.splice(i, 1);
    if (this.focusedId === item?.id) this.focusedId = null;
    item?.state.release();
  }

  move(from, to) {
    if (to < 0 || to >= this.items.length || from === to) return false;
    const [item] = this.items.splice(from, 1);
    this.items.splice(to, 0, item);
    return true;
  }

  // Puts the cursor in row i at pos (a number, clamped, or the end).
  focusAt(i, pos) {
    const item = this.items[i];
    if (!item) return;
    const len = item.state.value().length, at = typeof pos === "number" ? Math.min(pos, len) : len;
    item.state.focus();
    item.state.set_selected_range({ start: at, end: at });
    this.scroll.scroll_to_item(i);
  }

  addAtEnd(cx) {
    const last = this.items.length - 1;
    if (last >= 0 && !this.items[last].state.value().trim()) this.focusAt(last);
    else { this.insert(last + 1); this.focusAt(last + 1); }
    cx.notify();
  }

  toggle(item, cx) { if (item.section) return; item.done = !item.done; this.save(cx, 0); cx.notify(); }

  clearDone(cx) {
    for (let i = this.items.length - 1; i >= 0; i--) if (this.items[i].done && !this.items[i].section) this.remove(i);
    this.save(cx, 0);
    cx.notify();
  }

  key(e, cx) {
    const i = this.index(this.focusedId);
    if (i < 0) return;
    const item = this.items[i], text = item.state.value(), sel = item.state.selected_range();
    const caret = sel.start === sel.end;
    switch (e.keystroke) {
      case "enter": case "ctrl-enter": case "cmd-enter":
        this.enter(item, e.keystroke !== "enter", cx);
        cx.stop_propagation();
        return;
      case "backspace": {
        if (!caret || sel.start > 0) return;
        // At the start of a section, Backspace makes it a todo again.
        if (item.section) { item.section = false; break; }
        if (i === 0) {
          if (text || this.items.length === 1) return;
          this.remove(0); this.focusAt(0, 0); break;
        }
        const prev = this.items[i - 1], at = prev.state.value().length;
        if (text) prev.state.set_value(prev.state.value() + text);
        this.remove(i);
        this.focusAt(i - 1, at);
        break;
      }
      case "delete": {
        if (!caret || sel.end < text.length || i + 1 >= this.items.length) return;
        item.state.set_value(text + this.items[i + 1].state.value());
        this.remove(i + 1);
        this.focusAt(i, text.length);
        break;
      }
      case "up": if (i === 0) return; this.focusAt(i - 1, sel.start); break;
      case "down": if (i + 1 >= this.items.length) return; this.focusAt(i + 1, sel.start); break;
      case "alt-up": case "alt-down": {
        const to = e.keystroke === "alt-up" ? i - 1 : i + 1;
        if (this.move(i, to)) this.focusAt(to, sel.start);
        break;
      }
      case "ctrl-shift-k": case "cmd-shift-k": {
        this.remove(i);
        if (this.items.length) this.focusAt(Math.min(i, this.items.length - 1), sel.start);
        else this.handle.focus();
        break;
      }
      case "escape": item.state.blur(); this.handle.focus(); break;
      default: return;
    }
    cx.stop_propagation();
    this.save(cx);
    cx.notify();
  }

  // Dragging a row's grip moves it live, one row per row-height of pointer travel.
  dragMove(e, cx) {
    if (!this.drag) return;
    if (e.pressed_button !== "left") { this.dragEnd(cx); return; }
    const rowPx = ROW * (settings().zoom || 1);
    let i = this.index(this.drag.id), moved = false;
    while (e.position.y - this.drag.y > rowPx / 2 && this.move(i, i + 1)) { i++; this.drag.y += rowPx; moved = true; }
    while (e.position.y - this.drag.y < -rowPx / 2 && this.move(i, i - 1)) { i--; this.drag.y -= rowPx; moved = true; }
    if (moved) cx.notify();
  }

  dragEnd(cx) {
    if (!this.drag) return;
    this.drag = null;
    this.save(cx, 0);
    cx.notify();
  }

  row(item, t) {
    const focused = item.id === this.focusedId, dragging = this.drag?.id === item.id;
    const shown = dragging || (!this.drag && item.id === this.hoverId);
    const hidden = "#00000000";
    const stop = (_e, cx) => cx.stop_propagation();
    return h_flex().id(`todo-${item.id}`).h(ROW).flex_none().pl(2).pr(6).gap(6).items_center().rounded(6)
      .when(dragging, el => el.bg(t.raised))
      .on_hover((h, cx) => {
        if (h) this.hoverId = item.id; else if (this.hoverId === item.id) this.hoverId = null;
        cx.notify();
      })
      .child(div().id(`grip-${item.id}`).w(14).h_full().flex_none().flex().items_center().justify_center()
        .when(shown, el => el.cursor_grab())
        .tooltip("Drag to reorder (Alt+Up/Down)")
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.drag = { id: item.id, y: e.position.y }; cx.notify(); })
        .child(icon("grip").size(13).text_color(shown ? t.dim : hidden)))
      .when(!item.section, el => el.child(div().id(`check-${item.id}`).size(16).flex_none().flex().items_center().justify_center().rounded(4).cursor_pointer()
        .border_1().border_color(item.done ? t.accent : t.input).bg(item.done ? t.accent : hidden)
        .hover(s => s.border_color(t.accent))
        .tooltip("Done (Ctrl+Enter)")
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => this.toggle(item, cx))
        .when(item.done, el => el.child(icon("check").size(12).text_color(t.accent_foreground)))))
      .child(div().id(`text-${item.id}`).flex_1().min_w(0).h_full().pt(2).flex().items_center().cursor_text()
        .when(item.section, el => el.font_semibold())
        .on_click(() => { if (!focused) item.state.focus(); })
        .child(Input.new(item.state).w_full().text_size(item.section ? 12 : 13)
          .text_color(item.section ? t.foreground : item.done ? t.dim : t.foreground)
          .when(item.done && !item.section, el => el.line_through())))
      .child(div().id(`remove-${item.id}`).size(20).flex_none().flex().items_center().justify_center().rounded(4)
        .when(shown, el => el.cursor_pointer().hover(s => s.bg(t.hover)))
        .tooltip("Remove (Ctrl+Shift+K)")
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => {
          if (!shown) return;
          const i = this.index(item.id);
          this.remove(i);
          this.save(cx, 0);
          cx.notify();
        })
        .child(icon("x").size(13).text_color(shown ? t.dim : hidden)));
  }

  render(cx) {
    this.sync(cx);
    const t = theme();
    const open = this.items.filter(i => !i.section && !i.done && i.state.value().trim()).length;
    const done = this.items.filter(i => !i.section && i.done).length;
    const button = (id, child, tip, action) => h_flex().id(id).h(22).px(6).flex_none().items_center().justify_center().rounded(5).text_size(11.5)
      .text_color(t.dim).cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => action(cx)).child(child);
    return v_flex().id("todos").size_full().min_h(0).overflow_hidden().bg(t.background).border_l(1).border_color(t.border)
      .text_color(t.foreground).text_size(13).track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .on_hover((h, cx) => { this.inside = h; if (!h && this.focusedId === null) this.prune(cx); })
      .on_window_mouse_move((e, cx) => this.dragMove(e, cx))
      .on_window_mouse_up("left", (_e, cx) => this.dragEnd(cx))
      .child(h_flex().h(30).flex_none().pl(12).pr(6).gap(8).items_center().border_b(1).border_color(t.border).text_size(12)
        .child(div().text_color(t.foreground).child("Todos"))
        .child(div().px(5).py(1).rounded(4).bg(t.raised).text_size(10).text_color(t.muted).child(`${open} open`))
        .child(div().flex_1())
        .when(done > 0, el => el.child(button("clear-done", `Clear ${done} done`, "Remove checked todos", cx => this.clearDone(cx))))
        .child(button("add", icon("plus").size(14), "New todo (Enter)", cx => this.addAtEnd(cx)).w(22).px(0))
        .child(button("panel-close", icon("x").size(12), "Close panel", () => run("layout.hide", { id: "panel" })).w(22).px(0)))
      .child(div().flex_1().min_h(0).relative()
        .child(v_flex().id("todo-list").absolute().inset_0().overflow_y_scroll().track_scroll(this.scroll).p(6)
          .children(this.items.map(item => this.row(item, t)))
          .when(this.items.length === 0, el => el.child(h_flex().id("todo-ghost").h(ROW).flex_none().pl(2).gap(6).items_center().rounded(6).cursor_pointer().text_color(t.dim)
            .hover(s => s.bg(t.hover).text_color(t.muted))
            .on_click((_e, cx) => this.addAtEnd(cx))
            .child(div().w(14).flex_none())
            .child(div().size(16).flex_none().flex().items_center().justify_center().child(icon("plus").size(13)))
            .child(div().child("Nothing to do. Click to add a todo"))))
          .child(div().id("todo-rest").flex_1().min_h(40).cursor_text().on_click((_e, cx) => this.addAtEnd(cx))))
        .child(Scrollbar.vertical("todo-list").absolute().inset_0()))
      .when(Boolean(this.error), el => el.child(div().px(12).py(6).text_size(11).text_color(t.ansi1).child(this.error)))
      .child(div().flex_none().px(12).py(6).border_t(1).border_color(t.border).text_size(10.5).text_color(t.dim).truncate()
        .child("Enter new · Ctrl+Enter check · # section · Alt+↑↓ move · Ctrl+Shift+K delete"));
  }
}
