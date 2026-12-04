#!/usr/bin/env node
// Reads and edits the Herdr Todos panel list of a space. The panel follows the
// file live, so changes show up right away.
//
//   node todos.mjs [--space <id|name>] <command> [args]
//
//   list                       numbered todos, with their sections
//   add <text> [--section S]   add a todo (above the first section, or at the end of section S)
//   section <name>             add a section header at the end
//   done <n...> / undo <n...>  check / uncheck todos by number
//   edit <n> <text>            change a todo's text
//   remove <n...>              delete todos by number
//   path                       print the list file
//   spaces                     print the spaces and their ids
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const TASK = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\](?:\s+(.*))?$/;
const BULLET = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/;
const HEADING = /^\s*(#{1,6})(?:\s+(.*))?$/;

function fail(message) { console.error(`todos: ${message}`); process.exit(1); }

function parse(text) {
  const items = [];
  let first = true;
  for (const line of text.split(/\r?\n/)) {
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
  return items.filter(i => i.text);
}

function serialize(items, title) {
  const lines = [];
  for (const item of items) {
    if (item.section) { if (lines.length) lines.push(""); lines.push(`## ${item.text}`); }
    else lines.push(`- [${item.done ? "x" : " "}] ${item.text}`);
  }
  return lines.length ? `# ${title}\n\n${lines.join("\n")}\n` : "";
}

function herdrApp() {
  const local = process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Programs", "herdr-app", "herdr-app.exe");
  return local && existsSync(local) ? local : "herdr-app";
}

function spaces(optional = false) {
  try { return JSON.parse(execFileSync(herdrApp(), ["ls"], { encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"] })).spaces ?? []; }
  catch (e) {
    if (optional) return [];
    fail(`cannot list spaces with herdr-app ls (${(e.stderr?.toString().trim() || e.message).split("\n")[0]}); is Herdr running? Or pass --space <id>`);
  }
}

// The space asked for, else the one this terminal is in, else the active one.
function findSpace(wanted) {
  const all = spaces(Boolean(wanted));
  if (wanted) {
    const space = all.find(s => s.id === wanted) ?? all.find(s => s.name?.toLowerCase() === wanted.toLowerCase());
    return space ?? { id: wanted, name: wanted, folder: null };
  }
  const terminal = process.env.HC_TERMINAL_ID;
  const mine = terminal && all.find(s => s.tabs?.some(t => t.terminals?.some(x => x.terminal === terminal)));
  return mine ?? all.find(s => s.active) ?? fail("no space found; pass --space <id>");
}

const args = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const value = args[i + 1];
  if (value === undefined) fail(`${name} needs a value`);
  args.splice(i, 2);
  return value;
};
const spaceArg = option("--space");
const sectionArg = option("--section");
const command = args.shift() ?? "list";

if (command === "spaces") {
  for (const s of spaces()) console.log(`${s.id}\t${s.name}${s.folder ? `\t${s.folder}` : ""}${s.active ? "\t(active)" : ""}`);
  process.exit(0);
}

const home = process.env.HERDR_APP_HOME || join(homedir(), ".config", "herdr-app");
const space = findSpace(spaceArg);
const file = join(home, "todos", `${space.id}.md`);
const title = `${space.name || space.id}${space.folder ? ` (${space.folder.replace(/\\/g, "/")})` : ""}`;
const before = existsSync(file) ? readFileSync(file, "utf8") : "";
const items = parse(before);
const todos = items.filter(i => !i.section);

function numbers(list) {
  if (!list.length) fail("give one or more todo numbers (see list)");
  return [...new Set(list.map(n => {
    const i = Number(n);
    if (!Number.isInteger(i) || i < 1 || i > todos.length) fail(`no todo ${n}; there are ${todos.length}`);
    return todos[i - 1];
  }))];
}

function save() {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, serialize(items, title));
}

function print() {
  console.log(`Todos for ${title} (${space.id})`);
  if (!items.length) { console.log("  (empty)"); return; }
  let n = 0;
  for (const item of items) console.log(item.section ? `## ${item.text}` : `${String(++n).padStart(3)}. [${item.done ? "x" : " "}] ${item.text}`);
}

switch (command) {
  case "list": print(); break;
  case "path": console.log(file); break;
  case "add": {
    const text = args.join(" ").trim();
    if (!text) fail("add needs the todo text");
    const item = { section: false, done: false, text };
    if (sectionArg) {
      let at = items.findIndex(i => i.section && i.text.toLowerCase() === sectionArg.toLowerCase());
      if (at < 0) { items.push({ section: true, done: false, text: sectionArg }); at = items.length - 1; }
      let end = at + 1;
      while (end < items.length && !items[end].section) end++;
      items.splice(end, 0, item);
    } else {
      // Without a section, after the todos above the first section.
      const first = items.findIndex(i => i.section);
      items.splice(first < 0 ? items.length : first, 0, item);
    }
    save(); print(); break;
  }
  case "section": {
    const text = args.join(" ").trim();
    if (!text) fail("section needs a name");
    items.push({ section: true, done: false, text });
    save(); print(); break;
  }
  case "done": case "undo":
    for (const item of numbers(args)) item.done = command === "done";
    save(); print(); break;
  case "edit": {
    const [item] = numbers(args.slice(0, 1));
    const text = args.slice(1).join(" ").trim();
    if (!text) fail("edit needs the new text");
    item.text = text;
    save(); print(); break;
  }
  case "remove": {
    const gone = new Set(numbers(args));
    items.splice(0, items.length, ...items.filter(i => !gone.has(i)));
    save(); print(); break;
  }
  default: fail(`unknown command ${command}; use list, add, section, done, undo, edit, remove, path or spaces`);
}
