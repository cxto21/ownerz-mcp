import type { ToolModule } from "./types";

export const getBalanceTool: ToolModule = {
  manifest: {
    id: "get_balance", family: "account", title: "Get balance",
    description: "Read available, reserved, and spent Ownerz credits.",
    taskKeywords: ["balance", "credits", "account", "spend"],
    baseCredits: 0, variableUnit: "call", variableCredits: 0,
    privacyLevel: "account", contentAccess: "none", retention: "none",
    transport: "hybrid_tls_where_negotiated", provider: "ownerz",
    input: {},
    output: { available_credits: "Integer", reserved_credits: "Integer", spent_credits: "Integer" },
  },
};
