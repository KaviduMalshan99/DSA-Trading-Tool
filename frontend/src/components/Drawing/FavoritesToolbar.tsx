import { useEffect, useRef, useState, memo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useDrawingTools } from '../../store/drawingStore';
import { useActivePaneToolAllowed, TOOL_NOT_ALLOWED_TITLE } from '../../store/drawingPanes';
import { ALL_TOOL_ICON, ALL_TOOL_LABEL } from './DrawingToolbar';

function GripIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
      <circle cx="8" cy="6" r="1.6" /><circle cx="16" cy="6" r="1.6" />
      <circle cx="8" cy="12" r="1.6" /><circle cx="16" cy="12" r="1.6" />
      <circle cx="8" cy="18" r="1.6" /><circle cx="16" cy="18" r="1.6" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round">
      <line x1="5" y1="5" x2="15" y2="15" />
      <line x1="15" y1="5" x2="5" y2="15" />
    </svg>
  );
}

const DEFAULT_POS = { x: 280, y: 12 };

// TradingView-style floating "Favorites" strip — every tool starred from a
// dropdown's options list shows up here as a one-click shortcut. It's a free
// floating bar (not docked to the sidebar) so it can be dragged anywhere over
// the chart, same as TradingView's; position persists in the drawing store.
export const FavoritesToolbar = memo(function FavoritesToolbar() {
  const {
    favoriteTools, favoritesBarOpen, favoritesBarPos, setFavoritesBarPos, toggleFavoritesBar,
    activeTool, setTool,
  } = useDrawingTools(useShallow((s) => ({
    favoriteTools: s.favoriteTools, favoritesBarOpen: s.favoritesBarOpen, favoritesBarPos: s.favoritesBarPos,
    setFavoritesBarPos: s.setFavoritesBarPos, toggleFavoritesBar: s.toggleFavoritesBar,
    activeTool: s.activeTool, setTool: s.setTool,
  })));
  // Candle-only tools are greyed out while an indicator panel is the active pane.
  const toolAllowed = useActivePaneToolAllowed();
  const [dragPos, setDragPos] = useState(favoritesBarPos ?? DEFAULT_POS);
  const draggingRef = useRef(false);
  const offsetRef = useRef({ dx: 0, dy: 0 });

  useEffect(() => {
    if (favoritesBarPos) setDragPos(favoritesBarPos);
  }, [favoritesBarPos]);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingRef.current) return;
      const x = Math.max(4, Math.min(e.clientX - offsetRef.current.dx, window.innerWidth - 48));
      const y = Math.max(4, Math.min(e.clientY - offsetRef.current.dy, window.innerHeight - 40));
      setDragPos({ x, y });
    };
    const onUp = () => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      document.body.style.cursor = '';
      setDragPos((p) => { setFavoritesBarPos(p); return p; });
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [setFavoritesBarPos]);

  if (!favoritesBarOpen || favoriteTools.length === 0) return null;

  const onGripMouseDown = (e: React.MouseEvent) => {
    draggingRef.current = true;
    offsetRef.current = { dx: e.clientX - dragPos.x, dy: e.clientY - dragPos.y };
    document.body.style.cursor = 'grabbing';
    e.preventDefault();
  };

  return (
    <div
      data-drawing-overlay="favorites-bar"
      className="fixed flex items-center gap-0.5 py-1 px-1 select-none"
      style={{
        left: dragPos.x,
        top: dragPos.y,
        zIndex: 80,
        background: 'var(--bg-panel)',
        border: '1px solid var(--border-color-soft)',
        borderRadius: 6,
        boxShadow: '0 4px 12px rgba(0,0,0,0.45)',
      }}
    >
      <div
        onMouseDown={onGripMouseDown}
        title="Drag to move"
        className="w-5 h-9 flex items-center justify-center cursor-grab text-[var(--text-muted)] hover:text-[var(--text-primary)]"
      >
        <GripIcon />
      </div>

      <div className="w-px h-5 bg-[var(--border-color-soft)] mx-0.5" />

      {favoriteTools.map((tool) => {
        const allowed = toolAllowed(tool);
        return (
          <button
            key={tool}
            title={allowed ? ALL_TOOL_LABEL[tool] ?? tool : TOOL_NOT_ALLOWED_TITLE}
            aria-disabled={!allowed || undefined}
            onClick={allowed ? () => setTool(tool) : undefined}
            className={`
              w-9 h-9 flex items-center justify-center rounded transition-colors [&_svg]:w-5 [&_svg]:h-5
              ${activeTool === tool
                ? 'bg-[var(--accent)] text-[var(--accent-foreground)]'
                : allowed
                  ? 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                  : 'text-[var(--text-muted)]'}
              ${allowed ? '' : 'opacity-40 cursor-not-allowed'}
            `}
          >
            {ALL_TOOL_ICON[tool]}
          </button>
        );
      })}

      <div className="w-px h-5 bg-[var(--border-color-soft)] mx-0.5" />

      <button
        title="Close Favorites Toolbar"
        onClick={toggleFavoritesBar}
        className="w-6 h-6 flex items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
      >
        <CloseIcon />
      </button>
    </div>
  );
});
