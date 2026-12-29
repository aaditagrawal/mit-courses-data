import { GraphControls } from "@/components/GraphControls";
import { styleClass } from "@/styles/classes";
export function ExploreGraph() {
  return (
    <div className={styleClass("componentsNetworkGraphStyle1")}>
      <div id="map" className={styleClass("componentsNetworkGraphStyle2")}>
        <div
          id="view"
          className="vis-network"
          tabIndex={0}
          role="application"
          aria-label="Course map. Use arrow keys to pan, plus and minus to zoom, and Home to reset."
        >
          <canvas />
        </div>
      </div>
      <GraphControls />
    </div>
  );
}
