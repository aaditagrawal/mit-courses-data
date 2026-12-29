# Course Explorer

Browse MIT Manipal courses and degree plans, search syllabi, and explore the course graph. Cloudflare serves the static site. Search and the read-only WebMCP tools run in the browser.

## About the Project

Course Explorer is designed to help students and educators visualize and explore course relationships across different academic disciplines. The platform provides an intuitive way to understand course prerequisites, dependencies, and connections through an interactive network graph.

## Features

- **Interactive Course Network Visualization**: Explore the precomputed graph with Canvas 2D and optional WebGL 2 acceleration
- **Advanced Search**: Quickly find courses using the command menu with fuzzy search capabilities
- **Course Details**: View comprehensive information about each course including prerequisites and descriptions
- **Dark/Light Mode**: Toggle between themes for comfortable viewing
- **Responsive Design**: Works seamlessly on desktop, tablet, and mobile devices
- [WebMCP tools](https://courses.coolstuff.work/webmcp) for searching the catalogue and reading published records

## Live Demo

The application is live at: [https://courses.coolstuff.work](https://courses.coolstuff.work)

## Technology Stack

- **Framework**: Next.js 16 App Router with a Bun static build for production
- **Language**: TypeScript
- **UI Components**: Radix UI, shadcn/ui
- **Styling**: StyleX and CSS
- **Visualization**: vis-network layout at build time, custom Canvas and WebGL renderers in production
- **Icons**: Lucide React
- **State Management**: React Context API
- **Deployment**: Cloudflare Workers Static Assets

## Project Structure

```
/
├── public/                  # Static assets
├── src/
│   ├── app/                 # Next.js app routes
│   ├── components/          # Reusable UI components
│   ├── lib/                 # Utility functions and types
│   └── styles/              # Global styles
├── branch-json/             # Course data in JSON format
└── ...
```

## Key Components

### Network Graph
The graph shows how courses connect to departments and degrees. Drag a node to pull its neighbors along, then release it to let the graph settle. Tap a course to open it or hold it to read its details. Drag empty space to pan, pinch or scroll to zoom, and use the fit button to reset the view. With the graph focused, the arrow keys pan, + and − zoom, and Home resets the map.

### Command Menu
Open the search menu with Ctrl+K or Cmd+K. The menu shows local matches while loading the full-text index. It also works in browsers without WebMCP.

### WebMCP

Open [the guide](https://courses.coolstuff.work/webmcp) to check browser support, edit examples, or copy the tool descriptions as Markdown. The page registers [these tools](src/lib/catalogue/tools.ts) in a compatible browser tab. The examples use the same handlers even when the browser lacks native WebMCP support.

| Tool | Example input | Result |
| --- | --- | --- |
| `search_catalogue` | `{"query":"machine learning","limit":3}` | Course and degree summaries, links and totals. Omit the query to browse. |
| `get_course` | `{"code":"IIE 4301"}` | Course record, credits, syllabus, and sources when available |
| `get_degree` | `{"slug":"btech-cse"}` | Semester plan, credit requirements and elective pools |
| `list_departments` | `{}` | Department names, slugs and course counts |
| `get_department` | `{"slug":"cps","limit":2}` | A page of the department's original course records |

Use `type` to choose `all`, `courses` or `degrees`. The `branch`, `department` and `tag` filters apply to courses. Search and department results accept `limit` (1 to 100, default 10) and `offset` (default 0).

The former REST routes under `/api/v1` return 404. Requests to `/api-docs` redirect to `/webmcp`. Integrations need a browser with [WebMCP support](https://developer.chrome.com/docs/ai/webmcp/imperative-api) and an open catalogue tab. The site does not run a remote MCP server.

## Getting Started

Use the Bun version pinned in `package.json` and Node.js 24. Run the following in the repository root.

```bash
bun install --frozen-lockfile
bun run dev               # Next.js development server
bun run workers:preview   # production version in the local Workers runtime
```

### Verification

```bash
bun run lint
bun run format:check
bun run typecheck
bun run build             # Next.js
bun run workers:test      # static build, tests and Wrangler dry run
```

### Production deployment

Cloudflare Workers Builds runs `bun run workers:build` and then `bun run workers:deploy` on pushes to `main`. The configuration in [wrangler.worker.jsonc](wrangler.worker.jsonc) serves [courses.coolstuff.work](https://courses.coolstuff.work). The separate Pages fallback uses `bun run pages:build` and [wrangler.jsonc](wrangler.jsonc).

- The [build](scripts/static/build.ts) compiles the existing route components and StyleX styles to `out/public`. The course catalogue, degree pages, docs, project pages and map load as static documents. Navigation prefetches only on intent in supporting browsers. Content-addressed assets can be cached for a year. HTML revalidates.
- [Graph layout](scripts/static/map/layout.ts) runs at build time. The first frame uses Canvas 2D. Accelerated browsers can switch to WebGL after that frame. A [spring simulation](scripts/static/map/client/simulation.ts) runs briefly on entry and during node interactions, then stops rendering when the graph settles. Reduced motion keeps direct dragging and skips the simulation.
- The keyboard menu and agent tools share a lazy, compressed [search index](scripts/static/ranked/build.ts). The browser downloads the index once per cache lifetime and ranks queries locally. Full degree and department records are separate static assets fetched as needed.
- The deployment consists entirely of assets under `out/public`. Rebuild whenever data changes. Run `bun run workers:build --force` to bypass the content check. The layout cache in `.wrangler/layout-cache` is disposable.
- The custom domain still rewrites homepage requests from older Next.js clients with the RSC header to `/index.rsc`. The static build returns HTML there so these clients can reload the page. New pages use ordinary links.
- The static build includes the Instrument Sans subsets used by the original Next.js build, with their [OFL license](scripts/static/fonts/OFL.txt). It also serves Commit Mono, the vis-network license, and the existing small favicon.

To roll back a production release, redeploy the preceding version of `mit-courses-data` in Cloudflare Workers, then revert the release commit on `main` to keep subsequent builds consistent.

## Data Structure

Course data is stored in JSON files in the `branch-json/` directory. Each file represents a different academic branch and contains:

- Course codes
- Course titles
- Prerequisites
- Descriptions
- Relationships to other courses

### Inter-institute electives

`branch-json/iie.json` combines historical MIT curriculum records with recent public elective-allocation listings and official library archive labels. Every IIE record includes `sources` (title, URL, and scope) and `notes` that distinguish historical syllabi, recent allocation evidence, archive labels, and related MAHE certificate courses. Sources are also displayed on the course page and returned by `get_course`.

The official [2018–2022 Aeronautical course outline](https://cia.manipal.edu/content/dam/manipal/mu/mit/documents/B.Tech.%20Aeronautical-Structure.pdf#page=26) contains the historical inter-institute syllabi on PDF pages 26–28 (printed pages 285–287). Its credit structures describe that curriculum, not a guarantee of current credits or availability. Recent allocation evidence comes from the revision-pinned [VI and VII semester datasets](https://github.com/aaditagrawal/elective-cutoffs/tree/60b3c1186d4f93b27c2da8e57a3a994127bf913c/data). Allocation listings establish course codes and titles, not syllabi or credits.

The `archive_listing` flag identifies public labels in the [MIT Central Library question-paper catalogue](https://mitmpllibportal.manipal.edu/question-papers-1). Those PDFs require SSO; catalogue labels do not verify internal PDF headings, exact examination dates, syllabi, or credits. Related curriculum with a placeholder code is not assigned to a numeric IIE code without an explicit mapping. Additional search-index excerpts (`search_index_excerpt`) and readable third-party examination previews (`secondary_preview`) are qualified individually in notes and sources. Examination coverage is not promoted to a formal syllabus; truncated or blurred material is not completed by inference.

Verified syllabi are stored as separate topic groups in the `syllabus` array rather than one paragraph per course. Group boundaries follow the subject matter; names, examples, and shared explanations stay together. Splitting topics preserves source wording and order rather than inventing additional units or teaching hours.

Unknown credits remain `null`, missing syllabi remain empty, and data-quality `flags` identify incomplete or historical records. A single offering semester is left unknown where the evidence is limited to dated allocation lists or varies by year. Related certificate-course descriptions belong in `notes`, not the MIT `syllabus`; related books are not listed as prescribed `references` without evidence. In particular, historical Yoga (`IIE 4307`) and recent Yoga (`IIE 4324`) remain separate until an official equivalence is established. These records do not automatically change any degree's elective pool.

Run `bun test src/lib/courses.test.ts` to check IIE catalogue and search integration. Run `bun scripts/generate-data.ts` if static JSON exports are needed. The site and WebMCP tools use the same source records.

## Development Guidelines

### Adding New Courses

1. Create a new JSON file in the `branch-json/` directory
2. Follow the existing data structure format
3. Update the course data loader in `src/lib/courses.ts`

### Customizing the UI

- Modify components in the `src/components/` directory
- Update styles in the `src/styles/` StyleX modules and `src/app/globals.css`
- Configure theme in `src/components/theme-provider.tsx`

### Adding New Features

1. Create a new branch for your feature
2. Implement the feature following existing patterns
3. Add appropriate tests
4. Update documentation if needed
5. Submit a pull request

## Contributing

We welcome contributions! Please see our [CONTRIBUTING.md](contributing.md) file for detailed guidelines on how to contribute to this project.

## License

This project is open source and available under the MIT License.

## Contact

For questions or support, please open an issue on the GitHub repository.

## Acknowledgements

- Built with [Next.js](https://nextjs.org)
- UI components from [Radix UI](https://www.radix-ui.com)
- Network visualization powered by [vis-network](https://visjs.github.io/vis-network/docs/network/)
- Icons from [Lucide](https://lucide.dev)

## Future Roadmap

- Add user authentication
- Implement course bookmarking
- Add course reviews and ratings
- Expand course database
- Add academic planning tools
