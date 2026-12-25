# Audit of `ported` rows

A row is weaker when an upstream assertion, input or parameter has no counterpart in its Blood test. Differences of
form are not counted: JavaScript object identity and async internals (call counts, `Buffer.concat`, `settled()`),
client API fields no user sees (JSON-RPC error `data`, `McpInitializeRejectedError.discoverError`), options of the
SDK that the program never sets, and concurrency that one thread of the program cannot have (two refreshes in one
process).

## parity/mcp.tsv

- Rows read: all 307 `ported` rows.
- Rows weaker: 51. Strengthened: 51. Set to pending: 0.
- Behaviors that were wrong, now fixed:
  - progress that an MCP server reports for a tool call was never shown (stdio now; calls over HTTP still show none
    before their result, since each blocks on its response);
  - an OAuth token past its expiry was sent until the server refused it;
  - `/mcp logout` kept the token in the session, so calls after signing out still ran;
  - a line from a server that is JSON but not JSON-RPC 2.0 was dropped without a report;
  - MCP tool results carried no `details` (`server`, `tool`, `fullOutputPath`);
  - an empty error result named the tool `mcp__server__tool` instead of the server's name for it.
