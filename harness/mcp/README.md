# MCP servers

Portable MCP server configurations.

## Scope

An MCP configuration belongs here when it is reusable: the server is publicly
available, its configuration needs no credentials, and pointing an agent at it
does not expose anything private.

## Status

Empty by design. Servers that need an API key or an account belong in the
user's own MCP configuration, not in a public repository.

If you add a server configuration, prefer the `.mcp.json` shape at the root of
the plugin so Claude Code can load it directly:

```json
{
  "mcpServers": {
    "example": {
      "command": "npx",
      "args": ["-y", "example-mcp-server"]
    }
  }
}
```

Never commit a token, an API key, or a URL containing a credential. Use an
environment variable reference instead.

See `docs/structure.md` for the ownership rules.
