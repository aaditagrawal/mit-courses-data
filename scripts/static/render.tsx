import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { styleClass } from "@/styles/classes";
import { ThemeButton } from "@/components/mode-toggle";
import { ApiDocsPage } from "@/components/ApiDocsPage";
import { getAllCourses } from "@/lib/courses";
import { getAllDegrees } from "@/lib/degrees";
import Home from "@/app/page";
import NotFound from "@/app/not-found";
import * as degrees from "@/app/degree/page";
import * as docs from "@/app/api-docs/page";
import * as graph from "@/app/explore/page";
import * as mini from "@/app/mini-projects/page";
import * as project from "@/app/project-work/page";
import * as honours from "@/app/project-work-honours/page";
import Course from "@/app/course/[code]/page";
import Degree, { generateMetadata } from "@/app/degree/[slug]/page";
import { setPathname } from "./adapters";
import { SearchDialog } from "./menu";

interface Metadata {
  title: string;
  description?: string;
}
export async function render(index: string, icon: string, font: string, script: string) {
  const pages = new Map<string, string>();
  const layout = renderToStaticMarkup(
    <>
      <div className={styleClass("componentsGlobalLayoutStyle1")}>
        <ThemeButton />
      </div>
      <SearchDialog index={index} />
    </>,
  );
  function page(route: string, meta: Metadata, view: ReactNode) {
    const error = route.endsWith("/404");
    const head = renderToStaticMarkup(
      <>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>{meta.title}</title>
        <meta name="description" content={meta.description} />
        {error ? (
          <meta name="robots" content="noindex" />
        ) : (
          <link rel="canonical" href={"https://courses.coolstuff.work" + route} />
        )}
        <link rel="icon" href={icon} />
        <link rel="preload" href={font} as="font" type="font/woff2" crossOrigin="anonymous" />
        <script defer src="https://stat.sys256.com/script.js" />
        <script defer type="module" src={script} />
      </>,
    );
    const body = renderToStaticMarkup(view);
    const file = route === "/" ? "index.html" : decodeURIComponent(route.slice(1)) + ".html";
    if (
      pages.has(file) ||
      file.includes("\\") ||
      file.split("/").some((part) => part === ".." || part === "")
    )
      throw new Error("Unexpected route " + route);
    pages.set(
      file,
      `<!doctype html><html lang="en"><head>${head}</head><body class="${styleClass("appLayoutStyle1")}">${layout}${body}</body></html>`,
    );
  }
  page(
    "/",
    {
      title: "MIT Manipal Courses",
      description: "Course browser for MIT Manipal Academic Year 2025-2026",
    },
    <Home />,
  );
  page("/api-docs", docs.metadata, <ApiDocsPage origin="https://courses.coolstuff.work" />);
  page("/explore", graph.metadata, <graph.default />);
  page("/degree", degrees.metadata, <degrees.default />);
  page("/mini-projects", mini.metadata, <mini.default />);
  page("/project-work", project.metadata, <project.default />);
  page("/project-work-honours", honours.metadata, <honours.default />);
  await Promise.all(
    getAllCourses().map(async ({ code, title, department }) => {
      const encoded = encodeURIComponent(code);
      page(
        "/course/" + encoded,
        {
          title: code + " · " + title + " | MIT Manipal",
          description: code + " · " + title + " · " + department,
        },
        await Course({ params: Promise.resolve({ code: encoded }) }),
      );
    }),
  );
  await Promise.all(
    getAllDegrees().map(async (slug) => {
      const props = { params: Promise.resolve({ slug }) };
      page("/degree/" + slug, await generateMetadata(props), await Degree(props));
    }),
  );
  for (const route of ["/404", "/course/404"]) {
    setPathname(route);
    page(route, { title: "Page Not Found | MIT Manipal" }, <NotFound />);
  }
  return pages;
}
