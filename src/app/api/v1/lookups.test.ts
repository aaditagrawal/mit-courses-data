import assert from "node:assert/strict";
import { test } from "node:test";
import { GET as course } from "./courses/[code]/route";
import { GET as degree } from "./degrees/[slug]/route";
import { GET as department } from "./departments/[slug]/route";

for (const [name, get, key, literal] of [
  ["courses", course, "IIE 4333", "IIE%204333"],
  ["degrees", degree, "btech-cse", "%62tech-cse"],
  ["departments", department, "iie", "%69ie"],
] as const) {
  for (const id of [key, "missing", "%", literal]) {
    test(`${name} looks up the already decoded identifier ${id} literally`, async () => {
      const request = new Request(`http://localhost/api/v1/${name}/${encodeURIComponent(id)}`);
      const response =
        name === "courses"
          ? await get(request, { params: Promise.resolve({ code: id }) })
          : await get(request, { params: Promise.resolve({ slug: id }) });
      assert.equal(response.status, id === key ? 200 : 404);
      const body = await response.json();
      if (id === key) assert.equal(name === "courses" ? body.data.code : body.data.slug, key);
      else assert.equal(body.error.code, "not_found");
    });
  }
}
