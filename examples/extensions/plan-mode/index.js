// Plan mode: read-only exploration. /plan or ctrl+alt+p toggles it, /todos shows the plan.
// Edit and write are off, bash is limited to commands on an allowlist, the numbered steps under
// "Plan:" are tracked, and [DONE:n] tags tick them off while the plan runs.

const PLAN_MODE_TOOLS = ["read", "bash", "grep", "find", "ls", "questionnaire"];
const NORMAL_MODE_TOOLS = ["read", "bash", "edit", "write"];
const PLAN_MODE_DISABLED_TOOLS = new Set(["edit", "write"]);
const PLAN_MANAGED_TOOLS = new Set([...PLAN_MODE_TOOLS, ...NORMAL_MODE_TOOLS]);

const DESTRUCTIVE_PATTERNS = [
  /\brm\b/i, /\brmdir\b/i, /\bmv\b/i, /\bcp\b/i, /\bmkdir\b/i, /\btouch\b/i, /\bchmod\b/i, /\bchown\b/i,
  /\bchgrp\b/i, /\bln\b/i, /\btee\b/i, /\btruncate\b/i, /\bdd\b/i, /\bshred\b/i, /(^|[^<])>(?!>)/, />>/,
  /\bnpm\s+(install|uninstall|update|ci|link|publish)/i, /\byarn\s+(add|remove|install|publish)/i,
  /\bpnpm\s+(add|remove|install|publish)/i, /\bpip\s+(install|uninstall)/i,
  /\bapt(-get)?\s+(install|remove|purge|update|upgrade)/i, /\bbrew\s+(install|uninstall|upgrade)/i,
  /\bgit\s+(add|commit|push|pull|merge|rebase|reset|checkout|branch\s+-[dD]|stash|cherry-pick|revert|tag|init|clone)/i,
  /\bsudo\b/i, /\bsu\b/i, /\bkill\b/i, /\bpkill\b/i, /\bkillall\b/i, /\breboot\b/i, /\bshutdown\b/i,
  /\bsystemctl\s+(start|stop|restart|enable|disable)/i, /\bservice\s+\S+\s+(start|stop|restart)/i,
  /\b(vim?|nano|emacs|code|subl)\b/i,
];

const SAFE_PATTERNS = [
  /^\s*cat\b/, /^\s*head\b/, /^\s*tail\b/, /^\s*less\b/, /^\s*more\b/, /^\s*grep\b/, /^\s*find\b/, /^\s*ls\b/,
  /^\s*pwd\b/, /^\s*echo\b/, /^\s*printf\b/, /^\s*wc\b/, /^\s*sort\b/, /^\s*uniq\b/, /^\s*diff\b/, /^\s*file\b/,
  /^\s*stat\b/, /^\s*du\b/, /^\s*df\b/, /^\s*tree\b/, /^\s*which\b/, /^\s*whereis\b/, /^\s*type\b/, /^\s*env\b/,
  /^\s*printenv\b/, /^\s*uname\b/, /^\s*whoami\b/, /^\s*id\b/, /^\s*date\b/, /^\s*cal\b/, /^\s*uptime\b/,
  /^\s*ps\b/, /^\s*top\b/, /^\s*htop\b/, /^\s*free\b/,
  /^\s*git\s+(status|log|diff|show|branch|remote|config\s+--get)/i, /^\s*git\s+ls-/i,
  /^\s*npm\s+(list|ls|view|info|search|outdated|audit)/i, /^\s*yarn\s+(list|info|why|audit)/i,
  /^\s*node\s+--version/i, /^\s*python\s+--version/i, /^\s*curl\s/i, /^\s*wget\s+-O\s*-/i, /^\s*jq\b/,
  /^\s*sed\s+-n/i, /^\s*awk\b/, /^\s*rg\b/, /^\s*fd\b/, /^\s*bat\b/, /^\s*eza\b/,
];

function isSafeCommand(command) {
  return !DESTRUCTIVE_PATTERNS.some((p) => p.test(command)) && SAFE_PATTERNS.some((p) => p.test(command));
}

