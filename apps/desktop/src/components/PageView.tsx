import {
  ChevronRight,
  ArrowUpRight,
  Bot,
  EyeOff,
  Calendar,
  ChevronsRight,
  Copy,
  FileText,
  History,
  Image as ImageIcon,
  KanbanSquare,
  Link2,
  Maximize2,
  MoreHorizontal,
  SmilePlus,
  SquareTerminal,
  Star,
  Table2,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { PageIcon } from "./PageIcon";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { bodyForEditor, bodyFromEditor, defaultSchema, hasSchema, withSchemaBlockOf, withoutSchema, writeSchema } from "../database/model";
import { Toggle } from "../database/PropertyMenu";
import { RowProperties } from "../database/RowProperties";
import { PluginPagePanels } from "../plugins/slots";
import { markQuietWrite } from "../lib/quiet";
import { createDatabase } from "../database/useDatabase";
import type { Editor as TiptapEditor } from "@tiptap/react";
import { Editor } from "../editor/Editor";
import { PageContext, draggingFiles, dropFiles, fileDropTarget, showFileDrop } from "../editor/blocks";
import { selectBlocksBetween } from "../editor/blockSelect";
import { api, type NoteMeta } from "../lib/api";
import { fileTitle, frontmatterTags, joinNote, pageTitle, patchFrontmatter, readFrontmatter, splitNote } from "../lib/frontmatter";
import { labelColor, tagColor } from "../lib/colors";
import { timeAgo } from "../lib/time";
import { ancestorKeys, resolveWikiLink } from "../lib/tree";
import { aiAccess, type AiAccess } from "../lib/ai";
import { wantsNewTab } from "../lib/nav";
import { useSettings } from "../lib/settings";
import { FIND_REQUEST, FindBar, findMatches, hasFindRequest, takeFindRequest } from "../editor/findInPage";
import { OwnDatabase, useVault } from "../lib/vault";
import { CoverBox, CoverCredit, CoverPicker, photoCover } from "./Cover";
import { IconPicker } from "./LazyIconPicker";
import { Outline } from "./Outline";
import { MenuDivider, MenuItem, MenuSection, Popover } from "./Popover";

type Props = {
  path: string;
  /** "peek" renders the compact side panel used for database rows; "split", the right side of a split view. */
  mode?: "page" | "peek" | "split";
  /** The tab it shows: each tab keeps its own place on each page (two tabs can show the same page). */
  tabKey?: number;
  historyOpen?: boolean;
  favorite?: boolean;
  onToggleFavorite?: () => void;
  onToggleHistory?: () => void;
  /** The terminal panel beside the page (App's, shared by every page). */
  terminalOpen?: boolean;
  onToggleTerminal?: () => void;
  onClose?: () => void;
  onRenamed: (oldPath: string, newPath: string) => void;
  onDeleted: (path: string) => void;
  onSaved: () => void;
};

type Doc = { frontmatter: string; body: string };

/** The file name: what `[[links]]` to the page say (its name may be shared, its file name isn't). */
const titleOf = fileTitle;
const parentOf = (path: string) => (path.includes("/") ? `${path.slice(0, path.lastIndexOf("/"))}.md` : null);

/**
 * Where a page was scrolled to: `pos`, the text at the top of the view, and `offset`, how far below
 * the view's top it sat, so the same text comes back even when what's above it is drawn taller or
 * shorter by then (images, code output); `top`, the scroll offset, for the page's head above the
 * text, or before the text is on screen.
 */
type Place = { top: number; pos: number | null; offset: number };
const AT_TOP: Place = { top: 0, pos: null, offset: 0 };

/**
 * Where pages were scrolled to, so going back to one (tabs, back, sidebar) shows the same place: in
 * each tab (`placeKey`), and in any tab (the path alone), for a tab that hasn't shown the page yet.
 */
const places = new Map<string, Place>();
const placeKey = (tab: Props["tabKey"], path: string) => `${tab ?? ""}\n${path}`;
const placeOf = (tab: Props["tabKey"], path: string) => places.get(placeKey(tab, path)) ?? places.get(path) ?? null;

/** Where the scroller `el` is, with `view` (its page's text, if on screen) for the text at its top. */
function placeIn(el: HTMLElement, view: TiptapEditor["view"] | null): Place {
  const top = el.scrollTop;
  if (!view?.dom.isConnected || !el.contains(view.dom)) return { top, pos: null, offset: 0 };
  const box = el.getBoundingClientRect();
  const text = view.dom.getBoundingClientRect();
  // The page's head (icon, title) at the top of the view, or no text yet: the scroll offset says it.
  if (text.top >= box.top || text.bottom <= box.top) return { top, pos: null, offset: 0 };
  const hit = view.posAtCoords({ left: text.left + Math.min(40, text.width / 2), top: box.top + 1 });
  if (!hit) return { top, pos: null, offset: 0 };
  return { top, pos: hit.pos, offset: view.coordsAtPos(hit.pos).top - box.top };
}

/**
 * Whether the page view at `root` takes the page's shortcuts (⌘A, ⌘F): the one the cursor is in;
 * with the cursor in neither, the side peek while it's open, else the main page.
 */
function ownsShortcuts(root: HTMLElement | null, mode: Props["mode"]): boolean {
  const focused = (document.activeElement as HTMLElement | null)?.closest?.("[data-page-view]");
  if (focused) return focused === root;
  return document.querySelector(".peek-panel") ? mode === "peek" : (mode ?? "page") === "page";
}

export function PageView(p: Props) {
  const { notes, refreshKey, openPage, peek, createPage, refresh, aiPolicy, toast } = useVault();
  const settings = useSettings();
  const [doc, setDoc] = useState<Doc | "missing" | null>(null);
  const [editorKey, setEditorKey] = useState(0);
  const [title, setTitleState] = useState(() => notes.find((n) => n.path === p.path)?.title ?? titleOf(p.path));
  // Read on commit, so a title changed in the same tick (Enter splitting it) is the one saved.
  const titleRef = useRef(title);
  const setTitle = (v: string) => {
    titleRef.current = v;
    setTitleState(v);
  };
  // The page's editor. It's replaced when the page reloads (an outside change); parts that hold it,
  // such as the find bar, re-render with the new one instead of keeping the destroyed one.
  const [liveEditor, setLiveEditor] = useState<TiptapEditor | null>(null);
  const editorRef = useMemo(() => {
    let current: TiptapEditor | null = null;
    return {
      get current() {
        return current;
      },
      set current(editor: TiptapEditor | null) {
        current = editor;
        setLiveEditor(editor);
      },
    };
  }, []);

  // ⌘A outside any text field selects the whole page, as in Notion (the window itself selects
  // nothing). With the side peek open, it's the peeked page.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "a" || e.defaultPrevented) return;
      const active = document.activeElement as HTMLElement | null;
      if (active && (active.isContentEditable || active.matches("input, textarea, select"))) return;
      if (document.querySelector("[data-popover], .fixed.inset-0")) return;
      if (!ownsShortcuts(rootRef.current, p.mode)) return;
      const editor = editorRef.current;
      if (!editor) return;
      e.preventDefault();
      editor.chain().focus().selectAll().run();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [p.mode]);
  const rootRef = useRef<HTMLDivElement>(null);
  // ⌘F: find in this page (the one with the cursor in it; else the side peek while it's open, else
  // the main page). Again with the bar open puts the cursor back in it.
  const [finding, setFinding] = useState<number | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "f" || e.defaultPrevented) return;
      // In the terminal beside the page, ⌘F isn't the page's.
      if (e.target instanceof Element && e.target.closest("[data-terminal]")) return;
      if (!ownsShortcuts(rootRef.current, p.mode) || !editorRef.current) return;
      e.preventDefault();
      setFinding((n) => (n ?? 0) + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [p.mode]);
  // The page currently on screen. It only changes once the next page has loaded, so switching
  // pages swaps content in one frame instead of flashing an empty page.
  const [shownPath, setShownPath] = useState(p.path);
  const [saving, setSaving] = useState(false);
  const [picker, setPicker] = useState<"icon" | "cover" | null>(null);
  /** The Change cover button, which the cover picker opens under. */
  const [coverAnchor, setCoverAnchor] = useState<HTMLElement | null>(null);
  /** While repositioning the cover: the position being dragged to, saved on "Save position". */
  const [coverDraft, setCoverDraft] = useState<number | null>(null);
  const [addingTag, setAddingTag] = useState(false);
  const [backlinks, setBacklinks] = useState<NoteMeta[]>([]);
  // Collapsed unless last left open (on any page): long lists would otherwise trail every page.
  const [showBacklinks, setShowBacklinks] = useState(() => localStorage.getItem("backlinks") === "open");
  const toggleBacklinks = () =>
    setShowBacklinks((v) => {
      localStorage.setItem("backlinks", v ? "closed" : "open");
      return !v;
    });
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  /** The box being dragged from the margin to select blocks, in window coordinates. */
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);

  const scroller = useRef<HTMLDivElement>(null);
  /** Where to go once the page just loaded is on screen (see Place). */
  const restoreTo = useRef<Place | null>(null);
  /** While a place is being restored: its own scrolling isn't a place to keep. */
  const restoring = useRef(false);
  /** Bumped to restore a tab's place on the page already shown (see the tab effect below). */
  const [restoreTick, setRestoreTick] = useState(0);
  const pathRef = useRef(p.path);
  /** The tab being switched to (the next page loads for it)… */
  const tabRef = useRef(p.tabKey);
  /** …and the tab whose page is on screen: the last tab's, until the next tab's page has loaded. */
  const shownTab = useRef(p.tabKey);
  /** Where this view is scrolled to now (null before it's on screen). */
  const placeHere = () => {
    const editor = editorRef.current;
    return scroller.current ? placeIn(scroller.current, editor && !editor.isDestroyed ? editor.view : null) : null;
  };
  /** Remembers where the page is scrolled to, for this tab and for the page. */
  const keepPlace = () => {
    const here = restoring.current ? null : placeHere();
    if (!here) return;
    places.set(placeKey(shownTab.current, pathRef.current), here);
    places.set(pathRef.current, here);
  };
  const fm = useRef("");
  const body = useRef("");
  const lastWritten = useRef<string | null>(null);
  const pending = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const notesRef = useRef(notes);
  notesRef.current = notes;
  const onSaved = useRef(p.onSaved);
  onSaved.current = p.onSaved;

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (!pending.current) return;
    pending.current = false;
    // A database page: its schema block as it is on disk now, which the views save on their own
    // (a column added since must stay).
    if (hasSchema(body.current)) {
      const disk = splitNote(await api.readNote(pathRef.current).catch(() => "")).body;
      if (hasSchema(disk)) body.current = withSchemaBlockOf(body.current, disk);
    }
    const content = joinNote(fm.current, body.current);
    if (content === lastWritten.current) return setSaving(false);
    // Only the text changed: nothing else in the app needs to reload for this save.
    if (lastWritten.current !== null && splitNote(lastWritten.current).frontmatter === fm.current) markQuietWrite(pathRef.current);
    lastWritten.current = content;
    await api.writeNote(pathRef.current, content);
    setSaving(false);
    onSaved.current();
  }, []);

  const scheduleSave = useCallback(
    (delay = 400) => {
      pending.current = true;
      setSaving(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, delay);
    },
    [flush],
  );

  const load = useCallback((content: string) => {
    lastWritten.current = content;
    const parts = splitNote(content);
    fm.current = parts.frontmatter;
    body.current = parts.body;
    setDoc(parts);
    setEditorKey((k) => k + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const path = p.path;
    Promise.all([api.readNote(path), api.backlinks(path).catch(() => [])])
      .then(([content, links]) => {
        if (cancelled) return;
        // The page being left: where it's scrolled to now (what's above may have changed since you scrolled).
        keepPlace();
        pathRef.current = path; // saves go to this page from now on
        shownTab.current = tabRef.current;
        setShownPath(path);
        // Where you left it; a new page (or one opened from a search, which goes to the match) at its top.
        restoreTo.current = hasFindRequest(path) ? AT_TOP : (placeOf(tabRef.current, path) ?? AT_TOP);
        setTitle(pageTitle(path, splitNote(content).frontmatter));
        setBacklinks(links);
        load(content);
      })
      .catch(() => {
        if (cancelled) return;
        pathRef.current = path;
        setShownPath(path);
        setDoc("missing");
      });
    return () => {
      cancelled = true;
      void flush(); // save the page we are leaving
    };
  }, [p.path, load, flush]);

  // Pick up edits made outside the editor (agents over MCP, git, database views…).
  useEffect(() => {
    if (refreshKey === 0) return;
    // Mid-switch (e.g. the page was just renamed): the load for the new path brings fresh content.
    if (shownPath !== p.path) return;
    if (!pending.current) {
      api
        .readNote(shownPath)
        .then((c) => {
          if (c === lastWritten.current || pending.current) return;
          const parts = splitNote(c);
          // Frontmatter-only changes (e.g. a property edited in a table) keep the editor mounted; so
          // do a database's view and column changes, which only touch its schema block.
          const sameText = hasSchema(parts.body) ? bodyForEditor(parts.body) === bodyForEditor(body.current) : parts.body === body.current;
          if (sameText) {
            lastWritten.current = c;
            fm.current = parts.frontmatter;
            body.current = parts.body;
            setDoc(parts);
          } else load(c);
        })
        .catch(() => setDoc("missing"));
    }
    api.backlinks(shownPath).then(setBacklinks).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on disk changes, not on page switches
  }, [refreshKey, load]);

  // Opened from a search on its contents: shows where they are, as ⌘F would (see findOnOpen).
  // Waits for this page's editor; a search that only matched the title shows nothing.
  useEffect(() => {
    if (p.mode !== "page" && p.mode !== undefined) return;
    if (shownPath !== p.path || doc === null || doc === "missing") return;
    let frame = 0;
    let tries = 0;
    const attempt = () => {
      const editor = editorRef.current;
      if (!editor || editor.isDestroyed || !editor.view.dom.isConnected) {
        if (tries++ < 60) frame = requestAnimationFrame(attempt);
        return;
      }
      const query = takeFindRequest(shownPath);
      if (query && findMatches(editor.state.doc, query).length) setFinding((n) => (n ?? 0) + 1);
    };
    const onRequest = () => {
      cancelAnimationFrame(frame);
      tries = 0;
      attempt();
    };
    attempt();
    window.addEventListener(FIND_REQUEST, onRequest);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener(FIND_REQUEST, onRequest);
    };
  }, [p.mode, p.path, shownPath, editorKey, doc === null || doc === "missing"]);

  // Back on a page: to where it was scrolled. Pinned to the text that was at the top of the view, it
  // stays there while the page settles (images, code output, toggles and the like drawn taller or
  // shorter than at first), for a few seconds or until you scroll, click or type yourself.
  useLayoutEffect(() => {
    const place = restoreTo.current;
    const el = scroller.current;
    if (!place || !el) return;
    restoreTo.current = null;
    // This tab's place on the page from now on, even if it's never scrolled here.
    places.set(placeKey(shownTab.current, pathRef.current), place);
    restoring.current = true;
    const until = performance.now() + (place.pos === null ? 1000 : 3000);
    let frame = 0;
    /** Where this restore last scrolled to: a scroll anywhere else is someone else's (see moved). */
    let mine = el.scrollTop;
    /** Scrolls to the place; with no text to pin to, whether the scroll offset is reached. */
    const pin = () => {
      const editor = editorRef.current;
      const view = editor && !editor.isDestroyed ? editor.view : null;
      if (place.pos !== null && view?.dom.isConnected && el.contains(view.dom)) {
        const at = view.coordsAtPos(Math.min(place.pos, view.state.doc.content.size));
        const off = at.top - el.getBoundingClientRect().top - place.offset;
        if (Math.abs(off) >= 1) el.scrollTop += off;
        mine = el.scrollTop;
        return false;
      }
      el.scrollTop = place.top;
      mine = el.scrollTop;
      return place.pos === null && Math.abs(mine - place.top) <= 1;
    };
    const events = ["wheel", "pointerdown", "keydown", "touchstart"] as const;
    const stop = () => {
      cancelAnimationFrame(frame);
      events.forEach((t) => window.removeEventListener(t, stop, true));
      el.removeEventListener("scroll", moved);
      restoring.current = false;
    };
    // Scrolled by something else (the outline, a jump to a match, another script): that place wins.
    const moved = () => {
      if (Math.abs(el.scrollTop - mine) <= 1) return;
      stop();
      keepPlace();
    };
    events.forEach((t) => window.addEventListener(t, stop, true));
    el.addEventListener("scroll", moved, { passive: true });
    const step = () => {
      if (pin() || performance.now() > until) return stop();
      frame = requestAnimationFrame(step);
    };
    step();
    return stop;
  }, [editorKey, shownPath, restoreTick]);

  // Another tab: each keeps its own place on each page. Showing the same page as the last tab, nothing
  // loads, so its place there is restored now; a different page restores it once loaded (above).
  useLayoutEffect(() => {
    if (tabRef.current === p.tabKey) return;
    const here = placeHere();
    if (here && !restoring.current) places.set(placeKey(shownTab.current, pathRef.current), here);
    tabRef.current = p.tabKey;
    if (p.path !== pathRef.current) return;
    shownTab.current = p.tabKey;
    restoreTo.current = placeOf(p.tabKey, p.path) ?? here ?? AT_TOP;
    setRestoreTick((n) => n + 1);
  }, [p.tabKey, p.path]);

  const patch = (values: Record<string, unknown>) => {
    fm.current = patchFrontmatter(fm.current, values);
    setDoc({ frontmatter: fm.current, body: body.current });
    scheduleSave(0);
  };

  /**
   * Turns a database's own page back into an ordinary page: its views and property definitions go,
   * its text stays, and its rows stay as sub-pages (keeping their values in their frontmatter). The
   * toast's Undo puts the database back as it was.
   */
  const removeDatabase = async () => {
    await flush();
    const target = pathRef.current;
    const before = await api.readNote(target);
    const parts = splitNote(before);
    const next = joinNote(patchFrontmatter(parts.frontmatter, { type: null }), withoutSchema(parts.body));
    await api.writeNote(target, next);
    if (pathRef.current === target) load(next);
    const notesNow = await refresh();
    const rows = notesNow.filter((n) => parentOf(n.path) === target).length;
    toast({
      message: rows ? `Deleted the database; its ${rows === 1 ? "row stays as a sub-page" : `${rows} rows stay as sub-pages`}` : "Deleted the database",
      action: {
        label: "Undo",
        run: async () => {
          await api.writeNote(target, before);
          if (pathRef.current === target) load(before);
          await refresh();
        },
      },
    });
  };
  const removeRef = useRef(removeDatabase);
  removeRef.current = removeDatabase;
  const ownDatabase = useMemo(() => ({ path: shownPath, remove: () => void removeRef.current() }), [shownPath]);

  const path = shownPath;

  const commitTitle = async () => {
    const next = titleRef.current.trim();
    const current = pageTitle(path, fm.current);
    if (!next || next === current) return setTitle(current);
    await flush();
    const oldPath = path;
    const newPath = await api.renameNote(oldPath, next);
    if (newPath === oldPath) {
      // Only the name in the frontmatter changed (the file name was taken): take it in, so the
      // next save doesn't write the old one back.
      const content = await api.readNote(path);
      lastWritten.current = content;
      fm.current = splitNote(content).frontmatter;
      setDoc({ frontmatter: fm.current, body: body.current });
      setTitle(pageTitle(path, fm.current));
      await refresh();
      return;
    }
    p.onRenamed(oldPath, newPath);
  };

  const values = useMemo(() => (doc && doc !== "missing" ? readFrontmatter(doc.frontmatter) : {}), [doc]);
  const meta = notes.find((n) => n.path === path);
  // Use this page's live frontmatter (it may not be saved yet) for its own flag.
  const ownAi = values.ai === true || values.ai === false ? values.ai : null;
  const ai = aiAccess(path, notes.map((n) => (n.path === path ? { ...n, ai: ownAi } : n)), aiPolicy);
  const parent = parentOf(path);
  const parentIsDb = !!parent && notes.find((n) => n.path === parent)?.kind === "database";
  const isDb = values.type === "database";
  // The page's text: all of its body; on a database's own page, its views are a block in it.
  const editor =
    doc && doc !== "missing" ? (
      <PageContext.Provider value={path}>
        <OwnDatabase.Provider value={isDb ? ownDatabase : null}>
        <Editor
          key={`${path}:${editorKey}`}
          editorRef={editorRef}
          initial={isDb ? bodyForEditor(doc.body) : doc.body}
          onChange={(md) => {
            body.current = isDb ? bodyFromEditor(md, body.current) : md;
            scheduleSave();
          }}
          onOpenLink={(target, newTab) => {
            const hit = resolveWikiLink(target, notesRef.current);
            // A link on the right side of a split view opens there, keeping the left side as it is.
            if (hit) openPage(hit.path, { newTab, side: p.mode === "split" && !newTab });
            else createPage(null, target.split("#")[0]).then(openPage);
          }}
          getNotes={() => notesRef.current}
          createPage={async (t) => titleOf(await createPage(null, t))}
          page={{
            createSubpage: (title) => createPage(path, title),
            findSubpage: (title) => {
              const want = `${path.replace(/\.md$/, "")}/${title}.md`.toLowerCase();
              return notesRef.current.find((n) => n.path.toLowerCase() === want)?.path;
            },
            createDatabase: () => createDatabase(path),
          }}
        />
        </OwnDatabase.Provider>
      </PageContext.Provider>
    ) : null;

  if (doc === "missing") {
    return (
      <div ref={rootRef} data-page-view className="flex flex-1 flex-col">
        <TopBar {...p} path={path} meta={meta} saving={false} onMenu={setMenu} />
        <div className="grid flex-1 place-items-center text-sm text-muted">This page was moved or deleted.</div>
      </div>
    );
  }

  const icon = typeof values.icon === "string" ? values.icon : undefined;
  const cover = typeof values.cover === "string" ? values.cover : undefined;
  /** Where the cover image sits vertically, 0–100 (centred by default). */
  const coverY = typeof values.coverY === "number" ? Math.min(100, Math.max(0, values.coverY)) : 50;
  const tags = doc ? frontmatterTags(doc.frontmatter) : [];
  const font = values.font === "serif" || values.font === "mono" ? values.font : "default";
  const small = values.small === true;
  // The side peek and the right side of a split view: a narrower, simpler page.
  const peekMode = p.mode === "peek" || p.mode === "split";
  // A page's own `fullWidth` wins; otherwise databases and (per Settings → Appearance) pages fill the
  // window. The side peek stays its own width unless the page asks for full width.
  const fullWidthDefault = isDb || settings.fullWidth;
  const fullWidth = typeof values.fullWidth === "boolean" ? values.fullWidth : !peekMode && fullWidthDefault;
  const width = fullWidth ? "max-w-none px-24" : peekMode ? "max-w-none px-12" : "max-w-[708px] px-0";
  const emptyBody = doc && !isDb && !body.current.trim() && !parentIsDb;

  return (
    <div ref={rootRef} data-page-view className="flex min-w-0 flex-1 flex-col">
      <TopBar {...p} path={path} meta={meta} saving={saving} onMenu={setMenu} hiddenFromAi={!ai.visible} />

      <div className="relative min-h-0 flex-1">
      {!peekMode && !isDb && <Outline key={`${path}:${editorKey}`} scroller={scroller} />}
      {finding !== null && liveEditor && !liveEditor.isDestroyed && (
        <FindBar key={`find:${path}:${editorKey}`} editor={liveEditor} focusKey={finding} onClose={() => setFinding(null)} />
      )}
      <div
        ref={scroller}
        className="h-full overflow-y-auto"
        onScroll={() => keepPlace()}
        data-font={font}
        data-small={small || undefined}
        // Files dropped beside the text (its margins, the space below it, the title) still attach:
        // on a line of their own, by the line level with the pointer (see fileDropTarget).
        onDragOver={(e) => {
          const view = editorRef.current?.view;
          if (!view || view.isDestroyed || !draggingFiles(e) || view.dom.contains(e.target as Node)) return;
          e.preventDefault();
          showFileDrop(view, fileDropTarget(view, e.clientX, e.clientY, true));
        }}
        onDragLeave={(e) => {
          const view = editorRef.current?.view;
          if (view && !e.currentTarget.contains(e.relatedTarget as Node | null)) showFileDrop(view, null);
        }}
        onDrop={(e) => {
          const view = editorRef.current?.view;
          const files = Array.from(e.dataTransfer.files);
          if (view) showFileDrop(view, null);
          // Taken already: by the editor itself, or a drop zone such as the icon picker's.
          if (e.defaultPrevented || !files.length || !view || view.isDestroyed) return;
          e.preventDefault();
          void dropFiles(view, files, path, fileDropTarget(view, e.clientX, e.clientY, true), true);
        }}
        // A drag that starts beside the text (its margins, the space below it) draws a box: the
        // blocks it crosses are selected, ready to delete, copy or move (see blockSelect.ts).
        onMouseDown={(e) => {
          const editor = editorRef.current;
          const t = e.target as HTMLElement;
          if (e.button !== 0 || !editor || editor.isDestroyed || !editor.isEditable) return;
          if (t.closest(".ProseMirror, button, a, input, textarea, select, [contenteditable], [role=button], [data-popover], [data-table-controls], .drag-handle")) return;
          // Below the page's head (icon, title, properties), where its blocks are.
          if (e.clientY < editor.view.dom.getBoundingClientRect().top - 24) return;
          e.preventDefault();
          const start = { x: e.clientX, y: e.clientY };
          let drawing = false;
          const move = (ev: MouseEvent) => {
            if (!drawing && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
            drawing = true;
            setMarquee({ x0: start.x, y0: start.y, x1: ev.clientX, y1: ev.clientY });
            selectBlocksBetween(editor, Math.min(start.y, ev.clientY), Math.max(start.y, ev.clientY));
          };
          const up = () => {
            window.removeEventListener("mousemove", move);
            window.removeEventListener("mouseup", up);
            setMarquee(null);
          };
          window.addEventListener("mousemove", move);
          window.addEventListener("mouseup", up);
        }}
      >
        {cover && (
          <CoverBox
            cover={cover}
            position={coverDraft ?? coverY}
            onPosition={coverDraft != null ? setCoverDraft : undefined}
            className="group/cover relative h-[30vh] max-h-[280px] min-h-[160px] w-full"
          >
            {coverDraft == null && typeof values.coverCredit === "string" && typeof values.coverCreditUrl === "string" && (
              <CoverCredit name={values.coverCredit} url={values.coverCreditUrl} />
            )}
            {coverDraft != null ? (
              <div className="absolute right-4 bottom-3 z-20 flex gap-1" onMouseDown={(e) => e.stopPropagation()}>
                <button
                  onClick={() => (patch({ coverY: coverDraft === 50 ? null : coverDraft }), setCoverDraft(null))}
                  className="rounded-md bg-raised px-2 py-1 text-xs font-medium text-ink shadow-sm hover:bg-hover"
                >
                  Save position
                </button>
                <button onClick={() => setCoverDraft(null)} className="rounded-md bg-raised/90 px-2 py-1 text-xs text-muted shadow-sm hover:bg-raised">
                  Cancel
                </button>
              </div>
            ) : (
              // Above the page head, which overlaps the cover's bottom edge (the icon sits on it):
              // otherwise reaching for these buttons would leave the cover and hide them.
            <div className="absolute right-4 bottom-3 z-20 flex gap-1 opacity-0 transition-opacity group-hover/cover:opacity-100 hover:opacity-100 focus-within:opacity-100">
              <button onClick={(e) => (setCoverAnchor(e.currentTarget), setPicker("cover"))} className="rounded-md bg-raised/90 px-2 py-1 text-xs text-muted shadow-sm hover:bg-raised">
                Change cover
              </button>
              {!/^(gradient|color)_/.test(cover) && (
                <button onClick={() => setCoverDraft(coverY)} title="Drag the image up or down" className="rounded-md bg-raised/90 px-2 py-1 text-xs text-muted shadow-sm hover:bg-raised">
                  Reposition
                </button>
              )}
              <button onClick={() => patch({ cover: null, coverY: null, coverCredit: null, coverCreditUrl: null })} className="rounded-md bg-raised/90 px-2 py-1 text-xs text-muted shadow-sm hover:bg-raised">
                Remove
              </button>
            </div>
            )}
          </CoverBox>
        )}

        <div className={`mx-auto w-full ${width} ${peekMode ? "pt-6" : cover ? "pt-0" : "pt-4"} pb-[30vh]`}>
          <div className="group/head relative">
            {icon && (
              <button
                onClick={() => setPicker("icon")}
                className={`relative z-10 -ml-1 block rounded-lg p-1 leading-none hover:bg-hover ${cover ? "-mt-[42px]" : ""}`}
              >
                <PageIcon icon={icon} size={peekMode ? 52 : 78} />
              </button>
            )}
            <div className="flex h-8 items-end gap-0.5 text-sm text-faint opacity-0 transition-opacity group-hover/head:opacity-100">
              {!icon && <HeadButton icon={<SmilePlus size={15} />} label="Add icon" onClick={() => setPicker("icon")} />}
              {!cover && <HeadButton icon={<ImageIcon size={15} />} label="Add cover" onClick={() => (patch({ cover: photoCover(), coverCredit: null, coverCreditUrl: null }), setCoverDraft(50))} />}
              {tags.length === 0 && !addingTag && !isDb && <HeadButton icon={<Tag size={14} />} label="Add tags" onClick={() => setAddingTag(true)} />}
            </div>
            {picker === "icon" && (
              <IconPicker
                page={path}
                current={icon}
                onClose={() => setPicker(null)}
                onPick={(i) => {
                  setPicker(null);
                  patch({ icon: i });
                }}
              />
            )}
            {picker === "cover" && (
              <CoverPicker
                anchor={coverAnchor}
                onClose={() => setPicker(null)}
                onPick={(c, credit) => {
                  setPicker(null);
                  patch({ cover: c, coverY: null, coverCredit: credit?.name ?? null, coverCreditUrl: credit?.url ?? null });
                  // A new photo goes straight into reposition mode, to frame it.
                  if (!/^(gradient|color)_/.test(c)) setCoverDraft(50);
                }}
              />
            )}
          </div>

          <TitleField
            value={title}
            onChange={setTitle}
            onCommit={commitTitle}
            onEnter={(before, after) => {
              const editor = editorRef.current;
              if (!editor) return false;
              // As in Notion: Enter starts a new first block, taking any title text after the cursor.
              if (after) setTitle(before);
              editor
                .chain()
                .insertContentAt(0, { type: "paragraph", content: after ? [{ type: "text", text: after }] : [] })
                .setTextSelection(1)
                .focus()
                .run();
              return true;
            }}
            onArrowDown={() => {
              const editor = editorRef.current;
              if (!editor) return false;
              editor.commands.focus("start");
              return true;
            }}
            className={`page-title w-full bg-transparent leading-[1.2] font-bold text-ink outline-none placeholder:text-[var(--placeholder)] ${peekMode ? "text-[calc(32px*var(--text-zoom,1))]" : "text-[calc(40px*var(--text-zoom,1))]"}`}
          />

          {(tags.length > 0 || addingTag) && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <Tag size={14} className="mr-1 text-faint" />
              {tags.map((t) => (
                <span key={t} style={{ background: tagColor(labelColor(t)) }} className="group/tag flex items-center gap-0.5 rounded-[3px] py-0.5 pr-1 pl-1.5 text-[13px] text-ink">
                  {t}
                  <button onClick={() => patch({ tags: tags.filter((x) => x !== t) })} className="opacity-0 group-hover/tag:opacity-60">
                    <X size={11} />
                  </button>
                </span>
              ))}
              <TagInput autoFocus={addingTag} onAdd={(t) => !tags.includes(t) && patch({ tags: [...tags, t] })} onDone={() => setAddingTag(false)} />
            </div>
          )}

          {parentIsDb && doc && (
            <RowProperties dbPath={parent!} rowPath={path} frontmatter={doc.frontmatter} times={{ created: meta?.created ?? 0, modified: meta?.modified ?? 0 }} onPatch={patch} />
          )}
          {doc && (
            <PluginPagePanels
              page={{
                path,
                title: meta?.title ?? title,
                properties: values,
                isDatabase: !!isDb,
                database: parentIsDb ? parent! : null,
                setProperties: patch,
              }}
            />
          )}

          {/* On a database's own page the views are a block in the editor (DatabaseViews). */}
          <div className="relative mt-2">
            {/* relative: the block handle positions against this box, so it scrolls with the text */}
            {editor}
            {emptyBody && (
              <EmptyPageStarters
                onDatabase={async (type) => {
                  const schema = defaultSchema();
                  schema.views = [{ ...schema.views[0], type, name: type === "table" ? "Table" : type === "board" ? "Board" : "Calendar" }];
                  if (type === "board") schema.views[0].groupBy = "Status";
                  if (type === "calendar") {
                    schema.properties.push({ name: "Date", type: "date" });
                    schema.views[0].dateProperty = "Date";
                  }
                  fm.current = patchFrontmatter(fm.current, { type: "database" });
                  body.current = writeSchema("", schema);
                  pending.current = true;
                  await flush();
                  load(joinNote(fm.current, body.current));
                }}
              />
            )}
          </div>

          {backlinks.length > 0 && !isDb && (
            <section className="mt-16 border-t border-line pt-4">
              <button
                onClick={toggleBacklinks}
                aria-expanded={showBacklinks}
                className="mb-2 flex items-center gap-1.5 rounded-md px-1 py-0.5 text-xs font-medium text-faint hover:bg-hover hover:text-muted"
              >
                <Link2 size={13} /> {backlinks.length} backlink{backlinks.length > 1 ? "s" : ""}
                <ChevronRight size={13} className={`transition-transform ${showBacklinks ? "rotate-90" : ""}`} />
              </button>
              {showBacklinks && backlinks.map((b) => (
                <button
                  key={b.path}
                  onClick={(e) => (wantsNewTab(e) ? openPage(b.path, { newTab: true }) : p.mode === "split" ? openPage(b.path, { side: true }) : peekMode ? peek(b.path) : openPage(b.path))}
                  className="group/bl flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-muted hover:bg-hover"
                >
                  <span className="grid w-5 place-items-center">{b.icon ? <PageIcon icon={b.icon} size={16} /> : <FileText size={15} className="text-faint" />}</span>
                  <span className="flex-1 truncate text-ink">{b.title}</span>
                  <ArrowUpRight size={14} className="text-faint opacity-0 group-hover/bl:opacity-100" />
                </button>
              ))}
            </section>
          )}
        </div>
      </div>
      </div>

      {marquee && (
        <div
          className="block-marquee"
          style={{ left: Math.min(marquee.x0, marquee.x1), top: Math.min(marquee.y0, marquee.y1), width: Math.abs(marquee.x1 - marquee.x0), height: Math.abs(marquee.y1 - marquee.y0) }}
        />
      )}
      {menu && (
        <PageMenu
          anchor={menu}
          values={values}
          fullWidth={typeof values.fullWidth === "boolean" ? values.fullWidth : fullWidthDefault}
          fullWidthDefault={fullWidthDefault}
          words={body.current.split(/\s+/).filter(Boolean).length}
          meta={meta}
          onClose={() => setMenu(null)}
          onPatch={patch}
          onDuplicate={async () => {
            await flush();
            openPage(await api.duplicateNote(path));
          }}
          onDelete={() => p.onDeleted(path)}
          onCopyPath={() => navigator.clipboard.writeText(`[[${titleOf(path)}]]`)}
          ai={ai}
          onAi={(visible) => {
            // Smallest override: none if the page would already be in that state without its own flag.
            const inherited = aiAccess(path, notes.map((n) => (n.path === path ? { ...n, ai: null } : n)), aiPolicy);
            patch({ ai: inherited.visible === visible ? null : visible });
          }}
          favorite={p.favorite}
          onToggleFavorite={p.onToggleFavorite}
        />
      )}
    </div>
  );
}

