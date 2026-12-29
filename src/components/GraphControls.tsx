import { ChevronUp, Circle, Diamond, Maximize, Minus, Plus } from "lucide-react";

interface GraphControlsProps {
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onFit?: () => void;
}

// The static renderer attaches listeners by ID. The Next renderer supplies callbacks.
export function GraphControls({ onZoomIn, onZoomOut, onFit }: GraphControlsProps) {
  return (
    <div id="graph-controls">
      <details>
        <summary>
          Controls
          <ChevronUp size={16} aria-hidden="true" />
        </summary>
        <div id="graph-guide">
          <p>Drag a node to pull its connections. Drag empty space to pan.</p>
          <p>Scroll or pinch to zoom. Select a course to open it.</p>
          <p>Use the arrow keys to pan and + or − to zoom.</p>
          <ul>
            <li>
              <Circle size={11} fill="currentColor" aria-hidden="true" /> Courses and department
              hubs
            </li>
            <li>
              <Diamond size={12} fill="currentColor" aria-hidden="true" /> Degree programs
            </li>
          </ul>
        </div>
      </details>
      <fieldset aria-label="Graph view">
        <button
          id="graph-out"
          type="button"
          aria-label="Zoom out"
          title="Zoom out"
          onClick={onZoomOut}
        >
          <Minus size={18} aria-hidden="true" />
        </button>
        <button id="graph-in" type="button" aria-label="Zoom in" title="Zoom in" onClick={onZoomIn}>
          <Plus size={18} aria-hidden="true" />
        </button>
        <button
          id="graph-fit"
          type="button"
          aria-label="Fit graph to view"
          title="Fit graph to view"
          onClick={onFit}
        >
          <Maximize size={17} aria-hidden="true" />
        </button>
      </fieldset>
    </div>
  );
}
