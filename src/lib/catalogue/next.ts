// The Next development server uses the reference search implementation. Keep the
// catalogue in async chunks so visiting a page doesn't download the syllabi.
import { courseKey, matchesSlug, type Catalogue } from "./model";

export const nextCatalogue: Catalogue = {
  async search(options, signal) {
    const { generalSearch } = await import("./search");
    signal?.throwIfAborted();
    return generalSearch(options);
  },
  async course(code) {
    const { getAllCourses } = await import("../courses");
    const key = courseKey(code);
    return getAllCourses().find((course) => courseKey(course.code) === key);
  },
  async degree(slug) {
    const { getDegreeData, getAllDegrees } = await import("../degrees");
    const key = getAllDegrees().find((id) => matchesSlug(id, slug));
    return key ? getDegreeData(key) : null;
  },
  async departments() {
    return (await import("./search")).getDepartmentSummaries();
  },
  async department(slug) {
    const { getDepartmentSummaries, getDepartmentBySlug } = await import("./search");
    const item = getDepartmentSummaries().find((entry) => matchesSlug(entry.slug, slug));
    return item ? getDepartmentBySlug(item.slug) : null;
  },
};
