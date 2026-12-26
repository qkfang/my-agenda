// Offers the HTTP APIs as MCP tools too. A tool call runs the API's own handler, so both check and
// answer alike. The MCP endpoint is /runtime/webhooks/mcp, behind the "mcp_extension" system key.
import { app, HttpRequest } from "@azure/functions";
import type { HttpResponseInit, InvocationContext, McpToolProperty } from "@azure/functions";

export interface Tool {
  name: string;
  description: string;
  method: "GET" | "POST";
  args?: McpToolProperty[];
  /** For a catch-all route: the path after it, with {argument} placeholders. */
  path?: string;
  /** Arguments of a POST that go in the query string rather than the body. */
  query?: string[];
}

export type Handler = (request: HttpRequest, context: InvocationContext) => Promise<HttpResponseInit>;

/** The HTTP request that a tool call stands for. */
export function toRequest(route: string, tool: Tool, input: Record<string, unknown>): HttpRequest {
  const args = Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ""));
  const params: Record<string, string> = {};
  const take = (name: string) => {
    const value = String(args[name] ?? "");
    delete args[name];
    return value;
  };
  const fill = (template: string) => template.replace(/\{(\w+)\}/g, (_, name: string) => params[name] = take(name));
  const wildcard = /\{\*(\w+)\}$/.exec(route)?.[1];
  if (wildcard) params[wildcard] = fill(tool.path ?? "");
  else fill(route);

  const query = new URLSearchParams();
  for (const name of tool.method === "GET" ? Object.keys(args) : tool.query ?? []) {
    if (!(name in args)) continue;
    for (const value of [args[name]].flat()) query.append(name, String(value));
    delete args[name];
  }
  return new HttpRequest({
    method: tool.method,
    url: `http://localhost/api?${query}`,
    params,
    ...(tool.method === "POST" && { body: { string: JSON.stringify(args) } }),
  });
}

/**
 * The API's reply as a tool's. A failure is its {"error": "..."} body: the MCP extension drops the
 * library's "isError" flag, and replaces a thrown message with a general one.
 */
export function toResult({ body, jsonBody }: HttpResponseInit): string {
  return typeof body === "string" ? body : JSON.stringify(jsonBody ?? null);
}

export function registerTool(route: string, tool: Tool, handler: Handler): void {
  app.mcpTool(`mcp_${tool.name}`, {
    toolName: tool.name,
    description: tool.description,
    toolProperties: tool.args ?? [],
    handler: async (message, context) => {
      // Not context.triggerMetadata.mcptoolargs, which turns numbers and objects into strings.
      const input = (message as { arguments?: Record<string, unknown> }).arguments ?? {};
      return toResult(await handler(toRequest(route, tool, input), context));
    },
  });
}
