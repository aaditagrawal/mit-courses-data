import { getAllCourseSummaries, getCourseMap } from "./courses";
import { electivePoolCourseCodes, getAllDegrees, getDegreeData, type DegreeData } from "./degrees";
// Extract all course codes from a degree structure
function extractDegreeCourses(data: DegreeData): string[] {
  const codes: string[] = [];

  // Get courses from semesters
  data.structure.semesters.forEach((sem) => {
    codes.push(...sem.core_courses);

    // Check elective slots for specific courses
    sem.elective_slots?.forEach((slot) => {
      if (slot.course_code) {
        codes.push(slot.course_code);
      }
      if (slot.courses) {
        codes.push(...slot.courses);
      }
    });
  });

  // Get courses from elective pools
  Object.values(data.structure.elective_pools || {}).forEach((pool) => {
    codes.push(...electivePoolCourseCodes(pool));
  });

  return [...new Set(codes)]; // Deduplicate
}

export function getGraphDegrees() {
  const courseMap = getCourseMap();

  // Get degree data for graph linking. Codes with no matching course are
  // dropped here rather than serialised and discarded on the client.
  const degreeSlugs = getAllDegrees();
  return degreeSlugs
    .map((slug) => {
      const data = getDegreeData(slug);
      if (!data) return null;
      return {
        slug,
        title: data.degree_metadata.title,
        courses: extractDegreeCourses(data).filter((code) => courseMap.has(code)),
      };
    })
    .filter((d): d is { slug: string; title: string; courses: string[] } => d !== null);
}
export function getGraphData() {
  return { courses: getAllCourseSummaries(), degrees: getGraphDegrees() };
}
export type MapData = ReturnType<typeof getGraphData>;