function HeadButton({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex h-7 items-center gap-1.5 rounded-md px-2 hover:bg-hover hover:text-muted">
      {icon} {label}
    </button>
  );
}

function TopBar(p: Props & { meta?: NoteMeta; saving: boolean; onMenu: (el: HTMLElement) => void; hiddenFromAi?: boolean }) {
  const { notes, openPage } = useVault();
  const crumbs = ancestorKeys(p.path).map((key) => {
    const note = notes.find((n) => n.path === `${key}.md`);
    return { key, title: note?.title ?? key.split("/").pop()!, note };
  });
  const peekMode = p.mode === "peek" || p.mode === "split";

  return (
    <header
      data-tauri-drag-region
      className="flex h-11 shrink-0 items-center gap-1 px-3 text-sm"
    >
      {peekMode ? (
        <div className="flex min-w-0 flex-1 items-center gap-0.5 text-muted">
          <button onClick={p.onClose} title={p.mode === "split" ? "Close this side" : "Close"} className="grid size-7 shrink-0 place-items-center rounded-md hover:bg-hover">
            {p.mode === "split" ? <X size={16} /> : <ChevronsRight size={17} />}
          </button>
          <button onClick={() => openPage(p.path)} title="Open as full page" className="grid size-7 shrink-0 place-items-center rounded-md hover:bg-hover">
            <Maximize2 size={15} />
          </button>
          {p.mode === "split" && (
            <span className="flex min-w-0 items-center gap-1 px-1.5 text-ink">
              {p.meta?.icon && <PageIcon icon={p.meta.icon} size={16} />}
              <span className="truncate">{p.meta?.title ?? titleOf(p.path)}</span>
            </span>
          )}
        </div>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-0.5 text-ink" data-tauri-drag-region>
          {crumbs.map((c) => (
            <span key={c.key} className="flex min-w-0 items-center gap-0.5">
              <button
                disabled={!c.note}
                onClick={(e) => c.note && openPage(c.note.path, { newTab: wantsNewTab(e) })}
                className="flex min-w-0 items-center gap-1 rounded px-1.5 py-0.5 enabled:hover:bg-hover"
              >
                {c.note?.icon && <PageIcon icon={c.note.icon} size={16} />}
                <span className="truncate">{c.title}</span>
              </button>
              <span className="text-faint">/</span>
            </span>
          ))}
          <span className="flex min-w-0 items-center gap-1 px-1.5">
            {p.meta?.icon && <PageIcon icon={p.meta.icon} size={16} />}
            <span className="truncate">{p.meta?.title ?? titleOf(p.path)}</span>
          </span>
        </div>
      )}
      {p.hiddenFromAi && (
        <span title="AI agents can't see this page" className="flex shrink-0 items-center gap-1 rounded-full bg-hover px-2 py-0.5 text-xs text-muted">
          <EyeOff size={12} /> Hidden from AI
        </span>
      )}
      <span className="px-2 text-sm whitespace-nowrap text-faint">
        {p.saving ? "Saving…" : p.meta ? `Edited ${timeAgo(p.meta.modified / 1000)}` : ""}
      </span>
      {!peekMode && (
        <>
          <button
            onClick={p.onToggleHistory}
            title="Page history"
            className={`grid size-7 place-items-center rounded-md ${p.historyOpen ? "bg-hover text-ink" : "text-muted hover:bg-hover"}`}
          >
            <History size={16} />
          </button>
          <button
            onClick={p.onToggleFavorite}
            title={p.favorite ? "Remove from Favorites" : "Add to Favorites"}
            className="grid size-7 place-items-center rounded-md text-muted hover:bg-hover"
          >
            <Star size={16} className={p.favorite ? "fill-[#f6c050] text-[#f6c050]" : ""} />
          </button>
          <button
            onClick={p.onToggleTerminal}
            title="Terminal beside the page (⌘J)"
            className={`grid size-7 place-items-center rounded-md ${p.terminalOpen ? "bg-hover text-ink" : "text-muted hover:bg-hover"}`}
          >
            <SquareTerminal size={16} />
          </button>
        </>
      )}
      <button onClick={(e) => p.onMenu(e.currentTarget)} className="grid size-7 place-items-center rounded-md text-muted hover:bg-hover">
        <MoreHorizontal size={17} />
      </button>
    </header>
  );
}

