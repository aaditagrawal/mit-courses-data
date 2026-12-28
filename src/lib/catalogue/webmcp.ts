import type { Catalogue } from "./model";
import { runTool, tools, type Tool, type ToolInput } from "./tools";

function registration(tool: Tool, catalogue: Catalogue, origin: string, manager: boolean) {
  const { name, description, inputSchema, outputSchema } = tool;
  const metadata = { description, inputSchema, outputSchema };
  const execute = async (input: ToolInput, { signal }: { signal?: AbortSignal } = {}) => {
    const result = await runTool(tool, input, catalogue, origin, signal);
    signal?.throwIfAborted();
    return result;
  };
  // Chrome exposes modelContext on Document. The newer draft groups the
  // agent-facing schema on a Window tool manager instead.
  if (manager) {
    return {
      name,
      execute,
      naturalLanguageProperties: {
        ...metadata,
        annotations: {
          effectHint: "none",
          outputTrustHint: "untrusted",
          audienceHint: "user",
        },
      },
    };
  }
  return {
    name,
    execute,
    ...metadata,
    annotations: {
      readOnlyHint: true,
      untrustedContentHint: true,
      consequentialHint: false,
    },
  };
}

export interface ToolHost {
  registerTool(
    tool: ReturnType<typeof registration>,
    options: { signal: AbortSignal },
  ): Promise<void> | void;
  unregisterTool?(name: string): void;
}

export function registerTools(
  host: ToolHost,
  catalogue: Catalogue,
  origin: string,
  signal: AbortSignal,
  manager = false,
) {
  // Each tool has its own registration. Failure in a preview implementation
  // must never interfere with keyboard search or other page controls.
  return Promise.allSettled(
    tools.map(async (tool) => {
      const handle = host.registerTool(registration(tool, catalogue, origin, manager), { signal });
      if (host.unregisterTool) {
        signal.addEventListener("abort", () => host.unregisterTool?.(tool.name), { once: true });
      }
      await handle;
    }),
  );
}

declare global {
  interface Window {
    toolManager?: ToolHost;
  }
  interface Document {
    modelContext?: ToolHost;
  }
  interface Navigator {
    modelContext?: ToolHost;
  }
}

function status(name: "unavailable" | "connecting" | "ready" | "incomplete") {
  document.documentElement.dataset.webmcp = name;
  document.dispatchEvent(new Event("webmcp-status"));
}

export function attachWebMCP(catalogue: Catalogue) {
  const controller = new AbortController();
  const host = window.toolManager ?? document.modelContext ?? navigator.modelContext;
  if (!host?.registerTool) status("unavailable");
  else {
    status("connecting");
    void registerTools(
      host,
      catalogue,
      location.origin,
      controller.signal,
      host === window.toolManager,
    ).then((results) => {
      if (!controller.signal.aborted)
        status(results.every((r) => r.status === "fulfilled") ? "ready" : "incomplete");
    });
  }
  return () => controller.abort();
}
