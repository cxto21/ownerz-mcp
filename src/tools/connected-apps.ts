import type { ToolModule } from "./types";

// Connected apps (processor): closed read-only beta via Composio.
// Runs via POST /api/connected-apps, not one-shot run_tool, because
// connections are per (account, agent, app) state. Honest family
// separation: not anonymous, not PQC, not E2E; Composio custodies
// tokens and sees call content. Gated until the operator configures
// a separate Composio project key and the beta allowlist.
export const connectedAppsTool: ToolModule = {
  manifest: {
    id: "connected_apps", family: "agents", title: "Connected apps (processor)",
    description:
      "Closed read-only beta: connect GitHub, Linear, Notion, Google Calendar, or Google Drive through Composio and let your agent read them for 1 credit per call. Read-only means nothing can be created, changed, sent, or deleted in your apps. Honest limits: Composio is a third-party processor that custodies the OAuth tokens, knows which account you connected, and sees each call's content. This family is not anonymous, not PQC, and not end-to-end encrypted, unlike Ownerz private tools. Isolation: Composio only ever receives a random opaque identifier per agent and app, never your wallet, username, or email, and each app connection is separate from your other apps and agents. Gated until your account is on the beta allowlist.",
    taskKeywords: ["connected apps", "github", "linear", "notion", "calendar", "drive", "integrations", "composio", "oauth"],
    baseCredits: 1, variableUnit: "call", variableCredits: 0,
    execution: "hosted", availability: "gated",
    privacyLevel: "processor", contentAccess: "ephemeral_plaintext",
    retention: "none", transport: "hybrid_tls_where_negotiated", provider: "composio",
    input: {
      action: "search, connect, list, execute, or disconnect (POST /api/connected-apps)",
      agent_id: "Your agent label, 1-64 chars (default: default); each agent gets isolated connections",
      app: "github, linear, notion, googlecalendar, or googledrive",
      tool: "One read-only allowlisted tool for that app (execute only)",
      arguments: "Tool arguments object, max 8,192 serialized characters (execute only)",
    },
    output: {
      connect_url: "Short-lived Composio connect link (connect only)",
      connections: "Your connections with app and status, never tokens (list only)",
      result: "Read-only app result (execute only, 1 credit, refunded on failure)",
      disclosure: "Processor disclosure shown before connecting",
    },
  },
};
