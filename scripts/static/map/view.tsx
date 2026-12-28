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
          aria-label="Course map. Use arrow keys to pan and plus and minus to zoom."
        >
          <canvas />
        </div>
      </div>
      <div className={styleClass("componentsNetworkGraphStyle5")}>
        <div className={styleClass("componentsNetworkGraphStyle6")}>Controls</div>
        <div>• Scroll to zoom</div>
        <div>• Drag to pan</div>
        <div>• Click node to view course</div>
        <div>• Hover for details</div>
        <div className={styleClass("componentsNetworkGraphStyle7")}>
          <div className={styleClass("componentsNetworkGraphStyle8")}>Node Types</div>
          <div>● Circles = Courses &amp; Dept Hubs</div>
          <div>◆ Diamonds = Degree Programs</div>
        </div>
      </div>
    </div>
  );
}
