# Where Was I

A plugin for Obsidian, from [darklorebbs.com](https://www.darklorebbs.com). Its story is in the [loft](https://www.darklorebbs.com/loft/where-was-i).

![A book open on the tavern's table under a lamp, a brass marker across the line where the reader stopped, a checklist and a pencil beside it](images/where-was-i.jpg)

Open your vault and see where you left off and what's next. One click and you're back in, on the line you left. Nothing to set up.

```
┌───────────────────────────────────────────────┐
│ Novel                              3 days ago │
│ Chapter 7 draft                               │
│ Next: fix the ending                          │
│ ┌───────────────────────────────────────────┐ │
│ │         Pick up where I left off          │ │
│ └───────────────────────────────────────────┘ │
└───────────────────────────────────────────────┘
  Other recent projects
  Garden   Seed order               yesterday
  Work     Q4 plan                 1 week ago
  ─────────────────────────────────────────────
  [Next step]  [Park]                 3 parked
```

## What it does

- **The panel** opens with the vault. It shows your last project, the note you were in, how long ago, and your next step. **Pick up where I left off** opens that note with the cursor back on your line. Below it, your other recent projects, one click each.
- **Set next step** asks for one line: what you'll do next in this project. Enter saves, Esc cancels, an empty Enter clears it.
- **Park a thought** catches a stray idea in one line without leaving your note. It goes to a parked list with the time and a link back to the section you were in.
- **Pick up where I left off** is also a command, so a hotkey takes you straight back.

It knows where you were even if you never type a next step.

## How it knows

- **A project is a top-level folder.** `Novel/Drafts/Chapter 7.md` belongs to Novel. Notes at the top of the vault belong to *Vault root*.
- If you keep projects inside a folder such as `Projects`, list it under **Folders that hold projects** and `Projects/Novel` counts as Novel. Changing this regroups everything. Each project keeps its five most recent notes, so merging projects can drop the oldest.
- **Opening or typing in a note** counts as being there. Restoring your last session when Obsidian starts doesn't.
- **Renames, moves and deletes are followed**, so the list never points at a note that isn't there. If a project's last note is deleted, it falls back to the one before.

## Your files

Everything readable lives in two plain Markdown notes in `Where Was I/`. You can read them, an AI assistant can read them, and they stay if you uninstall.

| File | Written by | Holds |
| --- | --- | --- |
| `Where I was.md` | The plugin only. Its first line says so, and it never replaces a note of that name it didn't write. | Per recent project: last note (link), when, next step. |
| `Parked.md` | The plugin only adds lines. You tick or delete them. | One line per thought, such as `- [ ] 2026-11-26 14:05 · idea for chapter 8 · [[Chapter 7 draft#The ending]]` |

Next steps and parked thoughts are saved at once. Note opens are saved at most every 30 seconds, and when Obsidian quits or goes to the background; quitting waits for any save still under way. `Where I was.md` is only rewritten when what it says changes, which keeps sync and Git history quiet. If you reinstall the plugin, it picks up the projects and next steps that `Where I was.md` lists.

## Command line

With the [Obsidian CLI](https://obsidian.md/help/cli) turned on (desktop, 1.12.7 installer or later), a terminal, a script or an AI coding agent can ask where you were and leave you a next step:

```shell
obsidian where-was-i
obsidian where-was-i format=json
obsidian where-was-i:next text="Write the scene at the docks" project=Novel
obsidian where-was-i:next text= project=Novel      # clears it
obsidian where-was-i:park text="Idea: the letter was never sent"
```

## Settings

All optional. Every one starts with a value that works.

| Setting | Default | What it does |
| --- | --- | --- |
| Open on startup | On | Show the panel each time the vault opens. If you leave the panel open, Obsidian also brings it back like any other tab. The **Show where you were** command opens it any time. |
| Return to your line | On | Picking up puts the cursor back on the line you were on. |
| Projects shown | 5 | How many projects the panel and `Where I was.md` list. |
| Folders that hold projects | None | Folders whose subfolders are the projects. |
| Folders to skip | None | Folders whose notes are never tracked. |
| Folder for its files | `Where Was I` | Where its two notes live. They move when you close settings, unless the new folder already has notes with those names. If you rename or move the folder in the vault, the plugin follows it. |

The panel opens in the main area like a start page. Drag it to a sidebar and it stays there.

## Privacy

No network calls, no telemetry, no AI. It reads note paths, opens notes, and writes only its own two notes and its settings. When you change its folder, it moves those two notes the way Obsidian does, so Obsidian updates links to them as your Files and links settings say.

## Install

In Obsidian, open **Settings → Community plugins → Browse**, search for **Where Was I**, then **Install** and **Enable**. Needs Obsidian 1.13 or later, on desktop or mobile.

By hand: download `main.js`, `manifest.json` and `styles.css` from the latest release into `<your vault>/.obsidian/plugins/where-was-i/`, then turn it on in **Settings → Community plugins**.

## Development

```shell
npm install
npm run dev      # rebuild on every save
npm run check    # build, type-check the tests, lint, test
```

- `src/core/` is plain TypeScript with no Obsidian imports: which project a note belongs to, the remembered state, and the text of the two notes. Every change to the state is a pure function, so it's tested directly.
- The rest of `src/` connects that to Obsidian: the panel, the one-line boxes, settings, events and file writes.
- `tests/safety.test.ts` checks that it never overwrites or loses what isn't its own: a note it didn't write, a parked list during a folder change, a next step during a save.
- `tests/acceptance.test.ts` runs the spec's checks (restart, next step, park, tick, rename and delete, startup toggle, uninstall) on the real plugin code, inside an in-memory stand-in for Obsidian's API (`tests/fake/`). The stand-in follows the documented API. Behaviour the docs leave open, such as focus and event timing at startup, still gets checked in the real app before a release.
- `npm run lint` uses Obsidian's own rules (`eslint-plugin-obsidianmd`), the same ones the plugin review applies, including the check that every API used exists in `minAppVersion`.

## License

[MIT](LICENSE)

## Also from the tavern

- [Dark Lore](https://community.obsidian.md/themes/dark-lore), the same tavern as a theme for Obsidian.
- [Dark Lore Tavern](https://github.com/gudetamafu/dark-lore-claude-code), the tavern painted behind your conversation in Claude Code, in the Claude desktop app.
- [Review Adjudicator](https://github.com/gudetamafu/review-adjudicator), a method and a small script for ruling on an AI's review one finding at a time.

How each was made is in the loft at [darklorebbs.com](https://www.darklorebbs.com/loft).

## Coffee

Where Was I is free. Coffee money, if you've a coin and the mood: [ko-fi.com/darklorebbs](https://ko-fi.com/darklorebbs).

