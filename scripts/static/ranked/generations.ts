/** Bounded map with O(1) hits: when the young generation is full it becomes the old one, and the old one is dropped. */
export class Generations<V> {
  private young = new Map<string, V>();
  private old = new Map<string, V>();
  private bytes = 0;
  /** `weigh` gives the bytes of a value that is carried over into the young generation, so that it counts there too. */
  constructor(
    private readonly maxEntries: number,
    private readonly maxBytes: number,
    private readonly weigh: (value: V) => number = () => 0,
  ) {}
  get(key: string): V | undefined {
    const hit = this.young.get(key);
    if (hit !== undefined) return hit;
    const aged = this.old.get(key);
    if (aged !== undefined) {
      this.old.delete(key);
      this.set(key, aged, this.weigh(aged));
    }
    return aged;
  }
  set(key: string, value: V, bytes: number): void {
    this.young.set(key, value);
    this.charge(bytes);
    if (this.young.size > this.maxEntries) this.turn();
  }
  charge(bytes: number): void {
    this.bytes += bytes;
    if (this.bytes > this.maxBytes) this.turn();
  }
  clear(): void {
    this.young = new Map();
    this.old = new Map();
    this.bytes = 0;
  }
  get size(): number {
    return this.young.size + this.old.size;
  }
  private turn(): void {
    this.old = this.young;
    this.young = new Map();
    this.bytes = 0;
  }
}