function PageMenu({
  anchor,
  values,
  fullWidth,
  fullWidthDefault,
  words,
  meta,
  favorite,
  onToggleFavorite,
  onClose,
  onPatch,
  onDuplicate,
  onDelete,
  onCopyPath,
  ai,
  onAi,
}: {
  anchor: HTMLElement;
  values: Record<string, unknown>;
  /** Whether the page is full width (outside the side peek), and whether it would be without its own flag. */
  fullWidth: boolean;
  fullWidthDefault: boolean;
  words: number;
  meta?: NoteMeta;
  favorite?: boolean;
  onToggleFavorite?: () => void;
  onClose: () => void;
  onPatch: (v: Record<string, unknown>) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onCopyPath: () => void;
  ai: AiAccess;
  onAi: (visible: boolean) => void;
}) {
  const font = values.font ?? "default";
  const fonts: [string, string, string][] = [
    ["default", "Default", "font-sans"],
    ["serif", "Serif", "font-serif"],
    ["mono", "Mono", "font-mono"],
  ];
  const act = (fn: () => void) => () => {
    fn();
    onClose();
  };
  return (
    <Popover anchor={anchor} placement="bottom-end" onClose={onClose} className="w-64 p-1">
      <MenuSection label="Style" />
      <div className="grid grid-cols-3 gap-1 px-1 pb-1">
        {fonts.map(([id, label, cls]) => (
          <button
            key={id}
            onClick={() => onPatch({ font: id === "default" ? null : id })}
            className={`flex flex-col items-center rounded-md py-1.5 hover:bg-hover ${font === id ? "text-[var(--blue)]" : "text-ink"}`}
          >
            <span className={`text-2xl ${cls}`}>Ag</span>
            <span className="text-xs text-muted">{label}</span>
          </button>
        ))}
      </div>
      <MenuItem label="Small text" right={<Toggle on={values.small === true} />} onClick={() => onPatch({ small: values.small === true ? null : true })} />
      <MenuItem
        label="Full width"
        right={<Toggle on={fullWidth} />}
        // Smallest override: none when the page would already be that wide without its own flag.
        onClick={() => onPatch({ fullWidth: !fullWidth === fullWidthDefault ? null : !fullWidth })}
      />
      <MenuDivider />
      {ai.source === "parent" && !ai.visible ? (
        <div className="px-2 py-1.5 text-xs leading-relaxed text-muted">
          <span className="flex items-center gap-1.5 font-medium text-ink">
            <EyeOff size={14} /> Hidden from AI agents
          </span>
          Because “{ai.from?.title}” is hidden. Sub-pages follow their parent.
        </div>
      ) : (
        <MenuItem icon={<Bot size={15} />} label="Visible to AI agents" right={<Toggle on={ai.visible} />} onClick={() => onAi(!ai.visible)} />
      )}
      <MenuDivider />
      {onToggleFavorite && <MenuItem icon={<Star size={15} />} label={favorite ? "Remove from Favorites" : "Add to Favorites"} onClick={act(onToggleFavorite)} />}
      <MenuItem icon={<Link2 size={15} />} label="Copy link" hint="[[…]]" onClick={act(onCopyPath)} />
      <MenuItem icon={<Copy size={15} />} label="Duplicate" onClick={act(onDuplicate)} />
      <MenuItem icon={<Trash2 size={15} />} label="Move to Trash" danger onClick={act(onDelete)} />
      <MenuDivider />
      <div className="px-2 py-1 text-xs leading-relaxed text-faint">
        Word count: {words.toLocaleString()}
        {meta && (
          <>
            <br />
            Last edited {timeAgo(meta.modified / 1000)}
            <br />
            {meta.path}
          </>
        )}
      </div>
    </Popover>
  );
}

