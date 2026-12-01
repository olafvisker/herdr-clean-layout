import { View, div, svg, image } from "gpui-kit";
import { h_flex, ScrollHandle } from "gpui-base";
import { spaces, panes, run, openOverlay, theme, window, shared, layout, settings, props, appHome, readTextFile, watchFolder, checking } from "herdr";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// Same as the agents mod: drops a status glyph, keeps a leading bracket or quote.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

// A tab Herdr named (unnamed, or after its program) follows its agent's live
// title, as the agents list does; a name the person gave stays.
function label(tab, lead) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

export default class Tabs extends View {
  init(_props, cx) {
    this.pressed = null;
    this.scroll = ScrollHandle.new();
    try { this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}"); } catch { this.panels = {}; }
    if (!this.panels || typeof this.panels !== "object" || Array.isArray(this.panels)) this.panels = {};
    this.swipe = { acc: 0, steps: 0, at: 0, last: 0 };
    this.todos = { space: undefined, open: 0 };
    if (!checking()) this.watchTodos(cx);
  }

  // The Todos button's badge: unchecked items in the active space's list (mods/my-todos).
  countTodos(cx) {
    const space = this.todos.space;
    if (!space) return;
    cx.spawn(async (cx) => {
      const text = await readTextFile(`${appHome().replace(/\\/g, "/")}/todos/${space}.md`).catch(() => null);
      if (this.todos.space !== space) return;
      const open = (text ?? "").split(/\r?\n/).filter(l => l.trim() && !/^\s*#/.test(l) && !/^\s*(?:[-*+]|\d+[.)])\s+\[[xX]\]/.test(l)
        && l.replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[ \])?/, "").trim()).length;
      if (open !== this.todos.open) { this.todos.open = open; cx.notify(); }
    });
  }

  watchTodos(cx) {
    cx.spawn(async (cx) => {
      for (;;) {
        try { await watchFolder(appHome()); } catch { await cx.sleep(3000); }
        this.countTodos(cx);
      }
    });
  }

  // One tab per wheel notch. A touchpad or smooth-scrolling mouse sends many
  // small events per gesture: a short swipe or one smoothed notch (about
  // 25 px) switches one tab, a longer swipe keeps going a tab per 60 px, at
  // most one every 100 ms so each shows.
  wheel(e) {
    if (e.delta_lines) {
      if (e.delta_lines.y) run(e.delta_lines.y > 0 ? "tab.prev" : "tab.next");
      return;
    }
    const s = this.swipe, now = Date.now();
    // Phases often arrive only as moves (a macOS touchpad included): a pause
    // or a turn starts a new gesture.
    if (e.touch_phase === "started" || now - s.at > 250 || e.delta.y * s.acc < 0) Object.assign(s, { acc: 0, steps: 0 });
    s.at = now;
    s.acc += e.delta.y;
    const need = s.steps ? 60 : 20;
    if (Math.abs(s.acc) < need || now - s.last < 100) return;
    s.acc -= Math.sign(s.acc) * need;
    s.steps++;
    s.last = now;
    run(e.delta.y > 0 ? "tab.prev" : "tab.next");
  }

  // The side panel is remembered per space: switching shows that space's choice
  // (closed if it never had one), and opening or closing it records it.
  syncPanel(space, panel, body, enabled) {
    if (!space || !panel) return;
    const now = panel.hidden ? null : body?.active ?? null;
    if (space.id !== this.space) {
      const first = this.space === undefined;
      this.space = space.id; this.pending = null;
      if (!(first && !(space.id in this.panels))) {
        const stored = this.panels[space.id] ?? null, want = enabled.includes(stored) ? stored : null;
        if (want !== now) {
          this.pending = { want, until: Date.now() + 1000 };
          if (want) { run("layout.select", { stack: "panel-body", child: want }); run("layout.show", { id: "panel" }); }
          else run("layout.hide", { id: "panel" });
          return;
        }
      }
    }
    // Until the restore lands (or something else won), the old state isn't a choice.
    if (this.pending) {
      if (this.pending.want !== now && Date.now() < this.pending.until) return;
      this.pending = null;
    }
    if (this.panels[space.id] === now) return;
    this.panels[space.id] = now;
    localStorage.setItem("panels", JSON.stringify(this.panels));
  }

  render(cx) {
    const t = theme();
    const space = spaces().find(p => p.active);
    if (space && space.id !== this.todos.space) { this.todos = { space: space.id, open: 0 }; this.countTodos(cx); }
    const shown = space?.tabs ?? [];
    const active = shown.findIndex(tab => tab.active);
    const selected = shown[active]?.id;
    if (selected !== this.selected || active !== this.selectedIndex) {
      this.selected = selected;
      this.selectedIndex = active;
      if (active >= 0) this.scroll.scroll_to_item(active);
    }
    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, label, action, tip) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).tooltip(tip).child(label);
    // Window close: red on hover, like a native title bar.
    const closeButton = (icon, action, tip) => div().id("close-window").size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim)
      .hover(s => s.bg("#e5484d").text_color("#ffffff")).on_hover((h, cx) => { this.closeHover = h; cx.notify(); }).on_mouse_down("left", stop).on_click(action).tooltip(tip).child(icon.text_color(this.closeHover ? "#ffffff" : t.dim));
    const item = (c, i) => {
      const lead = panes().find(p => p.tab === c.id && p.program?.agent) ?? panes().find(p => p.tab === c.id);
      const program = lead?.program;
      const name = label(c, lead);
      return h_flex().id(`tab-${c.id}`).h(29).px(10).gap(7).rounded(7).items_center().flex_none().text_size(12.8)
        // A rename or status dot on this or an earlier tab can push the active one out.
        .when(i <= active, el => el.on_size_change((_size, cx) => { this.scroll.scroll_to_item(active); cx.notify(); }))
        .border(1).border_color(c.active ? t.border : t.chrome).bg(c.active ? t.raised : t.chrome).text_color(c.active ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover))
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = i; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
        .on_mouse_up("left", () => {
          const from = this.pressed; this.pressed = null;
          if (from !== null && from !== i) run("tab.move", { id: shown[from].id, index: space.tabs.findIndex(x => x.id === c.id) + 1 });
          else run("tab.select", { id: c.id });
        })
        .on_mouse_down("middle", (_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        .when(Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14)))
        .child(div().max_w(170).truncate().child(c.zoomed ? `${name} Z` : name))
        .when(c.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(c.status === "blocked" || c.status === "done", el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        .when(c.active, el => el.child(div().id(`close-${c.id}`).text_color(t.dim).on_mouse_down("left", stop).tooltip("Close tab (Ctrl+Shift+W, or middle-click)").on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg("mods/pane/close.svg").size(12))));
    };
    const root = layout(), sidebar = find(root, "sidebar"), rail = find(root, "sidebar-rail"), w = window();
    const sideWidth = !sidebar?.hidden ? sidebar?.size?.px ?? 0 : rail && !rail.hidden ? rail.size?.px ?? 0 : 0;
    // The rail can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(10, (root.traffic_lights[0] + 64) / settings().zoom - sideWidth)
      : 10;
    const panel = find(root, "panel"), body = find(root, "panel-body");
    // Always both panels: the welcome screen can leave shared("workspace.panels") empty, which hid them.
    const enabled = ["files", "changes", "todos"];
    this.syncPanel(space, panel, body, enabled);
    const panelButton = (id, label, icon, badge = 0) => {
      const on = panel && !panel.hidden && body?.active === id;
      return h_flex().id(`panel-${id}`).tooltip(badge ? `${label} panel (${badge} open)` : `${label} panel`).size(26).flex_none().items_center().justify_center().rounded(6).relative().cursor_pointer()
        .bg(on ? t.raised : t.chrome).text_color(on ? t.foreground : t.dim)
        .hover(s => s.bg(t.hover).text_color(t.foreground)).on_mouse_down("left", stop)
        .on_click(() => {
          if (on) run("layout.hide", { id: "panel" });
          else { run("layout.select", { stack: "panel-body", child: id }); run("layout.show", { id: "panel" }); }
        }).child(svg(icon).size(15))
        .when(badge > 0, el => el.child(div().absolute().top(1).right(0).h(12).min_w(12).px(3).rounded(6).flex().items_center().justify_center()
          .bg(t.accent).text_color(t.accent_foreground).text_size(8.5).child(badge > 99 ? "99+" : String(badge))));
    };
    // The agent the "add agent" button starts: the last one opened (remembered).
    const agentPanes = panes().filter(p => p.program?.agent && p.program.key);
    if (!this.seen) {
      this.seen = new Set(agentPanes.map(p => p.pane));
      if (!localStorage.getItem("lastAgent") && agentPanes.length) localStorage.setItem("lastAgent", agentPanes[agentPanes.length - 1].program.key);
    } else for (const p of agentPanes) if (!this.seen.has(p.pane)) { this.seen.add(p.pane); localStorage.setItem("lastAgent", p.program.key); }
    const known = shared("new-menu.agents")?.[space?.machine ?? ""] ?? [];
    const lastKey = localStorage.getItem("lastAgent");
    const agent = known.find(a => a.key === lastKey && a.installed) ?? known.find(a => a.installed);
    const sideHidden = Boolean(sidebar?.hidden) && (!rail || Boolean(rail.hidden));
    return h_flex().size_full().min_w(0).px(10).pl(lightsPadding).gap(3).items_center().bg(t.chrome).when(Boolean(props()?.lines), el => el.border_b(1).border_color(t.border))
      .on_mouse_up("left", () => { this.pressed = null; })
      .on_scroll_wheel(e => this.wheel(e))
      .when(sideHidden, el => el.child(button("sidebar-show", svg("mods/my-workspace-chrome/sidebar.svg").size(15), () => run("layout.show", { id: "sidebar" }), "Show sidebar (Ctrl+Shift+B)")))
      .child(h_flex().id("tab-scroll").flex_1().min_w(0).h_full().items_center().gap(3).overflow_x_scrollbar().track_scroll(this.scroll)
        .on_size_change((_size, cx) => { if (active >= 0) { this.scroll.scroll_to_item(active); cx.notify(); } })
        .children(shown.map(item))
        .child(button("tab-new", "+", () => run("tab.new"), "New tab (Ctrl+Shift+T), right-click for more")
          .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 }); }))
        .when(Boolean(agent), el => el.child(button("agent-new", agent.tint ? svg(agent.icon).size(15).text_color(t.dim) : image(agent.icon).size(15),
          () => run("tab.new", { name: agent.name, space: space?.id, argv: agent.run }), `New ${agent.name} (last used agent), right-click for other agents`)
          .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 }); }))))
      .when(enabled.includes("files"), el => el.child(panelButton("files", "Files", "mods/my-files/file.svg")))
      .when(enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/my-changes/changes.svg")))
            .when(enabled.includes("todos"), el => el.child(panelButton("todos", "Todos", "mods/my-todos/list-todo.svg", this.todos.open)))
      .child(button("add-machine", svg("mods/my-workspace-chrome/server.svg").size(15), () => run("mod.open", { name: "machine-add" }), "Add machine"))
      .child(button("settings", svg("mods/my-workspace-chrome/settings.svg").size(15), () => run("app.settings"), "Settings (Ctrl+,)"))
      .when(w?.buttons, el => el.child(button("minimize", w.platform === "windows" ? svg("mods/my-tabs/win-min.svg").size(16) : "−", () => run("window.minimize"), "Minimize"))
        .child(button("maximize", w.platform === "windows" ? svg(`mods/my-tabs/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", () => run("window.maximize"), w.maximized ? "Restore" : "Maximize"))
        .child(closeButton(w.platform === "windows" ? svg("mods/my-tabs/win-close.svg").size(16) : svg("mods/pane/close.svg").size(13), () => run("window.close"), "Close window")));
  }
}