function cleanStepText(text) {
  let cleaned = text
    .replace(/\*{1,2}([^*]+)\*{1,2}/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^(Use|Run|Execute|Create|Write|Read|Check|Verify|Update|Modify|Add|Remove|Delete|Install)\s+(the\s+)?/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length > 0) cleaned = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  return cleaned;
}

function extractTodoItems(message) {
  const items = [];
  // The last "Plan:" counts: a draft in the thinking block may come before the visible plan.
  const headers = [...message.matchAll(/\*{0,2}Plan:\*{0,2}\s*\n/gi)];
  if (headers.length === 0) return items;
  const last = headers[headers.length - 1];
  const section = message.slice(last.index + last[0].length);
  for (const match of section.matchAll(/^\s*(\d+)[.)]\s+(.+)$/gm)) {
    const text = match[2].trim().replace(/\*{1,2}$/, "").trim();
    if (text.length > 5 && !text.startsWith("/") && !text.startsWith("-")) {
      const cleaned = cleanStepText(text);
      if (cleaned.length > 3) items.push({ step: items.length + 1, text: cleaned, completed: false });
    }
  }
  return items;
}

function extractDoneSteps(message) {
  const steps = [];
  for (const match of message.matchAll(/\[DONE\s*:?\s*(\d+)\]/gi)) steps.push(Number(match[1]));
  for (const match of message.matchAll(/\bDone\s*:\s*(\d+)\b/gi)) steps.push(Number(match[1]));
  for (const match of message.matchAll(/\bStep\s*(\d+)\s+(?:is\s+)?(?:done|complete|completed|finished)\b/gi)) {
    steps.push(Number(match[1]));
  }
  return [...new Set(steps)];
}

function markCompletedSteps(text, items) {
  let marked = 0;
  for (const step of extractDoneSteps(text)) {
    const item = items.find((t) => t.step === step && !t.completed);
    if (item) {
      item.completed = true;
      marked++;
    }
  }
  return marked;
}

function allStepsComplete(message) {
  return (
    /(?:all|every)\s+steps?\s+(?:are|is\s+)?(?:done|complete|completed|finished)/i.test(message) ||
    /\b(?:the\s+)?plan\s+(?:is\s+)?(?:complete|completed|done)\b/i.test(message)
  );
}

const isAssistantMessage = (m) => m?.role === "assistant" && Array.isArray(m.content);

// Thinking counts too: reasoning models often put the [DONE:n] tags and plan drafts there.
const textOfMessage = (message) =>
  message.content.map((b) => (b.type === "text" ? b.text : b.type === "thinking" ? (b.thinking ?? "") : "")).join("\n");

