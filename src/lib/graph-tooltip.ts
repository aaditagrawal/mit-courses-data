/** Both renderers report points in CSS pixels relative to their graph frame. */
export function createGraphTooltip(frame: HTMLElement) {
  const tip = document.createElement("div");
  tip.className = "vis-tooltip";
  tip.setAttribute("role", "tooltip");
  function place(px: number, py: number) {
    const w = tip.offsetWidth,
      h = tip.offsetHeight,
      top = py > h + 20 ? py - h - 14 : py + 14;
    tip.style.left = Math.max(5, Math.min(px + 10, frame.clientWidth - w - 5)) + "px";
    tip.style.top = Math.max(5, Math.min(top, frame.clientHeight - h - 5)) + "px";
  }
  return {
    place,
    show(text: string, px: number, py: number) {
      tip.textContent = text;
      if (!tip.isConnected) frame.append(tip);
      place(px, py);
    },
    hide() {
      tip.remove();
    },
  };
}
