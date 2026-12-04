import { ChevronLeft, ChevronRight, ChevronsRight, FileCode, FileText, PanelLeft, Puzzle, Plus, SquareTerminal, Table2, X } from "lucide-react";
import { useRef, useState } from "react";
import type { NoteMeta } from "../lib/api";
import { PageIcon } from "./PageIcon";
import { isTerminalPath } from "./TerminalView";
import { fileName, fileOfTab, isFileTab } from "../lib/fileTabs";
import { parseViewPath, useContributions } from "../plugins/runtime";
import { MenuDivider, MenuItem, Popover } from "./Popover";

type Props = {
  tabs: { id: number; path: string }[];
  active: number;
  notes: NoteMeta[];
  /** Leave room for the window's traffic lights (sidebar closed). */
  inset: boolean;
  onSelect: (i: number) => void;
  onClose: (i: number) => void;
  onCloseOthers: (i: number) => void;
  onCloseRight: (i: number) => void;
  /** A tab was dragged from place `from` to place `to`. */
  onMove: (from: number, to: number) => void;
  onNew: () => void;
  /** Opens a terminal tab (the user's shell, in the workspace folder). */
  onNewTerminal: () => void;
  onBack?: () => void;
  onForward?: () => void;
  /** Shown while the sidebar is closed: opens it, and hovering peeks it. */
  onShowSidebar?: () => void;
  onPeekSidebar?: () => void;
};

/**
 * The tab strip, always shown above the page: back / forward, one tab per open page or terminal
 * (drag one along to reorder them), and + for a new tab (a terminal: ⌃` or a tab's right-click
 * menu). The active tab takes the page's colour so it reads as part of the page below it.
 */
