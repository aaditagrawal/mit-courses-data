/// <reference types="bun" />

declare module "*.bin" {
  const data: ArrayBuffer;
  export default data;
}