function EmptyPageStarters({ onDatabase }: { onDatabase: (type: "table" | "board" | "calendar") => void }) {
  const items = [
    { type: "table" as const, label: "Table", icon: <Table2 size={16} /> },
    { type: "board" as const, label: "Board", icon: <KanbanSquare size={16} /> },
    { type: "calendar" as const, label: "Calendar", icon: <Calendar size={16} /> },
  ];
  return (
    <div className="mt-6 text-sm text-faint">
      <div className="mb-1 px-1">Get started with</div>
      {items.map((i) => (
        <button key={i.type} onClick={() => onDatabase(i.type)} className="flex h-8 w-full items-center gap-2 rounded-md px-1 text-muted hover:bg-hover">
          <span className="text-faint">{i.icon}</span> {i.label}
        </button>
      ))}
    </div>
  );
}

function TagInput({ autoFocus, onAdd, onDone }: { autoFocus: boolean; onAdd: (t: string) => void; onDone: () => void }) {
  const [value, setValue] = useState("");
  return (
    <input
      autoFocus={autoFocus}
      value={value}
      onChange={(e) => setValue(e.target.value.replace(/[,[\]#]/g, ""))}
      onKeyDown={(e) => {
        if (e.key === "Enter" && value.trim()) {
          onAdd(value.trim());
          setValue("");
        }
        if (e.key === "Escape") (e.target as HTMLInputElement).blur();
      }}
      onBlur={() => {
        if (value.trim()) onAdd(value.trim());
        setValue("");
        onDone();
      }}
      placeholder="Add tag…"
      className="w-20 bg-transparent text-xs text-ink outline-none placeholder:text-faint"
    />
  );
}

/** The page title: wraps onto more lines as needed (a one-line input would cut long titles off). */
function TitleField({
  value,
  onChange,
  onCommit,
  onEnter,
  onArrowDown,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  onCommit: () => void;
  /** Enter, with the title split at the cursor; returns false when there's no page text to go to. */
  onEnter: (before: string, after: string) => boolean;
  onArrowDown: () => boolean;
  className: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    // Rewrap when the page gets narrower or wider (sidebar, peek, window size); height changes are ours.
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => el.clientWidth !== width && ((width = el.clientWidth), fit()));
    ro.observe(el);
    return () => ro.disconnect();
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      // A title is one line: pasted line breaks become spaces, Enter saves.
      onChange={(e) => onChange(e.target.value.replace(/\s*\n\s*/g, " "))}
      onBlur={onCommit}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        const el = e.currentTarget;
        if (e.key === "Enter") {
          e.preventDefault();
          const before = value.slice(0, el.selectionStart).trimEnd();
          const after = value.slice(el.selectionEnd).trim();
          // Leaving the title (blur) saves it.
          if (!onEnter(before || value, before ? after : "")) el.blur();
        }
        // ↓ goes to the start of the page.
        if (e.key === "ArrowDown" && !e.shiftKey && el.selectionStart === el.selectionEnd && onArrowDown()) e.preventDefault();
      }}
      placeholder="Untitled"
      className={`block resize-none overflow-hidden ${className}`}
    />
  );
}