export function TabBar(props: Props) {
  const { tabs, active, notes, inset, onSelect, onClose, onMove, onNew, onNewTerminal, onBack, onForward, onShowSidebar, onPeekSidebar } = props;
  // Right-clicking a tab: which one, and where.
  const [menu, setMenu] = useState<{ i: number; at: DOMRect } | null>(null);
  const { views } = useContributions();
  const run = (f: (i: number) => void) => () => (menu && f(menu.i), setMenu(null));
  const terminalTabs = tabs.filter((t) => isTerminalPath(t.path));

  // Dragging a tab along the strip: it follows the pointer, the others make room, and letting go
  // puts it there. Escape puts it back.
  const strip = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ from: number; to: number; dx: number; width: number } | null>(null);
  const startDrag = (e: React.MouseEvent, from: number) => {
    if ((e.target as HTMLElement).closest("button")) return;
    const rects = [...(strip.current?.querySelectorAll<HTMLElement>("[data-tab]") ?? [])].map((t) => t.getBoundingClientRect());
    const own = rects[from];
    if (!own || rects.length < 2) return;
    e.preventDefault();
    const x0 = e.clientX;
    let moving = false;
    let to = from;
    const move = (ev: MouseEvent) => {
      if (!moving && Math.abs(ev.clientX - x0) < 4) return;
      moving = true;
      // Not past the first tab or the last.
      const dx = Math.min(Math.max(ev.clientX - x0, rects[0].left - own.left), rects[rects.length - 1].right - own.right);
      // Past halfway across a neighbour, by its leading edge, it takes that neighbour's place.
      const edge = dx > 0 ? own.right + dx : own.left + dx;
      to = rects.filter((r, k) => k !== from && r.left + r.width / 2 < edge).length;
      setDrag({ from, to, dx, width: own.width });
    };
    const end = (drop: boolean) => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      window.removeEventListener("keydown", key, true);
      document.body.style.removeProperty("cursor");
      setDrag(null);
      if (drop && moving && to !== from) onMove(from, to);
    };
    const up = () => end(true);
    const key = (ev: KeyboardEvent) => ev.key === "Escape" && (ev.preventDefault(), ev.stopPropagation(), end(false));
    document.body.style.cursor = "default";
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    window.addEventListener("keydown", key, true);
  };
  /** Where tab `i` is drawn while one is dragged: the dragged one under the pointer, the ones it passed a place over. */
  const shift = (i: number): React.CSSProperties | undefined => {
    if (!drag) return undefined;
    const { from, to, dx, width } = drag;
    if (i === from) return { transform: `translateX(${dx}px)` };
    if (from < to && i > from && i <= to) return { transform: `translateX(${-width}px)` };
    if (to < from && i >= to && i < from) return { transform: `translateX(${width}px)` };
    return undefined;
  };
  return (
    <div
      data-tauri-drag-region
      className={`flex h-10 shrink-0 items-stretch border-b border-line bg-side transition-[padding] duration-[280ms] ease-[cubic-bezier(0.2,0,0,1)] ${inset ? "pl-[80px]" : ""}`}
    >
      <div data-tauri-drag-region className="flex shrink-0 items-center gap-0.5 border-r border-line px-2">
        {onShowSidebar && (
          <button
            onClick={onShowSidebar}
            onMouseEnter={onPeekSidebar}
            title="Open sidebar (⌘\)"
            className="group/menu grid size-7 place-items-center rounded-md text-muted hover:bg-hover"
          >
            <PanelLeft size={16} className="group-hover/menu:hidden" />
            <ChevronsRight size={16} className="hidden group-hover/menu:block" />
          </button>
        )}
        <button onClick={onBack} disabled={!onBack} title="Back (⌘[)" className="grid size-7 place-items-center rounded-md text-muted enabled:hover:bg-hover disabled:opacity-35">
          <ChevronLeft size={17} />
        </button>
        <button onClick={onForward} disabled={!onForward} title="Forward (⌘])" className="grid size-7 place-items-center rounded-md text-muted enabled:hover:bg-hover disabled:opacity-35">
          <ChevronRight size={17} />
        </button>
      </div>

      <div ref={strip} data-tauri-drag-region className="flex min-w-0 flex-1 items-stretch overflow-x-auto" style={{ scrollbarWidth: "none" }}>
        {tabs.map((tab, i) => {
          const note = notes.find((n) => n.path === tab.path);
          const plugin = parseViewPath(tab.path);
          const view = plugin && views.find((v) => v.pluginId === plugin.pluginId && v.id === plugin.viewId);
          const terminal = isTerminalPath(tab.path);
          const file = isFileTab(tab.path);
          // Terminals are numbered once there are several.
          const title = terminal
            ? `Terminal${terminalTabs.length > 1 ? ` ${terminalTabs.indexOf(tab) + 1}` : ""}`
            : file
              ? fileName(fileOfTab(tab.path))
              : plugin
                ? (view?.title ?? plugin.viewId)
                : (note?.title ?? tab.path.split("/").pop()!.replace(/\.md$/, ""));
          const on = i === active;
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={on}
              title={title}
              data-tab
              onMouseDown={(e) => e.button === 0 && (onSelect(i), startDrag(e, i))}
              // Middle-click closes, like a browser tab.
              onAuxClick={(e) => e.button === 1 && (e.preventDefault(), onClose(i))}
              onContextMenu={(e) => (e.preventDefault(), setMenu({ i, at: new DOMRect(e.clientX, e.clientY, 0, 0) }))}
              style={shift(i)}
              className={`group/tab relative flex w-60 min-w-28 shrink cursor-default items-center gap-2 border-r border-line pr-1.5 pl-3.5 text-[13px] ${
                // The active tab covers the strip's bottom border, joining the page below.
                on ? "-mb-px bg-surface text-ink" : "text-muted hover:bg-hover hover:text-ink"
              } ${drag?.from === i ? "z-10 shadow-pop" : drag ? "transition-transform duration-150" : ""}`}
            >
              <span className="grid size-4 shrink-0 place-items-center text-faint">
                {terminal ? (
                  <SquareTerminal size={14} />
                ) : file ? (
                  <FileCode size={14} />
                ) : plugin ? (
                  (view?.icon ?? <Puzzle size={14} />)
                ) : note?.icon ? (
                  <PageIcon icon={note.icon} size={15} />
                ) : note?.kind === "database" ? (
                  <Table2 size={14} />
                ) : (
                  <FileText size={14} />
                )}
              </span>
              <span className="min-w-0 flex-1 truncate">{title}</span>
              {/* A lone tab can't be closed: there would be no page left to show. */}
              {tabs.length > 1 && (
                <button
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={() => onClose(i)}
                  title="Close tab"
                  className="grid size-5 shrink-0 place-items-center rounded text-faint opacity-0 group-hover/tab:opacity-100 hover:bg-hover hover:text-ink"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          );
        })}
        <button onClick={onNew} title="New tab (⌘T)" className="grid w-10 shrink-0 place-items-center text-muted hover:bg-hover hover:text-ink">
          <Plus size={16} />
        </button>
        <div data-tauri-drag-region className="min-w-4 flex-1" />
      </div>

      {menu && (
        <Popover anchor={menu.at} onClose={() => setMenu(null)} className="w-52 p-1">
          <MenuItem icon={<Plus size={15} />} label="New tab" hint="⌘T" onClick={run(onNew)} />
          <MenuItem icon={<SquareTerminal size={15} />} label="New terminal" hint="⌃`" onClick={() => (setMenu(null), onNewTerminal())} />
          {tabs.length > 1 && (
            <>
              <MenuDivider />
              <MenuItem icon={<X size={15} />} label="Close tab" onClick={run(onClose)} />
              <MenuItem icon={<span />} label="Close other tabs" onClick={run(props.onCloseOthers)} />
              {menu.i < tabs.length - 1 && <MenuItem icon={<span />} label="Close tabs to the right" onClick={run(props.onCloseRight)} />}
            </>
          )}
        </Popover>
      )}
    </div>
  );
}
