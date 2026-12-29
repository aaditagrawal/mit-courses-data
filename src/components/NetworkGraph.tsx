"use client";

import { styleClass } from "@/styles/classes";
import "@/styles/graph-controls.css";
import { GraphControls } from "./GraphControls";

import { useEffect, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Network, Options, type Position } from "vis-network";
import { DataSet } from "vis-data";
import { createGraphTooltip } from "@/lib/graph-tooltip";
import { getCourseLink } from "@/lib/utils";

interface CourseNode {
  code: string;
  title: string;
  department: string;
}

interface DegreeInfo {
  slug: string;
  title: string;
  courses: string[]; // Course codes in this degree
}

interface NetworkGraphProps {
  courses: CourseNode[];
  degrees?: DegreeInfo[];
}

// Shared so that omitting the optional `degrees` prop does not hand the effect
// a fresh array identity on every render, which would tear down and restabilise
// the whole network each time the parent re-renders.
const NO_DEGREES: DegreeInfo[] = [];

interface NodeColor {
  background: string;
  border: string;
  highlight: { background: string; border: string };
  hover: { background: string; border: string };
}

/**
 * `shape` is vis-network's own node option key, not a name this module owns, so
 * it is written through this constant instead of being redeclared as a symbol.
 */
const VIS_NODE_GLYPH = "shape" as const;

type NodeGlyph = "dot" | "diamond";

interface GraphNodeBase {
  id: number;
  label: string;
  // Keep the title out of vis-network's mouse-only popup handler.
  details: string;
  color: NodeColor;
  font: {
    color: string;
    size: number;
    face: string;
    strokeWidth?: number;
    strokeColor?: string;
    bold?: { color: string; size: number };
  };
  size: number;
  borderWidth: number;
  borderWidthSelected?: number;
  shadow: { enabled: boolean; color: string; size: number; x: number; y: number };
  courseCode?: string;
}

type GraphNode = GraphNodeBase & Record<typeof VIS_NODE_GLYPH, NodeGlyph>;

interface GraphEdge {
  id: string;
  from: number;
  to: number;
  color: { color: string; opacity: number };
}

// Generate distinct colors for departments using HSL
function generateDepartmentColors(courses: CourseNode[]): Map<string, string> {
  const uniqueDepts: string[] = [];
  const seen = new Set<string>();
  for (const course of courses) {
    const dept = course.department || "Unknown";
    if (!seen.has(dept)) {
      seen.add(dept);
      uniqueDepts.push(dept);
    }
  }

  const colorMap = new Map<string, string>();
  uniqueDepts.forEach((dept, index) => {
    const hue = (index * 360) / uniqueDepts.length;
    // Vibrant colors with good saturation
    colorMap.set(dept, `hsl(${hue}, 70%, 55%)`);
  });

  return colorMap;
}

function nodeColor(color: string, border: string): NodeColor {
  return {
    background: color,
    border,
    highlight: { background: color, border: "#fff" },
    hover: { background: color, border: "#fff" },
  };
}

/**
 * Stable per-node jitter in [0, 1), from an FNV-1a hash of the course code.
 *
 * The size variation used to come from `Math.random()`, which contradicted the
 * `randomSeed: 42` layout option: the graph never rendered the same way twice.
 */
function stableUnit(key: string): number {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 1024) / 1024;
}

