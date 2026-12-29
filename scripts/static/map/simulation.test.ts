import { expect, test } from "bun:test";
import { getGraphData } from "@/lib/graph";
import { decode } from "./client/decode";
import { createSimulation } from "./client/simulation";
import { buildGraph } from "./graph";
import { layout } from "./layout";
import { pack } from "./pack";

const data = getGraphData();
const graph = buildGraph(data);
const packed = pack(data, graph, layout(graph));
const home = decode(packed);
const frame = 1000 / 60;

function setup() {
  const scene = decode(packed);
  const simulation = createSimulation(scene);
  const distance = (i: number) => Math.hypot(scene.x[i] - home.x[i], scene.y[i] - home.y[i]);
  function finish() {
    let frames = 0;
    while (simulation.step(frame) && frames < 100) frames++;
    expect(frames).toBeLessThan(100);
    expect(scene.x).toEqual(home.x);
    expect(scene.y).toEqual(home.y);
    expect(simulation.step(frame)).toBe(false);
  }
  return { scene, simulation, distance, finish };
}

test("the first frame is static, then one small wave propagates from hubs and sleeps", () => {
  const { simulation, distance, finish } = setup();
  expect(simulation.step(frame)).toBe(false);
  simulation.start();
  expect(distance(home.to[0])).toBe(0);
  for (let i = 0; i < 10; i++) simulation.step(frame);
  const courseMovement = Math.max(...Array.from(home.from, distance));
  expect(courseMovement).toBeGreaterThan(5);
  expect(courseMovement).toBeLessThan(100);
  finish();
});

test("a held hub tugs its linked courses, sleeps while held, and wakes on the next movement", () => {
  const { scene, simulation, distance, finish } = setup();
  const hub = home.to[0],
    course = home.from[0];
  simulation.hold([{ i: hub }]);
  scene.x[hub] += 750;
  simulation.move(750, 0, 16);
  for (let i = 0; i < 60; i++) simulation.step(frame);
  expect(scene.x[hub]).toBe(home.x[hub] + 750);
  expect(distance(course)).toBeGreaterThan(80);
  expect(simulation.step(frame)).toBe(false);
  scene.x[hub] += 30;
  simulation.move(780, 0, 1100);
  expect(simulation.step(frame)).toBe(true);
  simulation.release(1150);
  finish();
});

test("a quick flick coasts, a cancelled or paused one doesn't, regardless of refresh rate", () => {
  const flick = (hz: number, cancelled = false, wait = 0) => {
    const { scene, simulation, finish } = setup();
    simulation.hold([{ i: 0 }], 0);
    scene.x[0] += 50;
    simulation.move(50, 0, 20);
    simulation.release(20 + wait, cancelled);
    for (let i = 0; i < hz / 30; i++) simulation.step(1000 / hz);
    const offset = scene.x[0] - home.x[0];
    finish();
    return offset;
  };
  const fast = flick(60);
  expect(fast).toBeGreaterThan(50);
  expect(flick(120)).toBe(fast);
  expect(flick(30)).toBe(fast);
  const cancelled = flick(60, true);
  expect(cancelled).toBeLessThan(50);
  expect(flick(60, false, 100)).toBe(cancelled);
});

test("two pinned nodes stay under the pointer while a coincident node is pushed clear", () => {
  const { scene, simulation, distance, finish } = setup();
  simulation.hold([{ i: 0 }, { i: 1 }]);
  scene.x[0] = scene.x[2];
  scene.y[0] = scene.y[2];
  simulation.move(scene.x[0] - home.x[0], scene.y[0] - home.y[0], 20);
  simulation.step(frame);
  expect(scene.x[0]).toBe(home.x[2]);
  expect(scene.y[0]).toBe(home.y[2]);
  expect(distance(1)).toBe(0);
  expect(distance(2)).toBeGreaterThan(0);
  simulation.reset();
  finish();
});

test("an extreme drag or a suspended tab cannot launch the rest of the network", () => {
  const { scene, simulation, distance, finish } = setup();
  const hub = home.to[0];
  simulation.hold([{ i: hub }]);
  scene.x[hub] += 1e8;
  simulation.move(1e8, 0, 50);
  simulation.step(60_000);
  expect(distance(hub)).toBe(1e8);
  const linked = distance(home.from[0]);
  expect(linked).toBeGreaterThan(0);
  expect(linked).toBeLessThan(300);
  simulation.release(50);
  finish();
});
