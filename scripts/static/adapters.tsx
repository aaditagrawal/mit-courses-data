// Only used when compiling the static renderer. The Next.js build keeps its router and client components.
import { getCourseByCode } from "@/lib/courses";
import type { ComponentProps } from "react";

export { SearchButton as CommandMenuTrigger } from "@/components/SearchButton";
export { ExploreGraph } from "./map/view";

export default function Link({
  href,
  prefetch: _prefetch,
  ...props
}: ComponentProps<"a"> & { href: string; prefetch?: boolean }) {
  if (href.startsWith("/course/")) {
    const code = decodeURIComponent(href.slice(8)).trim();
    // Some handbooks refer to courses without published records.
    if (!getCourseByCode(code))
      return (
        <span className={props.className} title="No course record">
          {props.children}
        </span>
      );
    href = "/course/" + encodeURIComponent(code);
  }
  return (
    <a href={href} {...props}>
      {props.children}
    </a>
  );
}

export function notFound(): never {
  throw new Error("No course or degree record for a generated page");
}

let pathname = "";
export function setPathname(path: string) {
  pathname = path;
}
export function usePathname() {
  return pathname;
}

// Native disclosure elements work even when JavaScript is disabled.
export const Root = "details";
export const Trigger = "summary";
export const Content = "div";