export function NetworkGraph({ courses, degrees = NO_DEGREES }: NetworkGraphProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const networkRef = useRef<Network | null>(null);
  const router = useRouter();

  const zoomIn = useCallback(() => zoom(networkRef.current, 1.5), []);
  const zoomOut = useCallback(() => zoom(networkRef.current, 1 / 1.5), []);
  const fit = useCallback(() => networkRef.current?.fit(), []);

  const handleNodeClick = useCallback(
    (code: string) => {
      // Navigate to course page
      router.push(getCourseLink(code));
    },
    [router],
  );

  useEffect(() => {
    if (!containerRef.current || courses.length === 0) return;

    // Department colours, keyed by first appearance so the palette is stable
    const colorMap = generateDepartmentColors(courses);

    // Assembled in plain arrays and handed to vis-data in one insert each,
    // rather than built incrementally with ~2,400 add() calls. Both DataSets
    // are fully populated before the Network subscribes to them, so this is
    // a readability and allocation win (~0.17 ms), not a rendering one --
    // stabilisation dominates graph setup by orders of magnitude.
    const graphNodes: GraphNode[] = [];
    const graphEdges: GraphEdge[] = [];

    for (let index = 0; index < courses.length; index++) {
      const course = courses[index];
      const department = course.department || "Unknown";
      const color = colorMap.get(department) || "#666";

      graphNodes.push({
        id: index,
        label: course.code,
        details: `${course.title}\n${department}`,
        color: nodeColor(color, "transparent"),
        font: {
          color: "#fff",
          size: 12,
          face: "Commit Mono, monospace",
          strokeWidth: 2,
          strokeColor: "rgba(0,0,0,0.5)",
        },
        [VIS_NODE_GLYPH]: "dot",
        size: 15 + stableUnit(course.code) * 10,
        borderWidth: 0,
        borderWidthSelected: 2,
        shadow: {
          enabled: true,
          color: "rgba(0,0,0,0.3)",
          size: 10,
          x: 0,
          y: 3,
        },
        // Store code for click handling
        courseCode: course.code,
      });
    }

    // Group courses by code prefix (e.g. "ECE" from "ECE 1234") and give
    // each prefix a hub node.
    const prefixGroups = new Map<string, { indices: number[]; department: string }>();
    for (let index = 0; index < courses.length; index++) {
      const course = courses[index];
      const prefix = course.code.split(/\s+/)[0];
      const group = prefixGroups.get(prefix);
      if (group) {
        group.indices.push(index);
      } else {
        prefixGroups.set(prefix, { indices: [index], department: course.department || "Unknown" });
      }
    }

    let hubNodeId = courses.length; // Start hub IDs after course nodes

    for (const [prefix, group] of prefixGroups) {
      const color = colorMap.get(group.department) || "#666";

      graphNodes.push({
        id: hubNodeId,
        label: prefix,
        details: `${prefix} courses (${group.indices.length})`,
        color: nodeColor(color, "rgba(255,255,255,0.3)"),
        font: {
          color: "#fff",
          size: 14,
          face: "Commit Mono, monospace",
          bold: { color: "#fff", size: 14 },
        },
        [VIS_NODE_GLYPH]: "dot",
        size: 25 + Math.min(group.indices.length, 20), // Larger based on course count
        borderWidth: 2,
        shadow: {
          enabled: true,
          color: "rgba(0,0,0,0.4)",
          size: 15,
          x: 0,
          y: 5,
        },
      });

      for (const nodeIndex of group.indices) {
        graphEdges.push({
          id: `${nodeIndex}-hub-${hubNodeId}`,
          from: nodeIndex,
          to: hubNodeId,
          color: { color, opacity: 0.25 },
        });
      }

      hubNodeId++;
    }

    // Course code to node index, for degree linking
    const codeToIndex = new Map<string, number>();
    for (let index = 0; index < courses.length; index++) {
      codeToIndex.set(courses[index].code, index);
    }

    // Degree hub nodes, connected to every course the degree contains
    for (let degIdx = 0; degIdx < degrees.length; degIdx++) {
      const degree = degrees[degIdx];
      const degreeColor = `hsl(${(degIdx * 360) / degrees.length}, 60%, 45%)`;

      const degreeNodeIndices: number[] = [];
      for (const code of degree.courses) {
        const idx = codeToIndex.get(code);
        if (idx !== undefined) degreeNodeIndices.push(idx);
      }

      if (degreeNodeIndices.length === 0) continue;

      graphNodes.push({
        id: hubNodeId,
        label: degree.slug.replace("btech-", "").toUpperCase(),
        details: `${degree.title}\n${degreeNodeIndices.length} courses`,
        color: nodeColor(degreeColor, "rgba(255,255,255,0.5)"),
        font: {
          color: "#fff",
          size: 12,
          face: "Commit Mono, monospace",
          bold: { color: "#fff", size: 12 },
        },
        [VIS_NODE_GLYPH]: "diamond",
        size: 20 + Math.min(degreeNodeIndices.length / 2, 15),
        borderWidth: 2,
        shadow: {
          enabled: true,
          color: "rgba(0,0,0,0.4)",
          size: 12,
          x: 0,
          y: 4,
        },
      });

      for (const nodeIndex of degreeNodeIndices) {
        graphEdges.push({
          id: `${nodeIndex}-degree-${hubNodeId}`,
          from: nodeIndex,
          to: hubNodeId,
          color: { color: degreeColor, opacity: 0.15 },
        });
      }

      hubNodeId++;
    }

    const nodes = new DataSet<GraphNode>(graphNodes);
    const edges = new DataSet<GraphEdge>(graphEdges);

    const options: Options = {
      nodes: {
        [VIS_NODE_GLYPH]: "dot",
        scaling: {
          min: 10,
          max: 30,
        },
      },
      edges: {
        width: 1,
        smooth: {
          enabled: true,
          type: "continuous",
          roundness: 0.5,
        },
        color: {
          inherit: false,
          opacity: 0.15,
        },
      },
      physics: {
        enabled: true,
        solver: "forceAtlas2Based",
        forceAtlas2Based: {
          gravitationalConstant: -50,
          centralGravity: 0.01,
          springLength: 100,
          springConstant: 0.02,
          damping: 0.4,
          avoidOverlap: 0.5,
        },
        stabilization: {
          enabled: true,
          iterations: 200,
          updateInterval: 25,
          fit: true,
        },
        maxVelocity: 50,
        minVelocity: 0.1,
      },
      interaction: {
        hover: true,
        hideEdgesOnDrag: false,
        hideEdgesOnZoom: true,
        zoomView: true,
        dragView: true,
        navigationButtons: false,
        keyboard: {
          enabled: true,
          speed: { x: 10, y: 10, zoom: 0.02 },
          bindToWindow: false,
        },
      },
      layout: {
        improvedLayout: true,
        randomSeed: 42, // Consistent layout
      },
    };

    // Create network
    const container = containerRef.current;
    const network = new Network(container, { nodes, edges }, options);
    networkRef.current = network;
    const tooltip = createGraphTooltip(container);
    let mouse: Position | undefined, shown: number | undefined;
    function showDetails(id: number, point: Position) {
      const node = nodes.get(id);
      if (!node) return;
      shown = id;
      tooltip.show(node.details, point.x, point.y);
    }
    const dismiss = () => {
      mouse = shown = undefined;
      tooltip.hide();
      container.style.cursor = "grab";
    };
    function checkHover() {
      if (!mouse) return;
      const id = network.getNodeAt(mouse);
      if (id === shown) return;
      if (id !== undefined) {
        container.style.cursor = "pointer";
        showDetails(Number(id), mouse);
      } else {
        shown = undefined;
        container.style.cursor = "grab";
        tooltip.hide();
      }
    }
    function onPointerMove(event: PointerEvent) {
      if (event.pointerType === "touch" || event.buttons) return;
      const rect = container.getBoundingClientRect();
      mouse = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      checkHover();
    }
    function leave(event: PointerEvent) {
      // Touch release also fires pointerleave. Keep held details readable.
      if (event.pointerType !== "touch") dismiss();
    }
    network.on("hold", ({ nodes: selected, pointer }) => {
      if (selected.length) showDetails(selected[0], pointer.DOM);
    });
    network.on("beforeDrawing", checkHover);
    network.on("zoom", dismiss);
    network.on("resize", dismiss);
    container.addEventListener("pointermove", onPointerMove);
    container.addEventListener("pointerleave", leave);
    container.addEventListener("pointercancel", dismiss);
    document.addEventListener("pointerdown", dismiss);
    window.addEventListener("blur", dismiss);

    // Stop the expensive initial layout. Let node drags wake the solver,
    // with a time bound in case ForceAtlas never reaches its velocity threshold.
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let idleTimer = 0;
    const sleep = () => {
      clearTimeout(idleTimer);
      idleTimer = 0;
      network.setOptions({ physics: false });
    };
    const pull = ({ nodes: selected }: { nodes: number[] }) => {
      if (!selected.length || reduced.matches) return;
      if (!idleTimer) network.setOptions({ physics: true });
      clearTimeout(idleTimer);
      idleTimer = window.setTimeout(sleep, 1500);
    };
    network.once("stabilizationIterationsDone", sleep);
    reduced.addEventListener("change", sleep);

    // Handle node clicks
    network.on("click", (params) => {
      // vis-network emits "click" for a long press as well as a tap.
      if (params.event.type !== "press" && params.nodes.length > 0) {
        // Node ids are the numeric indices assigned above; naming the
        // type picks the single-id overload of DataSet.get.
        const nodeId: number = Number(params.nodes[0]);
        const nodeData = nodes.get(nodeId);
        if (nodeData?.courseCode) {
          handleNodeClick(nodeData.courseCode);
        }
      }
    });

    network.on("dragStart", (params) => {
      dismiss();
      pull(params);
      container.style.cursor = "grabbing";
    });

    network.on("dragging", pull);
    network.on("dragEnd", (params) => {
      pull(params);
      container.style.cursor = "grab";
    });

    // Cleanup
    return () => {
      clearTimeout(idleTimer);
      reduced.removeEventListener("change", sleep);
      container.removeEventListener("pointermove", onPointerMove);
      container.removeEventListener("pointerleave", leave);
      container.removeEventListener("pointercancel", dismiss);
      document.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("blur", dismiss);
      tooltip.hide();
      networkRef.current = null;
      network.destroy();
    };
  }, [courses, degrees, handleNodeClick]);

  return (
    <div className={styleClass("componentsNetworkGraphStyle1")}>
      {/* Graph container */}
      <div ref={containerRef} className={styleClass("componentsNetworkGraphStyle2")} />

      {/* Loading indicator shown initially */}
      <div className={styleClass("componentsNetworkGraphStyle3")} id="graph-loading">
        <div className={styleClass("componentsExploreGraphStyle2")}>Initializing graph...</div>
      </div>

      <GraphControls onZoomOut={zoomOut} onZoomIn={zoomIn} onFit={fit} />
    </div>
  );
}

function zoom(network: Network | null, factor: number) {
  if (network) network.moveTo({ scale: Math.min(10, Math.max(0.01, network.getScale() * factor)) });
}