export default function (pi) {
  let planModeEnabled = false;
  let executionMode = false;
  let todoItems = [];
  let toolsBeforePlanMode;

  pi.registerFlag("plan", { description: "Start in plan mode (read-only exploration)", type: "boolean", default: false });

  function updateStatus(ctx) {
    const theme = ctx.ui.theme;
    if (executionMode && todoItems.length > 0) {
      const completed = todoItems.filter((t) => t.completed).length;
      ctx.ui.setStatus("plan-mode", theme.fg("accent", `📋 ${completed}/${todoItems.length}`));
    } else if (planModeEnabled) {
      ctx.ui.setStatus("plan-mode", theme.fg("warning", "⏸ plan"));
    } else {
      ctx.ui.setStatus("plan-mode", undefined);
    }
    if (executionMode && todoItems.length > 0) {
      ctx.ui.setWidget("plan-todos", todoItems.map((item) => {
        const text = item.text.length > 60 ? `${item.text.slice(0, 57)}...` : item.text;
        if (item.completed) return theme.fg("success", "☑ ") + theme.fg("muted", theme.strikethrough(text));
        return `${theme.fg("muted", "☐ ")}${text}`;
      }));
    } else {
      ctx.ui.setWidget("plan-todos", undefined);
    }
  }

  const unique = (names) => [...new Set(names)];

  function enablePlanModeTools() {
    if (toolsBeforePlanMode === undefined) toolsBeforePlanMode = pi.getActiveTools();
    pi.setActiveTools(unique([...toolsBeforePlanMode.filter((n) => !PLAN_MODE_DISABLED_TOOLS.has(n)), ...PLAN_MODE_TOOLS]));
  }

  function restoreNormalModeTools() {
    pi.setActiveTools(
      toolsBeforePlanMode ?? unique([...NORMAL_MODE_TOOLS, ...pi.getActiveTools().filter((n) => !PLAN_MANAGED_TOOLS.has(n))]),
    );
    toolsBeforePlanMode = undefined;
  }

  function persistState() {
    pi.appendEntry("plan-mode", { enabled: planModeEnabled, todos: todoItems, executing: executionMode, toolsBeforePlanMode });
  }

  function togglePlanMode(ctx) {
    planModeEnabled = !planModeEnabled;
    executionMode = false;
    todoItems = [];
    if (planModeEnabled) {
      enablePlanModeTools();
      ctx.ui.notify("Plan mode enabled. Built-in write tools disabled.");
    } else {
      restoreNormalModeTools();
      ctx.ui.notify("Plan mode disabled. Full access restored.");
    }
    updateStatus(ctx);
    persistState();
  }

  pi.registerCommand("plan", {
    description: "Toggle plan mode (read-only exploration)",
    handler: async (_args, ctx) => togglePlanMode(ctx),
  });

  pi.registerCommand("todos", {
    description: "Show current plan todo list",
    handler: async (_args, ctx) => {
      if (todoItems.length === 0) return ctx.ui.notify("No todos. Create a plan first with /plan", "info");
      const list = todoItems.map((item, i) => `${i + 1}. ${item.completed ? "✓" : "○"} ${item.text}`).join("\n");
      ctx.ui.notify(`Plan Progress:\n${list}`, "info");
    },
  });

  pi.registerShortcut("ctrl+alt+p", { description: "Toggle plan mode", handler: async (ctx) => togglePlanMode(ctx) });

  pi.on("tool_call", async (event) => {
    if (!planModeEnabled || event.toolName !== "bash") return;
    const command = event.input.command;
    if (!isSafeCommand(command)) {
      return {
        block: true,
        reason: `Plan mode: command blocked (not allowlisted). Use /plan to disable plan mode first.\nCommand: ${command}`,
      };
    }
  });

  // Once plan mode is off, its instructions leave the context.
  pi.on("context", async (event) => {
    if (planModeEnabled) return;
    return {
      messages: event.messages.filter((m) => {
        if (m.customType === "plan-mode-context") return false;
        if (m.role !== "user") return true;
        if (typeof m.content === "string") return !m.content.includes("[PLAN MODE ACTIVE]");
        return !m.content?.some((c) => c.type === "text" && c.text?.includes("[PLAN MODE ACTIVE]"));
      }),
    };
  });

  pi.on("before_agent_start", async (event) => {
    if (event.messageType !== "user") return;
    if (planModeEnabled) {
      return {
        message: {
          customType: "plan-mode-context",
          content: `[PLAN MODE ACTIVE]
You are in plan mode - a read-only exploration mode for safe code analysis.

Restrictions:
- Built-in edit and write tools are disabled
- Other currently active tools remain available
- Bash is restricted to an allowlist of read-only commands

Ask clarifying questions using the questionnaire tool.
Use brave-search skill via bash for web research.

Create a detailed numbered plan under a "Plan:" header:

Plan:
1. First step description
2. Second step description
...

Do NOT attempt to make changes - just describe what you would do.`,
          display: false,
        },
      };
    }
    if (executionMode && todoItems.length > 0) {
      const todoList = todoItems.filter((t) => !t.completed).map((t) => `${t.step}. ${t.text}`).join("\n");
      return {
        message: {
          customType: "plan-execution-context",
          content: `[EXECUTING PLAN - Full tool access enabled]

Remaining steps:
${todoList}

Execute each step in order.
After completing a step, include a [DONE:n] tag in your response.`,
          display: false,
        },
      };
    }
  });

  pi.on("turn_end", async (event, ctx) => {
    if (!executionMode || todoItems.length === 0 || !isAssistantMessage(event.message)) return;
    markCompletedSteps(textOfMessage(event.message), todoItems);
    updateStatus(ctx);
    persistState();
  });

  pi.on("agent_end", async (event, ctx) => {
    const lastAssistant = [...event.messages].reverse().find(isAssistantMessage);
    if (executionMode && todoItems.length > 0) {
      // The model may wrap up without tags ("All steps complete").
      if (lastAssistant && allStepsComplete(textOfMessage(lastAssistant))) for (const t of todoItems) t.completed = true;
      if (todoItems.every((t) => t.completed)) {
        const done = todoItems.map((t) => `~~${t.text}~~`).join("\n");
        pi.sendMessage(
          { customType: "plan-complete", content: `**Plan Complete!** ✓\n\n${done}`, display: true },
          { deliverAs: "nextTurn" },
        );
        executionMode = false;
        todoItems = [];
        updateStatus(ctx);
        persistState();
      }
      return;
    }

    if (!planModeEnabled || !ctx.hasUI) return;
    if (lastAssistant) {
      const extracted = extractTodoItems(textOfMessage(lastAssistant));
      if (extracted.length > 0) todoItems = extracted;
    }
    if (todoItems.length === 0) return;
    persistState();

    const planTodoListMessage = {
      customType: "plan-todo-list",
      content: `**Plan Steps (${todoItems.length}):**\n\n${todoItems.map((t, i) => `${i + 1}. ☐ ${t.text}`).join("\n")}`,
      display: true,
    };
    const choice = await ctx.ui.select("Plan mode - what next?", [
      "Execute the plan (track progress)",
      "Stay in plan mode",
      "Refine the plan",
    ]);

    if (choice?.startsWith("Execute")) {
      planModeEnabled = false;
      executionMode = true;
      restoreNormalModeTools();
      updateStatus(ctx);
      persistState();
      const remaining = todoItems.map((t) => `${t.step}. ${t.text}`).join("\n");
      const content = `Execute the plan.

Remaining steps:
${remaining}

Start with: ${todoItems[0].text}
After completing a step, include a [DONE:n] tag in your response.`;
      pi.sendMessage(planTodoListMessage, { deliverAs: "followUp" });
      pi.sendMessage({ customType: "plan-mode-execute", content, display: true }, { triggerTurn: true, deliverAs: "followUp" });
    } else if (choice === "Refine the plan") {
      const refinement = await ctx.ui.editor("Refine the plan:", "");
      if (refinement?.trim()) {
        pi.sendMessage(planTodoListMessage, { deliverAs: "followUp" });
        pi.sendUserMessage(refinement.trim(), { deliverAs: "followUp" });
      }
    }
  });

  pi.on("session_start", async (_event, ctx) => {
    if (pi.getFlag("plan") === true) planModeEnabled = true;
    const entries = ctx.sessionManager.getEntries();
    const saved = entries.filter((e) => e.type === "custom" && e.customType === "plan-mode").pop();
    if (saved?.data) {
      planModeEnabled = saved.data.enabled ?? planModeEnabled;
      todoItems = saved.data.todos ?? todoItems;
      executionMode = saved.data.executing ?? executionMode;
      toolsBeforePlanMode = saved.data.toolsBeforePlanMode ?? toolsBeforePlanMode;
    }
    // On resume, tags of the plan that is running tick its steps off again, not those of earlier plans.
    if (saved && executionMode && todoItems.length > 0) {
      const from = entries.findLastIndex((e) => e.customType === "plan-mode-execute") + 1;
      const messages = entries.slice(from).filter((e) => e.type === "message" && isAssistantMessage(e.message));
      markCompletedSteps(messages.map((e) => textOfMessage(e.message)).join("\n"), todoItems);
    }
    if (planModeEnabled) enablePlanModeTools();
    updateStatus(ctx);
  });
}
