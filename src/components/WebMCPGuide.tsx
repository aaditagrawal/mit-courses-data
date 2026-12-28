"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Copy, MoveLeft, Play, Terminal } from "lucide-react";
import { styleClass } from "@/styles/classes";
import { styles } from "@/styles/site.stylex";
import { Button } from "@/components/ui/button";
import { tools } from "@/lib/catalogue/tools";
import { attachGuide } from "@/lib/catalogue/guide";
import { nextCatalogue } from "@/lib/catalogue/next";

export function WebMCPGuide() {
  useEffect(() => attachGuide(nextCatalogue), []);
  return (
    <main id="webmcp-guide" className={styleClass("appDegreePageStyle1")}>
      <div className={styleClass("componentsApiDocsPageStyle2")}>
        <header className={styleClass("appCourseCodePageStyle32")}>
          <Link prefetch={false} href="/" className={styleClass("componentsApiDocsPageStyle4")}>
            <MoveLeft className={styleClass("componentsApiDocsPageStyle5")} />
            Back to Home
          </Link>
          <div className={styleClass("appCourseCodePageStyle26")}>
            <div className={styleClass("componentsApiDocsPageStyle7")}>
              <Terminal className={styleClass("componentsApiDocsPageStyle8")} />
            </div>
            <h1 className={styleClass("componentsApiDocsPageStyle9")}>WebMCP</h1>
            <p className={styleClass("componentsApiDocsPageStyle10")}>
              Ask a compatible browser assistant to find a course, read a syllabus, or check a
              degree plan. These read-only tools run in the current tab on any page of this site.
            </p>
          </div>
          <div className={styleClass("componentsApiDocsPageStyle11")}>
            <Button
              variant="outline"
              size="sm"
              xstyle={styles.appCourseCodePageStyle16}
              className="sx-appCourseCodePageStyle16 ui-text-defined"
              data-copy-docs=""
              type="button"
            >
              <Copy className={styleClass("componentsApiDocsPageStyle5")} />
              <span>Copy as Markdown</span>
            </Button>
          </div>
          <textarea
            data-markdown=""
            readOnly
            hidden
            rows={8}
            aria-label="WebMCP guide as Markdown"
          />
          <output data-support="">The examples run locally with JavaScript enabled.</output>
        </header>

        <section aria-labelledby="tool-heading">
          <h2 id="tool-heading" className={styleClass("componentsApiDocsPageStyle17")}>
            Catalogue tools
          </h2>
          <p>
            Edit the JSON to try your own query. You can run these examples without an assistant.
          </p>
          {tools.map((tool) => (
            <form key={tool.name} data-tool={tool.name} method="dialog" aria-labelledby={tool.name}>
              <h3 id={tool.name}>
                <code>{tool.name}</code>
              </h3>
              <p>{tool.description}</p>
              {Object.keys(tool.inputSchema.properties).length > 0 && (
                <details>
                  <summary>Parameters</summary>
                  <dl>
                    {Object.entries(tool.inputSchema.properties).map(([name, field]) => (
                      <div key={name}>
                        <dt>
                          <code>{name}</code>
                          {tool.inputSchema.required.includes(name) && " *"}
                        </dt>
                        <dd>{field.description}</dd>
                      </div>
                    ))}
                  </dl>
                </details>
              )}
              <div data-example="">
                <textarea
                  aria-label={tool.name + " JSON input"}
                  defaultValue={JSON.stringify(tool.example)}
                  rows={1}
                  spellCheck={false}
                />
                <button type="submit" aria-label={"Run " + tool.name}>
                  <Play size={13} aria-hidden="true" />
                  Run
                </button>
              </div>
              <div data-answer="">
                <output />
                <button hidden data-hide="" type="button">
                  Hide result
                </button>
              </div>
              <pre hidden aria-label={tool.name + " result"} />
            </form>
          ))}
        </section>
        <p>
          These tools replace the former REST endpoints. To use them, keep the catalogue open in a
          browser with WebMCP support.
        </p>
      </div>
    </main>
  );
}
