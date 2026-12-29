export interface Scene {
  n: number;
  m: number;
  x: Float64Array;
  y: Float64Array;
  r: Float32Array;
  /** 0 course, 1 prefix hub, 2 degree */
  kind: Uint8Array;
  rgb: Uint32Array;
  from: Uint16Array;
  to: Uint16Array;
  label: string[];
  /** 1 selected, 2 hovered */
  state: Uint8Array;
  hot: Uint8Array;
}
export interface View {
  k: number;
  x: number;
  y: number;
  w: number;
  h: number;
  dpr: number;
  dark: boolean;
}
export interface Renderer {
  /** Positions or node states changed. */
  nodes(): void;
  /** Edge highlights changed. */
  edges(): void;
  draw(v: View, hideEdges: boolean, moving: boolean): void;
}
/** vis-network's label opacity: labels under 4 px are skipped, 4..5 px fade in, and beyond 30 px it uses 30/scale. */
export const labelAlpha = (size: number, k: number) => {
  let v = size * k;
  if (v < 4) return -1;
  if (v >= 30) v = 30 / k;
  return v <= 5 ? Math.max(0, Math.min(1, v - 4)) : 1;
};
export const fontSize = (kind: number) => (kind === 1 ? 14 : 12);
export const FACE = "px Commit Mono,monospace";
