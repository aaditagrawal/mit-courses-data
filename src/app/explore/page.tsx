import { styleClass } from "@/styles/classes";
import { getAllCourses } from "@/lib/courses";
import { getGraphDegrees } from "@/lib/graph";
import { ExploreGraph } from "@/components/ExploreGraph";
import Link from "next/link";

export const metadata = {
  title: "Explore Courses | MIT Manipal",
  description: "Interactive network graph visualization of MIT Manipal courses",
};

export default function ExplorePage() {
  const courses = getAllCourses();
  const departmentCount = new Set(courses.map((course) => course.department)).size;
  const degreeData = getGraphDegrees();

  // The course list itself comes from the root layout via context, so it is
  // not sent a second time here.

  return (
    <main className={styleClass("appExplorePageStyle1")}>
      {/* Header */}
      <header className={styleClass("appExplorePageStyle2")}>
        <div className={styleClass("appExplorePageStyle3")}>
          <div className={styleClass("appExplorePageStyle4")}>
            <Link prefetch={false} href="/" className={styleClass("appExplorePageStyle5")}>
              ← Home
            </Link>
            <div className={styleClass("appExplorePageStyle6")} />
            <div>
              <h1 className={styleClass("appExplorePageStyle7")}>Explore Courses</h1>
              <p className={styleClass("appDegreeSlugPageStyle26")}>
                {courses.length} courses • {degreeData.length} degrees • {departmentCount}{" "}
                departments
              </p>
            </div>
          </div>
        </div>
      </header>

      {/* Graph container - full viewport */}
      <div className={styleClass("appExplorePageStyle9")}>
        <ExploreGraph degrees={degreeData} />
      </div>
    </main>
  );
}
