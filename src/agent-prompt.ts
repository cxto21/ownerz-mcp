// Prominent "Copy prompt to connect agent" call to action, shared by the
// home hero and /app so the paste-to-agent install prompt is visible
// immediately instead of buried in discovery files. The button fetches
// /agent-install.md (same origin) and copies the full prompt text.

export const AGENT_PROMPT_CSS = `
.agent-prompt{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin:22px 0 6px;padding:16px 18px;border:1px solid rgba(143,216,255,.65);border-radius:18px;background:linear-gradient(145deg,rgba(20,34,92,.66),rgba(6,10,34,.5));backdrop-filter:blur(16px) saturate(1.45);-webkit-backdrop-filter:blur(16px) saturate(1.45);box-shadow:0 18px 50px rgba(0,0,0,.35),inset 0 1px 0 rgba(238,242,255,.16)}
.agent-prompt-copy{flex:1 1 260px;min-width:0}
.agent-prompt-copy strong{display:block;font-family:Orbitron,Inter,sans-serif;text-transform:uppercase;letter-spacing:.04em;font-size:15px;line-height:1.35}
.agent-prompt-copy span{display:block;color:var(--muted,#cbd6f5);font-size:13px;line-height:1.55;margin-top:4px}
.agent-prompt button{flex:0 1 auto;font-size:13px;padding:16px 24px;box-shadow:0 10px 28px rgba(143,216,255,.28)}
.agent-prompt .agent-prompt-status{flex-basis:100%;margin:0;color:var(--accent,#8fd8ff);font-size:13px;line-height:1.5}
.agent-prompt .agent-prompt-status:empty{display:none}
.agent-prompt a{color:var(--accent,#8fd8ff);font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.16em;text-transform:uppercase}
@media(max-width:640px){.agent-prompt{display:grid;grid-template-columns:1fr}.agent-prompt button{width:100%}}
`;

export function agentPromptHtml(idSuffix: string): string {
  return `<div class="agent-prompt">
      <div class="agent-prompt-copy">
        <strong>Connect your agent in one paste</strong>
        <span>Copy the install prompt and paste it into Claude Code, Cursor, Codex or any MCP harness. It configures Ownerz and tells the agent exactly what to ask you for.</span>
      </div>
      <button id="copyAgentPrompt-${idSuffix}" type="button">Copy prompt to connect agent</button>
      <a href="/agent-install.md" target="_blank" rel="noopener">View prompt ↗</a>
      <p class="agent-prompt-status" id="copyAgentPromptStatus-${idSuffix}" role="status" aria-live="polite"></p>
    </div>`;
}

export function agentPromptJs(idSuffix: string): string {
  return `
(function () {
  var button = document.querySelector("#copyAgentPrompt-${idSuffix}");
  var statusEl = document.querySelector("#copyAgentPromptStatus-${idSuffix}");
  if (!button) return;
  var originalLabel = button.textContent;
  var resetTimer = null;
  function setStatus(message) { if (statusEl) statusEl.textContent = message; }
  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return;
    }
    var area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    try {
      if (!document.execCommand("copy")) throw new Error("copy failed");
    } finally {
      area.remove();
    }
  }
  button.addEventListener("click", async function () {
    button.disabled = true;
    button.textContent = "Copying prompt...";
    try {
      var response = await fetch("/agent-install.md", { headers: { accept: "text/markdown,text/plain" } });
      if (!response.ok) throw new Error("prompt fetch failed: " + response.status);
      var prompt = await response.text();
      if (!prompt.trim()) throw new Error("prompt was empty");
      await copyText(prompt);
      button.textContent = "Prompt copied ✓";
      setStatus("Copied. Paste it into your agent harness; it will ask you for the wallet step and your OWNERZ_API_KEY (never paste the key in chat).");
    } catch (error) {
      button.textContent = originalLabel;
      setStatus("Could not copy automatically. Open View prompt, select all, and copy it manually.");
    } finally {
      button.disabled = false;
      if (resetTimer) clearTimeout(resetTimer);
      resetTimer = setTimeout(function () { button.textContent = originalLabel; }, 4000);
    }
  });
})();
`;
}
