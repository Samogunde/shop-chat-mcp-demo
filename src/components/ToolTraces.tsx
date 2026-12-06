import type { ToolTrace } from "../../shared/protocol";

/** Shows the raw MCP tool calls behind a reply, so visitors can see what happened. */
export function ToolTraces({ traces }: { traces: ToolTrace[] }) {
  if (traces.length === 0) return null;
  return (
    <div className="traces">
      {traces.map((t) => (
        <details key={t.id} className={t.isError ? "trace trace-error" : "trace"}>
          <summary>
            <span className="trace-label">MCP tool call</span> <code>{t.name}</code>
            {t.isError ? <span className="trace-flag"> · error</span> : null}
          </summary>
          <div className="trace-body">
            <p className="trace-heading">Arguments</p>
            <pre>{JSON.stringify(t.args, null, 2)}</pre>
            <p className="trace-heading">Result</p>
            <pre>{t.text}</pre>
          </div>
        </details>
      ))}
    </div>
  );
}
