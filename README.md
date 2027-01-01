<p align="center"><img src="brand/giverny-app-icon.png" width="128" alt="Giverny"></p>

# Giverny

A desktop app for [Mistral Vibe](https://github.com/mistralai/mistral-vibe), for code and for research.

**[Download for macOS and Windows](https://github.com/thatBiologyStudent/giverny/releases/latest)**

![Slides with a chart made from a data file; a comment is being written on the chart](brand/screenshots/canvas.png)

Give Vibe a project folder and work with it in a window instead of a terminal: approve what it does, see every
change it makes, undo it, and keep several sessions going. It reads papers and slide decks, cuts figures out of
them, writes PDFs from Markdown, HTML or LaTeX, and looks at the pages itself before it says it is done.
In the Canvas it makes slides, plots, posters, illustrations, papers and web apps while you watch, and you point at what to change.
Its orchestrator can hand each kind of task to a different model, from Mistral or from any OpenAI-compatible API you add.
If you have used Claude Code, you will feel at home.

Giverny speaks the [Agent Client Protocol](https://agentclientprotocol.com), so other agents that do can be added.

Giverny is an independent project. It is not affiliated with, endorsed by or supported by Mistral AI or Anthropic.

## For papers, slides and PDFs

The agent has these tools without any setup. No Python, no PDF libraries.

| Tool | What it does |
|---|---|
| `read_document` | The text of many pages at once, or only the pages that contain a word |
| `view_document` | Looks at pages of PDF, Word, PowerPoint, Excel and CSV files as pictures, up to 8 at once |
| `find_figures` | Finds images and drawings (plots, diagrams) with their place, sharpness and caption |
| `crop_figures` | Saves figures as PNG or JPEG files, as sharp as the original, with the white edge cut off |
| `create_pdf` | Makes a PDF from Markdown, HTML or LaTeX and shows the agent its pages |
| `edit_pdf` | Reorders, merges and turns pages; adds text, images and page numbers; highlights; fills in forms |
| `data_info` | Looks into Excel and CSV files: sheets, columns, groups and gaps, and which plots would fit |
| `make_slides` | Makes a PowerPoint file whose text, tables and charts stay editable |
| `make_document` | Makes a Word file with real headings, tables, footnotes and a table of contents |
| `make_sheet` | Makes an Excel file with live formulas, number formats and charts |
| `make_image` | Saves an illustration, figure or poster as PNG or JPEG at its real size, for example 180 mm wide at 300 dpi, or as SVG |
| `latex_template` | Starts a LaTeX paper, thesis, Beamer talk, letter or CV with hints where to write |
| `saved_style` | Uses a look you saved earlier |
| `pdf_info` | Page count and sizes, title, form fields |
| `search_pubmed` | Searches PubMed by plain words or PubMed syntax |
| `read_pubmed` | Abstracts, ready BibTeX entries, and the full text of open-access papers |
| `check_references` | Looks up every entry of a `.bib` file or reference list and reports the ones that don't exist, differ from the record or were retracted |

You see the same document in the side panel, and it is redrawn when the file changes. See [Documents](#documents).

![The agent writes a PDF and the side panel shows it](brand/screenshots/pdf.png)

![Two figures cut out of a paper](brand/screenshots/figures.png)

## Canvas: make something and point at what to change

The third tab next to Work and Code is for things you want to look at: a web app, a slide deck, a document, a spreadsheet, a
poster, a figure for a paper, a scientific illustration or a LaTeX paper. Say what you want; the preview fills the window and the chat sits beside it.

- **Comment on the preview.** Click something, or draw a box around it, and write what should change. The agent gets
  the exact place. Small text changes and single spreadsheet cells you can change yourself, right there.
- **Versions.** Every round is kept. Look at an older one, or go back to it.
- **Run it.** Start, restart and stop an app with a button, and see it at phone and tablet width.
- **Plot data.** Attach an Excel or CSV file and pick from the plots Giverny suggests, for slides or a paper. Charts read the
  file themselves, so no number is typed over: columns, lines, box plots, histograms, heat maps, volcano plots, scatter
  plots with a trend line. Means, error bars and n come from Giverny, and it says what it left out.
- **Illustrations** from 77 ready-made parts (cells, molecules, lab equipment, organisms, organs), with arrows that connect
  themselves. Click a part to change its color.
- **LaTeX** papers, theses, letters, CVs and Beamer slides. The agent looks after template and layout; you write beside the
  typeset pages, or click a paragraph in the PDF and change it there. Bring your own template or start from one of six.
- **Export** to PowerPoint, Word, Excel, PDF, PNG or SVG. Posters (A0 to A4) and figures keep their real size on paper.
- **Save the style** of something you like and start the next project with it.

What a Work or Code chat makes gets an **Open in canvas** button. You don't have to use it:
"make me ten slides about herons" works in any chat and gives you the file.

![An illustration of how CRISPR-Cas9 cuts DNA, made from ready-made parts](brand/screenshots/illustration.png)

![A two-column LaTeX paper with hints where to write](brand/screenshots/latex.png)

## For code

Every edit comes with its diff, and you choose what needs your approval, from every step to nothing. Plans, a
terminal, a browser the agent can use to check its own pages, and an Undo for each turn are built in.

- **Git beside the chat.** See everything since the last commit, stage, commit, switch branches, pull and push.
- **Branch a chat** at any message to try something else. The first chat stays as it is.
- **Several sessions on one project**, each in its own copy and on its own branch. Bring the work back when it is good.
- **A real terminal** in the side panel, for you.
- **Desktop apps.** If you switch it on, the agent can open and use the apps you allow, to test what it built. New on the
  Mac and not yet tried with real apps there. See [Computer use](#computer-use-windows-and-macos).

![A diff, a task list and a command waiting for approval](brand/screenshots/approve.png)

![The Git view: a session in its own copy of the project, with its changes ready to commit](brand/screenshots/git.png)

<details><summary>The terminal</summary>

![Running the tests in the terminal beside the chat](brand/screenshots/terminal.png)

</details>

## Orchestrator: every task on the model that suits it

Pick a strong model for the conversation and let it plan, hand out the work and review what comes back. In
**Settings → Orchestrator** you list the kinds of task (Coding, Testing, Writing and Research are there already, and you
can add your own), say when each one applies, and give each its own model. The orchestrator then delegates by itself,
without being told each time, and sends work back when it isn't right. Tasks without a model stay with it.

![Settings: a model for each kind of task](brand/screenshots/orchestrator.png)

You can follow each subagent live in the chat: its steps, its task and the model it runs on. Turn the mode on for all new
sessions, or for one session from the permission menu.

## Your own models and APIs

Vibe's Mistral models are only the start. **Settings → Providers** adds any OpenAI-compatible API: OpenAI, aggregators
like OpenRouter, or a server on your own computer such as Ollama or LM Studio. Enter the address and the key, press
**Fetch models**, tick the models to keep with the provider (extra models and aliases go in the Models field). They show
up in the model menu next to Mistral's, and you can use them for a conversation, for subagents and for orchestrator
tasks.

![Settings: OpenRouter and a local server added as providers](brand/screenshots/providers.png)

## Keeps going on long tasks

- **It nudges a stalled agent.** Some models end their turn right after announcing the next step. Giverny notices and
  tells the agent to go on, at most twice per message.
- **It checks in on long waits.** When a build hangs, a background command goes quiet or a subagent has long finished,
  Giverny ends the wait, so the agent looks at what happened. Nothing it started is stopped.
- **You can steer while it works.** The agent reads a message you send during a task at its next step.
- **You choose when it compacts.** Set one token limit for all models, or keep Vibe's own.

<details><summary>Light theme</summary>

![The start page in the light theme](brand/screenshots/start-light.png)

</details>

The Canvas, Git and terminal pictures show real work by Mistral models on invented data; the account name is made up. In the
other pictures a scripted test agent answers.

## Install

1. Install the Vibe command line, which Giverny runs (the Vibe *desktop app* does not include it). First
   [uv](https://docs.astral.sh/uv/getting-started/installation/), then:

   ```bash
   uv tool install --python 3.14 mistral-vibe
   ```

   Sign in once with `vibe` in a terminal, or later in Giverny (sidebar → **Sign in**).
2. Download Giverny from the [releases](https://github.com/thatBiologyStudent/giverny/releases): the `.dmg` for
   your Mac (`arm64` for Apple silicon, `x64` for Intel), or
   `Giverny-Setup-<version>.exe` for Windows. You can also [build it yourself](#build-it-yourself).
3. The app is not signed with a paid certificate, so your system asks once:
   - macOS: open it, then **System Settings → Privacy & Security → Open Anyway**.
   - Windows: **More info → Run anyway**. The installer needs no admin rights.

The document, figure and browser tools use an installed Edge, Chrome, Brave or Vivaldi in the background, with a
profile of its own that is signed in to nothing. Microsoft Office or LibreOffice is needed for the exact look of
Office files and for figures out of them, and a TeX installation for LaTeX.

Giverny looks for a new version on GitHub at every start and installs it when you say so.

## Your data

- Giverny has no server and collects nothing. Your messages, and the files the agent reads, go from Vibe to Mistral
  or to the provider you set up.
- When the agent searches PubMed or checks references, the search words, titles, authors and DOIs go to PubMed, Crossref
  and DataCite. Your documents do not.
- It connects to GitHub and PyPI to look for updates of itself and Vibe, to the MCP Registry when you open the
  catalog, and to your Nextcloud when you set up sync.
- API keys, the sync password and MCP server settings are stored encrypted. The key is held by the Keychain on macOS
  and by your Windows account on Windows. When Giverny runs without its desktop app they are stored as plain text in
  a file only you can open.
- Settings, attachments and copies are in `~/.giverny`. Chats, agents, skills and hooks are Vibe's own, in `~/.vibe`.

## Work, Code and Canvas

The switch at the top of the sidebar picks a space.
Chats the Claude Code plugin "mistral-acp" starts in the background stay out of the sidebar and the search;
Settings › Projects can show them again — nothing is deleted.

- **Code** works in a project folder. Sessions are grouped by project.
- **Work** is a plain chat without access to your files or shell. Web search and your Mistral connectors stay on, so
  it can look through your Le Chat conversations once that connector is connected.
- **Canvas** makes web apps, slides, documents, spreadsheets, posters, figures, plots, illustrations and LaTeX next to a large preview. Each project gets its own folder in
  `~/.giverny/canvas`, and the agent has the same tools and approvals as in Code. Chats opened from Work or Code with
  **Open in canvas** (or `/canvas`) keep their files where they are.

How the canvas works:

- Slides and documents are designed as HTML or Markdown, and the Office file is made from that. To change one later, let
  the agent change the source and export again: edits you make in PowerPoint or Word do not flow back.
- In PowerPoint and Word files, text, tables and charts are real. Effects Office doesn't know are left out or
  drawn as a picture, and Giverny lists what it noticed. Fonts must be installed on the computer that opens the file.
- Spreadsheets come from a small JSON file with rows, formulas, styles and charts. Giverny calculates about 150 of Excel's
  functions for the preview; others go into the file unchanged and show as ƒ until Excel works them out. An Excel file you
  already have is not edited in place: the agent reads it and makes a new one.
- Illustrations are SVG in an HTML page. Giverny brings the parts, draws the arrows and reports overlapping or cut-off text,
  arrows that lead nowhere and arrows that cross a label. Whether the picture is right is for you to check. SVG files
  open in Illustrator and Inkscape with every part as its own group; the parts also work in slides, documents and posters.
- LaTeX needs MacTeX, TeX Live or MiKTeX. The document is typeset again on every save; after a mistake you keep seeing the
  last good version and get the file and line. Clicks on the page are matched to the source with SyncTeX, which finds the
  paragraph, not the word. What TeX writes stays in `~/.giverny/latex`; `main.pdf` or a ZIP of the sources (for Overleaf or
  a journal) comes into the project when you export. Older versions have no preview until you go back to them.
- Charts that name a data file read it each time the page is shown or exported: change the Excel file and the plot follows. The
  file has to be in the project; files you attach are copied into its `data` folder. Older versions of a page show the data
  as it is now. Error bars are SD unless you ask for SEM or a 95 % confidence interval. Giverny does no significance tests.
- In PowerPoint, error bars and trend lines are real and can be changed. Box plots, heat maps, volcano plots, charts with
  single values and brackets, and logarithmic x axes become pictures there.
- Saved styles are in `~/.giverny/styles`: the CSS, an example of the markup and the pictures used. Backups include them.
- Previews run on your machine, on an address of their own, separate from Giverny's window. An app you
  start runs with your user account's rights, like any `npm run dev`. API keys in Giverny's environment are not passed on.
- Versions are copies in `~/.giverny/canvas-versions`: the last 150 per project, without `node_modules` and files over
  20 MB. Projects with more than 3000 files or 400 MB have none; use Git there.

## The agent

With Vibe, the app writes three agent profiles to `~/.vibe/agents`: `giverny` (for new Code sessions), `giverny-plan`
and `giverny-work`. The main one reads before it changes anything, keeps changes small, checks its work, asks when a
decision is yours, and says what it could not check. The profiles are updated with the app until you edit one.

### Agents

Settings › Agents (or `/agents`) lists the profiles in `~/.vibe/agents` and lets you create, edit and
delete them: name, display name, description, instructions, and which tools the agent may use (read
and search, edit and write, run commands, web, subagents, skills, questions, todo list). Other settings
in a file, such as `[tools.*]` tables, are kept as they are. **Make default** uses an agent for new Code
sessions. Editing one of Giverny's own profiles makes it your copy; **Reset** brings Giverny's
version back. Every file the editor changes or deletes is copied to `~/.giverny/agent-backups` first.
Vibe's built-in `default` agent has no file and is not listed.

### Plan mode

Pick **Plan** in the permission chip (or `Shift+Tab` past the last mode, or `/plan`) to get a plan before anything
is changed. The session switches to a read-only profile, and the app itself refuses every edit, delete and command,
whatever the permission rules say. When the plan is ready, **Approve and start** brings back your previous agent and
mode and starts the work; **Keep planning** lets you ask for changes first.

## Features

| Area | What you get |
|---|---|
| Sessions | Several at once, grouped by project (Code) or recents (Work). Search titles and messages of all chats with `Ctrl+K` and jump to the message, or find words in the open chat with `Ctrl+F`. Reopen with full replay, rename, export as Markdown, close and delete |
| Chat | Streaming markdown, collapsible thinking, code blocks with copy, copy-response button |
| Tools | Compact rows for each tool call with status, live shell output, line diffs with +/− counts |
| Subagents | Each one shows its task, its model and its steps while it runs |
| Folders | Add more folders to a session next to the project folder |
| Changed files | After each turn that edited files: a card with the files and +/− counts, and **Undo**, which restores the files. A file is only restored if it still holds what the agent wrote; anything changed since is skipped |
| Approvals | Inline cards with the agent's own options (Allow once / for session / always / Deny); keys `1`–`9` |
| Questions | The agent's multiple-choice questions (`elicitation/create`) as forms, with free-text answers |
| Tasks | The agent's plan pinned above the composer |
| Model menu | Models with their input, cached-input and output price per 1M tokens, the thinking levels the model offers, and the agent profile. Shorten the list to the models you use, or refresh it |
| Permissions | Mode chip in the composer (`Shift+Tab` cycles), including **Plan** (see Plan mode) |
| Connectors | Your Mistral connectors: connect, sign in, switch on or off (`+` menu, sidebar, or `/connectors`) |
| Composer | `+` menu, `@` file mentions, `/` commands and skills, paste or drop files and images, `Esc` to stop. A message sent while the agent works is read at its next step |
| Attachments | Any file, not just images (up to 20 per message, 25 MB each). Text files (`.md`, `.json`, code, CSV…) go to the agent in full. For PDF, Word, PowerPoint and Excel files the app extracts the text and tells the agent where the original is. Other files are sent as a link to the saved copy. Copies are kept in `~/.giverny/attachments` |
| Documents | Click a PDF, `.docx`, `.pptx` or `.xlsx` in the Files panel or an attachment to view it. **Quick** renders it in the app; **Exact** converts it with Microsoft Office or LibreOffice for the real layout |
| Context | Ring under the composer; click it for context use, cached and output tokens, cost, speed and environment |
| Side panel | `Ctrl+B` or the panel button. **Files**: project tree and viewer, files the agent changed are highlighted. **Changes**: every file edited in the session with its diffs, and Git (see below). **Browser**: see below |
| Browser | A headless Edge (or Chrome, Brave or Vivaldi) streamed live into the panel. You can type a URL, click, scroll and type in it. Code sessions also get it as tools (`browser_navigate`, `browser_screenshot`, `browser_click`, `browser_type`, `browser_read`, `browser_console`, …), so the agent can open your dev server and check its own work. The panel opens by itself when the agent uses it, and screenshots show in the chat. It uses its own profile in `~/.giverny/browser-profile`, not signed in to anything |
| Allowance | Plan and monthly Vibe allowance (% used, reset date) in the sidebar footer and the account menu, from Vibe's `account/read`. Refreshed after every turn. Hitting the limit shows the reset date |
| Settings | `Ctrl+,`, the sidebar or `/settings`. See the next section |
| Memory | The agent keeps short notes across chats: how you like to work, and decisions about a project, which stay in that project. It can also search your earlier chats in the same project. See, edit, delete or switch it off in Settings › Memory (`/memory`). The notes are files in `~/.giverny/memory` |
| Instructions | Start a message with `# ` to add that line to your user or project `AGENTS.md` |
| Shell | Start a message with `!` (Code) to run a command in the project folder. The output shows in the chat and goes with your next message |
| Terminal | A Terminal tab in the side panel (`` Ctrl+` ``): your own shell in the project folder (PowerShell on Windows), with colors, passwords, editors and other full-screen programs. Several per folder; they keep running while you look elsewhere and end with the app. **Add to chat** puts selected output into your message. The agent has no tool to see or use them |
| Git | Side panel › Changes › Git: everything since the last commit with its diffs. Stage, unstage, commit, switch or create branches, pull and push. **Write message** lets the model suggest a commit message; it gets the differences, but never the content of files that may hold passwords. The name and address the commit will carry stand under the message. Pushing asks first and never overwrites the server; pulling only when it can be done without a merge. Changes you throw away stay in `~/.giverny/discarded` for 30 days. Nothing here changes files while an agent works in the folder |
| Branch a chat | Hover a message of yours and click the branch button: a second chat that knows everything before it, with its text in the composer. **Branch this chat** in the chat's menu copies all of it. The first chat stays. Only the conversation is branched; both chats work on the same files |
| Own copy | Under the composer of a new Code session, in projects with Git. The session gets its own copy of the project and its own branch (a Git worktree in `~/.giverny/worktrees`), so several can work side by side. It starts from the last commit, without files Git ignores. In Changes › Git you bring the commits back into the project and remove the copy. When both sides changed the same places, nothing is merged and the agent can sort it out in the copy |
| Rewind | Hover a message of yours and click the rewind arrow to go back to before it: the conversation only, or the conversation and the files. Its text goes back into the composer (Vibe's rewind) |
| Updates | Giverny and the Vibe command line both tell you about new versions and update from inside the app |
| Other | Desktop notifications and a done sound, light/dark/system theme, collapsible sidebar (`Ctrl+\`), agent logs, keyboard shortcuts (`/help`) |

### Documents

The document tools are on by default (Settings → Browser → Document tools).

- **Figures.** `find_figures` reads how a page is drawn, so it finds vector plots as well as pictures. It is a guess: a
  figure can be split or miss a label, and scanned pages are one single picture. The agent sees every crop and can
  correct the area. Logos that repeat on most pages are left out. PowerPoint and Word files need Office or
  LibreOffice for this; otherwise export them as PDF.
- **Making PDFs.** HTML and Markdown are printed by the background browser. LaTeX is compiled with your TeX
  (`latexmk`, with BibTeX/Biber; shell escape and `latexmkrc` files are off). To change such a PDF, the agent edits
  the source and makes it again.
- **References.** `check_references` compares title, authors and year with Crossref, DataCite (arXiv) and PubMed in plain
  code, so the model that wrote a reference does not judge it. Books, theses and old papers are often in none of them:
  "not found" means look it up, not that it is made up. It cannot tell whether a paper says what it is cited for.
- **Editing PDFs.** `edit_pdf` writes `name-edited.pdf` unless told otherwise. A deleted page's contents really leave
  the file, but covered or replaced words are only hidden: it is **not a redaction tool**. Password-protected PDFs
  are refused, and form fields take Western European characters only.
- Scans hold no text, so the agent looks at them with `view_document`.
- In plan mode, `create_pdf`, `edit_pdf`, `crop_figures`, `make_slides`, `make_document`, `make_sheet`, `make_image`,
  `latex_template` and `saved_style` (it can copy pictures into the project) are refused.

### Settings

| Section | What it does |
|---|---|
| General | Theme, send with Enter or Ctrl+Enter, start space, notifications, sound, keep thinking expanded, shell timeout, **Ask when unsure** (on by default: the first message of each new session carries a short note asking the agent to put ambiguous or risky decisions to you as a multiple-choice question; it is sent as an attached resource, so it stays out of the chat and the title) |
| Models | Default agent, model, thinking level and permission mode for new Code and Work sessions, the model subagents run on, and which models the menu lists |
| Orchestrator | The kinds of task, when to hand each one off, and its model |
| Providers | OpenAI-compatible APIs and local servers with their keys and models |
| Backup | One file with settings, chats, attachments, the Work folder, commands, skills, agents, hooks and instructions (not your project folders or the Vibe sign-in). Every file is checked by checksum. With a password, API keys, passwords and MCP servers are included, encrypted; without one they are left out. Chats and files are never encrypted. **Restore** adds missing chats, never changes one that is already there, and keeps replaced files in `~/.giverny/restore-undo`. |
| Agents | Create, edit and delete Vibe agent profiles; pick the default (see Agents) |
| Projects | Projects in the sidebar and hidden ones. **Hide project and its sessions** (sidebar project menu) only takes them out of the sidebar: nothing is deleted, `Ctrl+K` still finds the sessions, and **Show again** brings the project back |
| Permissions | Allow/deny rules that answer approval prompts for you (`git status*`, `*rm -rf*`). Deny wins. The approval card also has **Always allow…** when the agent offers no permanent option |
| Context | **Own compact threshold**: the number of tokens after which Vibe summarises the conversation, for all models. Continue when the agent stalls, check in on long waits, and a button to compact now |
| Instructions | Edit `~/.vibe/AGENTS.md` and the project's `AGENTS.md` |
| Skills | List, create, edit and delete skills (`~/.vibe/skills`, the project's `.vibe/skills`). **Import .skill…** (or drop a file on the section) installs a packaged skill: a `.skill` or `.zip` with a `SKILL.md`. You see its name, description, files and any scripts it contains before anything is written, and pick user or project. Replacing an installed skill asks first and copies the old one to `~/.giverny/skill-backups`. Limits: 5,000 files, 20 MB a file, 60 MB unpacked; paths that would leave the skill's folder are refused |
| Sync | Keeps settings the same on several computers through a file on your Nextcloud. API keys are left out unless you switch them on; in the synced file they are readable |
| Commands | Your own slash commands, saved prompts with `$ARGUMENTS` (`~/.giverny/commands/*.md`) |
| Hooks | Edit `~/.vibe/hooks.toml` (pre/post tool, agent, LLM, session hooks). The old file is kept as `hooks.toml.bak` |
| MCP servers | Extra MCP servers (local command or HTTP) passed to new Code and/or Work sessions |
| MCP servers (catalog) | **Browse catalog…** searches the official [MCP Registry](https://registry.modelcontextprotocol.io) (servers from the publisher's own namespace first, marked *Official*). Pick one, fill in the keys it asks for and add it: npm packages run with `npx`, Python ones with `uvx`, hosted ones connect over HTTP. The app warns when Node, uv or Docker is missing. Hosted servers that sign in with OAuth (Vercel, Notion, Linear…) use **Add and sign in**: the app writes them to Vibe's own `config.toml` (the old one is kept as `config.toml.bak`), runs Vibe's `/mcp login` in a background session and opens the sign-in page in your browser. They are listed under *Signed in through Vibe*, with **Sign in** (again) and **Remove** |
| Browser | Give the agent the browser tools in Code and/or Work sessions. **Document tools**: see [Documents](#documents) |
| Computer use | Let the agent use desktop apps in Code and/or Work sessions, pick the click-finder model, see and take back allowed apps, edit the never-control list. See below |
| Prices | Override model prices |
| Account | Plan, allowance, connectors, sign-in, restart |

App settings are stored in `~/.giverny/settings.json`. With `--mock`, settings and Vibe files go to
`~/.giverny/mock-settings` and `~/.giverny/mock-vibe` instead, so trying things out never touches your real ones.

The agent asks before it uses the browser, like its other tools. Set `"browserTools": false` in `config.json` to turn
it off, or `"browserPath"` to use another Chromium-based browser.

### Computer use (Windows and macOS)

![Settings: computer use, off until you switch it on](brand/screenshots/computer-use.png)

Off by default; turn it on in Settings → Computer use. The agent can then open and use desktop programs,
for example to test an app it just built. It gets these tools: `desktop_open`, `desktop_windows`,
`desktop_focus`, `desktop_screenshot`, `desktop_elements`, `desktop_click`, `desktop_type`,
`desktop_key`, `desktop_scroll` and `desktop_drag`.

- **Finding things to click.** `desktop_elements` lists the window's buttons, fields and list items
  (Windows UI Automation, or Accessibility on a Mac, where the menus of the menu bar are listed too), and the agent clicks them by id. For anything without a name (a canvas, a
  coloured square, a game) it describes the target in words. A separate, hidden Vibe session then finds
  that point on the screenshot. It uses the **click finder** model, GLM 5.3 Flash by default, which was
  the most accurate and the fastest in testing (a few seconds a click; the first one is slower).
- **You approve each app.** The first time the agent wants an app, a card asks *Let the agent control …?*.
  An approval lasts until you press Stop or quit Giverny. Clicks and keys only go to approved apps:
  if something else comes to the front, the agent stops and says so. Windows of other apps aren't
  named to the agent.
- **Never control.** Terminals, browsers, password managers, Registry Editor, Task Manager and
  Giverny itself are blocked; edit the list in Settings. The agent has its own browser for web pages.
  Windows-key shortcuts, Alt+Tab and Ctrl+Alt+Del are refused.
- **Stop.** While the agent acts, a red bar in the app and a small always-on-top window (left out of
  screenshots) show a **Stop** button. **Ctrl+Alt+Esc** works from anywhere. Stopping takes back every
  approval; the agent can only ask again after your next message.
- Screenshots of the apps you allow go to Mistral, and to the click-finder model, like any other
  message.
- **On a Mac** this is new in 0.4.0 and has not been tried with real apps yet: please report what goes wrong. It needs
  macOS 14 or newer. You first allow Giverny two things, in Settings → Computer use: *Screen
  Recording*, to see, and *Accessibility*, to click and type. Giverny is not signed with an Apple certificate, so
  macOS forgets both after an update; then remove Giverny from the two lists in System Settings and allow it again.
  Apps are allowed and blocked by their bundle id, not their name. System Settings, Script Editor, Shortcuts,
  Automator, Keychain Access and Passwords are on the never-control list, and the windows in which macOS asks for
  passwords or permissions are always off limits. Nothing is typed while a password field is active. Screenshots
  show only the windows of the app itself, also when another window lies over it. Cmd+Tab, Cmd+Space, screenshots,
  locking and logging out are refused. The stop key is **Ctrl+Option+Esc**. Run from source, the helper is
  compiled at its first use and needs Apple's command line tools (`xcode-select --install`).

### Prices

The model picker shows prices from, in order of priority: `"prices"` in `config.json`, `[[models]]`
entries in `~/.vibe/config.toml` (`input_price`, `cached_input_price`, `output_price`), and a built-in
table taken from docs.mistral.ai/inference/pricing (Standard tier, USD per 1M tokens). That page lists
no Devstral or Codestral prices, so those show "Price unknown" until you add them. To add or correct one
(the numbers below are placeholders, not real prices):

```json
"prices": { "devstral-2": { "input": 0.4, "cached": 0.04, "output": 2 } }
```

## Other agents

Copy `config.example.json` to `config.json` and add agents. Each entry is the command that starts an
ACP server on stdio. Check each agent's docs for its current ACP flag; the examples may be out of date.

## Build it yourself

Needs Node.js 20 or newer. The app itself has no npm dependencies; Electron and electron-builder are for development.

```bash
npm install
npm run desktop        # run from source; npm run desktop:mock uses an offline mock agent
npm test
npm run dist           # Windows: dist/Giverny-Setup-<version>.exe
npm run dist:mac       # macOS: .dmg and .zip for both processors
```

`npm start` runs only the server, for a browser tab at http://localhost:4537 (`npm run mock` for the mock agent). The
desktop app's log is `~/.giverny/desktop.log`.

`release.command` makes a whole release from a Mac: tests, build, version, tag, GitHub release and upload, after one
confirmation. `DRY_RUN=1 bash release.command` rehearses it. The Windows installer is attached afterwards with
`gh release upload v<version> dist/Giverny-Setup-<version>.exe`. The Mac version can also be built on GitHub
(**Actions → Build → Run workflow**).

**Windows Defender** has flagged Electron's own `ffmpeg.dll` in unsigned builds before. If the window does not open
after an install, look at Defender's protection history and
[report it as a false positive](https://www.microsoft.com/wdsi/filesubmission).

## Layout

```
server/acp.js       JSON-RPC 2.0 over stdio (both directions)
server/agents.js    agent process + sessions, event log for replays
server/index.js     HTTP API and SSE stream (loopback only, custom-header CSRF guard)
server/git.js       the Git view: changes, commits, branches, push and pull, and copies for sessions; public/git.js draws it
server/files.js     @-mention search and folder picker
server/pricing.js   model prices for the picker
server/browser.js   headless Edge/Chrome over the DevTools protocol (screencast, input)
server/mcp.js       MCP servers that give the agent the browser and the document tools
server/docs.js      attachments, Office/LibreOffice → PDF conversion, page captures and text for the document tools
server/pdf-edit.js  edit_pdf and pdf_info, with pdf-lib (server/vendor, MIT)
server/figures.js   find_figures and crop_figures; the page work is in public/figures.js
server/pdf.js       create_pdf: HTML/Markdown printed by the browser, LaTeX compiled with the installed TeX
server/office.js    make_slides, make_document and make_image: HTML → .pptx (PptxGenJS) and .docx (docx); office-extract.js reads the page
server/sheets.js    make_sheet: JSON → .xlsx and the preview page; formulas.js calculates
server/plotdata.js  data_info, and the numbers for charts that name a data file: reading, grouping, means and errors
server/styles.js    saved styles
server/desktop.js   computer use: approvals, blocked apps, tools; desktop-helper.cs (Windows) and desktop-helper.swift (Mac) act
server/terminal.js  the shells of the Terminal tab (node-pty); public/terminal.js draws them with xterm.js
server/latex.js     LaTeX in the canvas: typesetting, errors, page to source and back, starters (server/latex/)
server/parts.js     the ready-made parts for illustrations; public/drawing.js draws arrows, checks and exports SVG
server/canvas.js    preview servers of the canvas: files, live reload, the started app behind a proxy
server/canvas-sessions.js  what a chat's canvas shows, comments, export
server/versions.js  the versions of canvas projects
server/mcp-registry.js  the official MCP Registry: search, ranking, entry → server settings
server/references.js  check_references: BibTeX reader, registry lookups, comparison
server/pubmed.js    search_pubmed and read_pubmed
server/chats.js     search inside saved chats (reads Vibe's files, never writes them)
server/memory.js    notes across chats and their tools
server/secrets.js   encryption of API keys in settings.json
server/legacy.js    data written by other builds of the app
server/update.js    app updates from the GitHub releases
server/vibe-mcp.js  OAuth MCP servers in Vibe's config.toml: add, list, remove
server/skill-import.js  .skill/.zip import: a small zip reader on Node's zlib, preview and install
server/profiles.js  the Giverny, plan and Work agent profiles for Vibe, and the agent editor's file handling
desktop/           Electron shell (main.mjs, preload.cjs)
build/             icons and the .ico builder; the installer goes to dist/
server/settings.js  app settings, permission rules, AGENTS.md, skills, commands, hooks, shell jobs
server/mock-acp.js  offline agent modelled on vibe-acp's messages
public/canvas.js    the Canvas tab; canvas-frame.js runs inside the preview, charts.js draws charts on slides
public/             the UI (no build step); public/vendor holds pdf.js, docx-preview, JSZip and SheetJS with their licenses
.github/workflows/  the macOS build on GitHub Actions
release.command   macOS one-click release script (double-click it in the repo folder)
test/               node --test, runs against the mock agent
```

## Notes

- Vibe reads, writes and runs commands itself, under its own permission rules. Giverny shows its requests and answers.
- Use your own Mistral account. Mistral's consumer terms cover personal use and forbid giving other people access
  through your subscription.

## License

[AGPL-3.0](LICENSE). Bundled libraries are listed in [THIRD-PARTY.md](THIRD-PARTY.md).

Mistral, Mistral Vibe and Le Chat are names of Mistral AI. Claude Code is a name of Anthropic.
