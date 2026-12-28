// Only the API runs in a Worker. The site and its assets bypass this code.
import index from "../../out/index.bin";
import { handleApi } from "./api";
import { RankedSearch } from "./ranked/engine";

const engine = new RankedSearch(index);
const worker = {
  fetch(request: Request) {
    return handleApi(engine, request);
  },
};
export default worker;
