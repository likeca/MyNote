---
icon: 🧭
tags: [guide, basics]
---
MyNote has two parts: the sidebar on the left and the open page on the right.

## The sidebar

- **Search** finds pages by title and content. Press `⌘K` to open it from anywhere.
- **Favorites** lists the pages you've starred. It only appears once you have some.
- **The page tree** shows every page, with sub-pages nested under their parent. Click the arrow next to a page to expand it.
  - Hover a page and click `+` to add a page inside it.
  - Click `•••` (or right-click) to add it to Favorites, hide it from AI agents, duplicate it, add a page inside, sort its sub-pages A–Z or move it to the Trash.
  - Drag a page up or down to change its place among the pages next to it. A line shows where it will land; press `Esc` to cancel.
  - Drag a page out of the sidebar onto a page's text to link to it there. See [[Links and backlinks]].
- **Add new**, or the pen icon at the top, creates a page. So does `⌘N`.
- **Connect agents** sets up AI agents. See [[Connect your AI agents]].
- **Import**, items added by plugins (such as **Library** from Media Library), **Settings** and **Trash** are at the bottom. See [[Import]], [[Plugins]] and [[Trash]].
- The footer shows the workspace name and the git button: **Upload** (a cloud) once you've added a remote, or commit before that. See [[History and sync]].

Drag the sidebar's right edge to resize it. `⌘\` hides it. While it's hidden, hover the left edge of the window to peek at it, then click the button at the top to keep it open.

## Search

`⌘K` (or `⌘P`) opens search. With nothing typed, it lists recent pages. Type to search page titles, tags and contents, with a snippet from each match. Use the arrow keys and Enter to open a result. A page found by its contents opens at the first place your search appears, highlighted as with `⌘F` below; `Enter` goes to the next. The last result, **New page**, creates a page with the title you typed. Search opens on your last search, selected, so typing starts a new one.

`⌘F` finds words in the page you're on: every match is highlighted, `Enter` and `⇧Enter` step through them, and `Esc` closes the bar with the cursor on the match you stopped at. A match inside a closed toggle opens the toggle, so you can see it.

## On a page

- The breadcrumbs at the top show where the page sits. Click a parent page to open it.
- The arrows next to them go back and forward through the pages you've opened, like a browser (`⌘[` and `⌘]`). Going back to a page, by any route, shows it where you left it. Each tab keeps its own place, also when two tabs show the same page.
- The top bar shows "Saving…" while you type, then when the page was last edited.
- The clock opens the page's history, the star adds it to Favorites, and `•••` opens the page menu. See [[Pages and sub-pages]].
- On a page with two or more headings, an outline appears on the right. Hover it to see the headings, and click one to jump to it.
- At the bottom, **backlinks** list every page that links to this one. See [[Links and backlinks]].

## Tabs and terminals

Each page opens in a tab at the top of the window. Click `+` there for a new tab, which shows the same page again (`⌘T`). For a terminal tab, press `Ctrl` + backtick, or right-click a tab and choose **New terminal**. Drag a tab left or right to change its place (`Esc` while dragging puts it back). Right-click a tab to close it, the others or the ones to its right; a middle-click closes it too.

To see two pages side by side, `⌥`-click a page in the sidebar, or right-click it and choose **Open side by side**. It opens on the right, beside the page you're on, and you can write in both. Links you click on the right side open there. Drag the line between them to share the width (double-click it for half and half), and click `×` on the right side to close it. **Open as full page** (the arrows next to `×`) moves it into the tab.

A terminal tab runs your own shell, as Terminal does, starting in the workspace folder, so you can use git, run scripts or start an agent next to your pages. It keeps running while you look at other tabs, and closing the tab ends it. Pages you open from a terminal tab open in a new tab beside it. In a terminal, `Ctrl` keys go to the shell (`Ctrl C`, `Ctrl R`…), and `⌘+` and `⌘−` zoom its text with the pages'. When the shell exits, press Enter to start a new one. Terminals aren't reopened the next time you start MyNote.

In any terminal, selecting text (drag, or double-click a word) copies it, and a right-click pastes what you copied, as in PuTTY or Windows Terminal.

To keep a terminal open while you read and write, for an AI agent such as Claude Code or oh-my-pi, press `⌘J` or click the terminal button in a page's top bar: a terminal opens beside the page. Drag its left edge to make it wider or narrower. It stays as you move between pages, and closing it (`⌘J` again, or `×`) only hides it: the shell and whatever runs in it keep going until MyNote quits.

## Workspaces

A workspace is a folder. Click the workspace name at the bottom of the sidebar to switch: the menu lists the workspaces you've opened, newest first, with a tick on the open one. Click one to open it, or **Open another folder…** to pick a different folder. If you pick an empty one, MyNote sets it up with these guide pages and starts a git repository in it. Hover a workspace in the list and click `×` to take it off the list; the folder itself isn't touched. **Settings → Workspace** shows where the current workspace is.

> [!blue] 🗂️
> Next: [[Pages and sub-pages]] covers icons, covers, tags and the page menu.
