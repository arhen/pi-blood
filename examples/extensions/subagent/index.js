// Subagent tool: hands a task to another pi-blood process with its own context window.
// Modes: single { agent, task }, parallel { tasks: [...] }, chain { chain: [...] } with {previous}.
// Agents are Markdown files with `name`, `description`, optional `tools` and `model` in ~/.pi-blood/agents,
// or in <project>/.pi-blood/agents when agentScope asks for them.

const MAX_PARALLEL_TASKS = 8;
const MAX_CONCURRENCY = 4;
const COLLAPSED_ITEM_COUNT = 10;
const MAX_BYTES = 50 * 1024;
const MAX_LINES = 2000;
const NOTICE_RESERVE = 256;

const bytesOf = (text) => {
  let n = 0;
  for (const c of text) {
    const u = c.codePointAt(0);
    n += u < 0x80 ? 1 : u < 0x800 ? 2 : u < 0x10000 ? 3 : 4;
  }
  return n;
};

/** The longest head of `text` that has at most `max` bytes, cut between characters. */
const cutBytes = (text, max) => {
  let n = 0, out = "";
  for (const c of text) {
    n += bytesOf(c);
    if (n > max) break;
    out += c;
  }
  return out;
};

function truncateTaskOutput(output) {
  if (bytesOf(output) <= MAX_BYTES) return output;
  const kept = cutBytes(output, MAX_BYTES);
  return `${kept}\n\n[Output truncated: ${bytesOf(output) - bytesOf(kept)} bytes omitted. Full output preserved in tool details.]`;
}

/** Whole lines from the start, within the limits of a tool result. */
function truncateModelOutput(output) {
  if (bytesOf(output) <= MAX_BYTES && output.split("\n").length <= MAX_LINES) return output;
  const kept = [];
  let size = 0;
  for (const line of output.split("\n").slice(0, MAX_LINES - 2)) {
    size += bytesOf(line) + (kept.length ? 1 : 0);
    if (size > MAX_BYTES - NOTICE_RESERVE) break;
    kept.push(line);
  }
  const body = kept.join("\n");
  const notice = `[Output truncated: ${bytesOf(output) - bytesOf(body)} bytes omitted. Full output preserved in tool details.]`;
  return body ? `${body}\n\n${notice}` : notice;
}

function formatTokens(count) {
  if (count < 1000) return count.toString();
  if (count < 10000) return `${(count / 1000).toFixed(1)}k`;
  if (count < 1000000) return `${Math.round(count / 1000)}k`;
  return `${(count / 1000000).toFixed(1)}M`;
}

function formatUsage(usage, model) {
  const parts = [];
  if (usage.turns) parts.push(`${usage.turns} turn${usage.turns > 1 ? "s" : ""}`);
  if (usage.input) parts.push(`↑${formatTokens(usage.input)}`);
  if (usage.output) parts.push(`↓${formatTokens(usage.output)}`);
  if (usage.cacheRead) parts.push(`R${formatTokens(usage.cacheRead)}`);
  if (usage.cacheWrite) parts.push(`W${formatTokens(usage.cacheWrite)}`);
  if (usage.cost) parts.push(`$${usage.cost.toFixed(4)}`);
  if (usage.contextTokens > 0) parts.push(`ctx:${formatTokens(usage.contextTokens)}`);
  if (model) parts.push(model);
  return parts.join(" ");
}

const resolvePath = (base, path) => {
  const windows = /^[A-Za-z]:[\\/]/;
  const full = path.startsWith("/") || windows.test(path) ? path : `${base}/${path}`;
  const drive = windows.test(full) ? full.slice(0, 2) : "";
  const out = [];
  for (const part of (drive ? full.slice(2).replaceAll("\\", "/") : full).split("/")) {
    if (part === "..") out.pop();
    else if (part && part !== ".") out.push(part);
  }
  return `${drive}/${out.join("/")}`;
};

function formatToolCall(name, args, theme, home) {
  const short = (p) => (home && p.startsWith(home) ? `~${p.slice(home.length)}` : p);
  const path = () => short(String(args.file_path || args.path || "..."));
  const clip = (text, n) => (text.length > n ? `${text.slice(0, n)}...` : text);
  if (name === "bash") return theme.fg("muted", "$ ") + theme.fg("toolOutput", clip(String(args.command || "..."), 60));
  if (name === "read") {
    let text = theme.fg("accent", path());
    if (args.offset !== undefined || args.limit !== undefined) {
      const start = args.offset ?? 1;
      const end = args.limit !== undefined ? start + args.limit - 1 : undefined;
      text += theme.fg("warning", `:${start}${end ? `-${end}` : ""}`);
    }
    return theme.fg("muted", "read ") + text;
  }
  if (name === "write") {
    const lines = String(args.content || "").split("\n").length;
    return theme.fg("muted", "write ") + theme.fg("accent", path()) + (lines > 1 ? theme.fg("dim", ` (${lines} lines)`) : "");
  }
  if (name === "edit") return theme.fg("muted", "edit ") + theme.fg("accent", path());
  if (name === "ls") return theme.fg("muted", "ls ") + theme.fg("accent", short(args.path || "."));
  if (name === "find") {
    return theme.fg("muted", "find ") + theme.fg("accent", args.pattern || "*") + theme.fg("dim", ` in ${short(args.path || ".")}`);
  }
  if (name === "grep") {
    return theme.fg("muted", "grep ") + theme.fg("accent", `/${args.pattern || ""}/`) + theme.fg("dim", ` in ${short(args.path || ".")}`);
  }
  return theme.fg("accent", name) + theme.fg("dim", ` ${clip(JSON.stringify(args), 50)}`);
}

function finalOutput(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role !== "assistant") continue;
    for (const part of messages[i].content) if (part.type === "text") return part.text;
  }
  return "";
}

const isFailed = (r) => r.status === "failed" || r.status === "aborted";

function failureEvidence(r) {
  const evidence = [], seen = new Set();
  const add = (label, value) => {
    const text = value?.trim();
    if (!text || seen.has(text)) return;
    seen.add(text);
    evidence.push(`${label}: ${text}`);
  };
  add("Error", r.errorMessage);
  add("Signal", r.terminationSignal);
  add("stderr", r.stderr);
  add("Assistant output", finalOutput(r.messages));
  return evidence.join("\n\n") || "(no output)";
}

const failureSummary = (r) =>
  r.errorMessage?.trim() || (r.terminationSignal ? `Terminated by signal ${r.terminationSignal}` : "") ||
  r.stderr.trim() || finalOutput(r.messages) || "(no output)";

const resultOutput = (r) => (isFailed(r) ? failureEvidence(r) : finalOutput(r.messages) || "(no output)");

const emptyUsage = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, contextTokens: 0, turns: 0 });

const newResult = (agent, task, step, status, errorMessage) => ({
  agent, agentSource: "unknown", task, status, exitCode: null, messages: [], stderr: "", usage: emptyUsage(), errorMessage, step,
});

const displayItems = (messages) => {
  const items = [];
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    for (const part of m.content) {
      if (part.type === "text") items.push({ type: "text", text: part.text });
      else if (part.type === "toolCall") items.push({ type: "toolCall", name: part.name, args: part.arguments });
    }
  }
  return items;
};

async function mapWithConcurrency(items, concurrency, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const current = next++;
      results[current] = await fn(items[current], current);
    }
  }));
  return results;
}

const TASK_ITEM = (task) => ({
  type: "object",
  properties: {
    agent: { type: "string", description: "Name of the agent to invoke" },
    task: { type: "string", description: task },
    cwd: { type: "string", description: "Working directory for the agent process" },
  },
  required: ["agent", "task"],
});

export default function (pi) {
  const userDir = `${pi.dir}/agents`;

  const exists = async (flag, path) => (await pi.exec("test", [flag, path])).code === 0;
  const realpath = async (path) => (await pi.exec("realpath", [path])).stdout.trim() || path;

  async function loadAgents(dir, source) {
    const listed = await pi.exec("ls", ["-1", dir]);
    if (listed.code !== 0) return [];
    const agents = [];
    for (const name of listed.stdout.split("\n")) {
      if (!name.endsWith(".md")) continue;
      const filePath = `${dir}/${name}`;
      const read = await pi.exec("cat", [filePath]);
      if (read.code !== 0) continue;
      let parsed;
      // One bad file must not hide the other agents.
      try { parsed = await pi.parseFrontmatter(read.stdout); } catch { continue; }
      const { frontmatter, body } = parsed;
      if (!frontmatter.name || !frontmatter.description) continue;
      const tools = (frontmatter.tools ?? "").split(",").map((t) => t.trim()).filter(Boolean);
      agents.push({
        name: frontmatter.name, description: frontmatter.description, tools: tools.length ? tools : undefined,
        model: frontmatter.model || undefined, systemPrompt: body, source, filePath,
      });
    }
    return agents;
  }

  async function discover(cwd, scope) {
    let projectAgentsDir = null;
    for (let dir = cwd; ; dir = resolvePath(dir, "..")) {
      if (await exists("-d", resolvePath(dir, ".pi-blood/agents"))) { projectAgentsDir = resolvePath(dir, ".pi-blood/agents"); break; }
      if (resolvePath(dir, "..") === dir) break;
    }
    const byName = new Map();
    if (scope !== "project") for (const a of await loadAgents(userDir, "user")) byName.set(a.name, a);
    if (scope !== "user" && projectAgentsDir) for (const a of await loadAgents(projectAgentsDir, "project")) byName.set(a.name, a);
    return { agents: [...byName.values()], projectAgentsDir };
  }

  async function resolveAgent(base, scope, name, cwd) {
    const effective = resolvePath(base, cwd ?? ".");
    const { agents } = await discover(effective, scope);
    return { agent: agents.find((a) => a.name === name), available: agents, cwd: effective };
  }

  async function runAgent(defaults, resolved, agentName, task, step, signal, onUpdate, makeDetails) {
    const aborted = () => newResult(agentName, task, step, "aborted", "Subagent was aborted before starting");
    if (signal?.aborted) return aborted();
    const { agent, cwd } = resolved;
    if (!agent) {
      const available = resolved.available.map((a) => `"${a.name}"`).join(", ") || "none";
      return newResult(agentName, task, step, "failed", `Unknown agent: "${agentName}". Available agents: ${available}.`);
    }
    const args = ["--mode", "json", "-p", "--no-session"];
    const model = agent.model ?? defaults.model;
    if (model) args.push("--model", model);
    if (!agent.model && defaults.thinkingLevel) args.push("--thinking", defaults.thinkingLevel);
    if (agent.tools) args.push("--tools", agent.tools.join(","));

    const result = { ...newResult(agentName, task, step, "running"), agentSource: agent.source, model };
    const emit = () => onUpdate?.({
      content: [{ type: "text", text: finalOutput(result.messages) || "(running...)" }],
      details: makeDetails([result]),
    });
    let tmp;
    try {
      if (agent.systemPrompt.trim()) {
        tmp = (await pi.exec("mktemp", ["-d", "-t", "pi-subagent.XXXXXX"])).stdout.trim();
        // The shell tools of Windows have a /tmp of their own.
        if (/^[A-Za-z]:/.test(pi.dir)) tmp = (await pi.exec("cygpath", ["-m", tmp])).stdout.trim() || tmp;
        const path = `${tmp}/prompt-${agent.name.replace(/[^\w.-]+/g, "_")}.md`;
        await pi.tools.write({ path, content: agent.systemPrompt });
        args.push("--append-system-prompt", path);
      }
      if (signal?.aborted) return Object.assign(result, { status: "aborted", errorMessage: "Subagent was aborted before starting" });
      args.push(`Task: ${task}`);
      emit();

      const done = await pi.spawn(pi.execPath, args, {
        cwd,
        onStdout: (line) => {
          let event;
          try { event = JSON.parse(line); } catch { return; }
          const message = event.type === "message_end" ? event.message : undefined;
          if (!["user", "assistant", "toolResult"].includes(message?.role)) return;
          result.messages.push(message);
          if (message.role === "assistant") {
            const usage = message.usage ?? {};
            result.usage.turns++;
            result.usage.input += usage.input ?? 0;
            result.usage.output += usage.output ?? 0;
            result.usage.cacheRead += usage.cacheRead ?? 0;
            result.usage.cacheWrite += usage.cacheWrite ?? 0;
            result.usage.cost += usage.cost?.total ?? 0;
            result.usage.contextTokens = usage.totalTokens ?? 0;
            result.model ??= message.model;
            result.stopReason = message.stopReason;
            result.errorMessage = message.errorMessage;
          }
          emit();
        },
      });

      result.exitCode = done.code;
      result.stderr = done.stderr;
      result.terminationSignal = done.signal ?? undefined;
      if (done.aborted) {
        result.status = "aborted";
        result.errorMessage ||= "Subagent was aborted";
      } else if (done.error) {
        result.status = "failed";
        result.errorMessage = `Failed to spawn subagent: ${done.error}`;
      } else if (done.signal) {
        result.status = "failed";
        result.errorMessage ||= `Subagent terminated by signal ${done.signal}`;
      } else if (done.code !== 0) {
        result.status = "failed";
        result.errorMessage ||= `Subagent exited with code ${done.code}`;
      } else {
        result.status = result.stopReason === "aborted" ? "aborted" : result.stopReason === "error" ? "failed" : "completed";
      }
      return result;
    } finally {
      // `signal: null`: cleaning up must also happen when the run was stopped.
      if (tmp) await pi.exec("rm", ["-rf", tmp], { signal: null });
    }
  }

  // A tool result carries no error state of its own, so the hook sets it.
  pi.on("tool_result", (event) => {
    if (event.toolName === "subagent" && event.details?.isError) return { isError: true };
  });

  pi.registerTool({
    name: "subagent",
    description: [
      "Delegate tasks to specialized subagents with isolated context.",
      "Modes: single (agent + task), parallel (tasks array), chain (sequential with {previous} placeholder).",
      `Default agent scope is "user" (from ${userDir}).`,
      'To enable project-local agents in .pi-blood/agents, set agentScope: "both" (or "project").',
    ].join(" "),
    parameters: {
      type: "object",
      properties: {
        agent: { type: "string", description: "Name of the agent to invoke (for single mode)" },
        task: { type: "string", description: "Task to delegate (for single mode)" },
        tasks: { type: "array", items: TASK_ITEM("Task to delegate to the agent"), description: "Array of {agent, task} for parallel execution" },
        chain: { type: "array", items: TASK_ITEM("Task with optional {previous} placeholder for prior output"), description: "Array of {agent, task} for sequential execution" },
        agentScope: { type: "string", enum: ["user", "project", "both"], description: 'Which agent directories to use. Default: "user". Use "both" to include project-local agents.', default: "user" },
        confirmProjectAgents: { type: "boolean", description: "Prompt before running project-local agents. Default: true.", default: true },
        cwd: { type: "string", description: "Working directory for the agent process (single mode)" },
      },
    },

    async execute(_id, params, signal, onUpdate, ctx) {
      const scope = params.agentScope ?? "user";
      const defaults = {
        model: ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined,
        thinkingLevel: ctx.thinkingLevel,
      };
      const discovery = await discover(ctx.cwd, scope);
      const hasChain = (params.chain?.length ?? 0) > 0;
      const hasTasks = (params.tasks?.length ?? 0) > 0;
      const hasSingle = Boolean(params.agent && params.task);
      const makeDetails = (mode, forceError = false) => (results) => ({ mode, results, isError: forceError || results.some(isFailed) });
      const answer = (text, details) => ({ content: [{ type: "text", text }], details });

      if (Number(hasChain) + Number(hasTasks) + Number(hasSingle) !== 1) {
        const available = discovery.agents.map((a) => `${a.name} (${a.source})`).join(", ") || "none";
        return answer(`Invalid parameters. Provide exactly one mode.\nAvailable agents: ${available}`, makeDetails("single", true)([]));
      }

      const asked = hasChain ? params.chain : hasTasks ? params.tasks : [params];
      if (hasTasks && asked.length > MAX_PARALLEL_TASKS) {
        return answer(`Too many parallel tasks (${asked.length}). Max is ${MAX_PARALLEL_TASKS}.`, makeDetails("parallel", true)([]));
      }
      const resolved = [];
      for (const item of asked) resolved.push(await resolveAgent(ctx.cwd, scope, item.agent, item.cwd));
      const mode = hasChain ? "chain" : hasTasks ? "parallel" : "single";

      if (scope !== "user" && (params.confirmProjectAgents ?? true) && ctx.hasUI) {
        const byPath = new Map();
        for (const { agent } of resolved) if (agent?.source === "project") byPath.set(agent.filePath, agent);
        // Trust covers the session's own project only, not one a task's cwd leads to.
        const trusted = ctx.isProjectTrusted() && discovery.projectAgentsDir ? await realpath(discovery.projectAgentsDir) : undefined;
        const ask = [];
        for (const agent of byPath.values()) {
          if (!trusted || (await realpath(resolvePath(agent.filePath, ".."))) !== trusted) ask.push(agent);
        }
        if (ask.length > 0) {
          const sources = ask.map((a) => `- ${a.name}: ${a.filePath}`).join("\n");
          const ok = await ctx.ui.confirm(
            "Run project-local agents?",
            `Sources:\n${sources}\n\nProject agents are repo-controlled. Only continue for trusted repositories.`,
          );
          if (!ok) return answer("Canceled: project-local agents not approved.", makeDetails(mode)([]));
        }
      }

      if (hasChain) {
        const results = [];
        let previous = "";
        for (let i = 0; i < asked.length; i++) {
          const step = asked[i];
          const task = step.task.replace(/\{previous\}/g, () => previous);
          const update = onUpdate && ((partial) => {
            const current = partial.details?.results[0];
            if (current) onUpdate({ content: partial.content, details: makeDetails("chain")([...results, current]) });
          });
          const result = await runAgent(defaults, resolved[i], step.agent, task, i + 1, signal, update, makeDetails("chain"));
          results.push(result);
          if (isFailed(result)) {
            return answer(truncateModelOutput(`Chain stopped at step ${i + 1} (${step.agent}): ${resultOutput(result)}`), makeDetails("chain")(results));
          }
          previous = finalOutput(result.messages);
        }
        return answer(truncateModelOutput(previous || "(no output)"), makeDetails("chain")(results));
      }

      if (hasTasks) {
        const all = asked.map((t) => newResult(t.agent, t.task, undefined, "pending"));
        const emit = () => {
          const running = all.filter((r) => r.status === "running").length;
          const pending = all.filter((r) => r.status === "pending").length;
          onUpdate?.({
            content: [{ type: "text", text: `Parallel: ${all.length - running - pending}/${all.length} done, ${running} running, ${pending} pending...` }],
            details: makeDetails("parallel")([...all]),
          });
        };
        const results = await mapWithConcurrency(asked, MAX_CONCURRENCY, async (t, index) => {
          const update = (partial) => {
            if (partial.details?.results[0]) {
              all[index] = partial.details.results[0];
              emit();
            }
          };
          const result = await runAgent(defaults, resolved[index], t.agent, t.task, undefined, signal, update, makeDetails("parallel"));
          all[index] = result;
          emit();
          return result;
        });
        const summaries = results.map((r) => {
          const status = isFailed(r) && r.stopReason && r.stopReason !== "end" ? `${r.status} (${r.stopReason})` : r.status;
          return `### [${r.agent}] ${status}\n\n${truncateTaskOutput(resultOutput(r))}`;
        });
        const succeeded = results.filter((r) => !isFailed(r)).length;
        return answer(`Parallel: ${succeeded}/${results.length} succeeded\n\n${summaries.join("\n\n---\n\n")}`, makeDetails("parallel")(results));
      }

      const result = await runAgent(defaults, resolved[0], params.agent, params.task, undefined, signal, onUpdate, makeDetails("single"));
      const text = isFailed(result)
        ? `Agent ${result.stopReason || result.status}: ${resultOutput(result)}`
        : finalOutput(result.messages) || "(no output)";
      return answer(truncateModelOutput(text), makeDetails("single")([result]));
    },

    renderCall(args, theme) {
      const scope = args.agentScope ?? "user";
      const title = theme.fg("toolTitle", theme.bold("subagent "));
      const clip = (text, n) => (text.length > n ? `${text.slice(0, n)}...` : text);
      const many = (label, list, line) => {
        const lines = [title + theme.fg("accent", label) + theme.fg("muted", ` [${scope}]`), ...list.slice(0, 3).map(line)];
        if (list.length > 3) lines.push(`  ${theme.fg("muted", `... +${list.length - 3} more`)}`);
        return lines;
      };
      if (args.chain?.length) {
        return many(`chain (${args.chain.length} steps)`, args.chain, (step, i) =>
          `  ${theme.fg("muted", `${i + 1}.`)} ${theme.fg("accent", step.agent)}${theme.fg("dim", ` ${clip(step.task.replace(/\{previous\}/g, "").trim(), 40)}`)}`);
      }
      if (args.tasks?.length) {
        return many(`parallel (${args.tasks.length} tasks)`, args.tasks, (t) =>
          `  ${theme.fg("accent", t.agent)}${theme.fg("dim", ` ${clip(t.task, 40)}`)}`);
      }
      return [
        title + theme.fg("accent", args.agent || "...") + theme.fg("muted", ` [${scope}]`),
        `  ${theme.fg("dim", args.task ? clip(args.task, 60) : "...")}`,
      ];
    },

    renderResult(result, { expanded }, theme) {
      const details = result.details;
      const plain = result.content[0]?.type === "text" ? result.content[0].text : "(no output)";
      if (!details || details.results.length === 0) return plain;
      const icon = (r) =>
        r.status === "pending" || r.status === "running" ? theme.fg("warning", "⏳") : isFailed(r) ? theme.fg("error", "✗") : theme.fg("success", "✓");
      const toolLine = (item) => theme.fg("muted", "→ ") + formatToolCall(item.name, item.args, theme, pi.home);
      const items = (list, limit) => {
        const lines = list.length > limit ? [theme.fg("muted", `... ${list.length - limit} earlier items`)] : [];
        for (const item of list.slice(-limit)) {
          lines.push(item.type === "text" ? theme.fg("toolOutput", expanded ? item.text : item.text.split("\n").slice(0, 3).join("\n")) : toolLine(item));
        }
        return lines;
      };
      const total = (results) => {
        const sum = emptyUsage();
        for (const r of results) for (const key of ["input", "output", "cacheRead", "cacheWrite", "cost", "turns"]) sum[key] += r.usage[key];
        return formatUsage(sum);
      };
      const evidence = (r) => [
        ...(isFailed(r) && r.errorMessage ? [theme.fg("error", `Error: ${r.errorMessage}`)] : []),
        ...(r.terminationSignal ? [theme.fg("error", `Signal: ${r.terminationSignal}`)] : []),
        ...(r.stderr.trim() ? [theme.fg("error", `stderr: ${r.stderr.trim()}`)] : []),
      ];
      const full = (r) => {
        const lines = displayItems(r.messages).filter((i) => i.type === "toolCall").map(toolLine);
        const output = finalOutput(r.messages);
        if (output) lines.push("", output.trim());
        const usage = formatUsage(r.usage, r.model);
        if (usage) lines.push(theme.fg("dim", usage));
        return lines;
      };
      const head = (r) =>
        `${icon(r)} ${theme.fg("toolTitle", theme.bold(r.agent))}${theme.fg("muted", ` (${r.agentSource})`)}` +
        (r.status === "pending" || r.status === "running"
          ? ` ${theme.fg("warning", `[${r.status}]`)}`
          : isFailed(r) ? ` ${theme.fg("error", `[${r.stopReason ?? r.status}]`)}` : "");

      if (details.mode === "single") {
        const r = details.results[0];
        if (expanded) {
          return [head(r), ...evidence(r), "", theme.fg("muted", "─── Task ───"), theme.fg("dim", r.task), "",
            theme.fg("muted", "─── Output ───"), ...(r.messages.length ? full(r) : [theme.fg("muted", "(no output)")])];
        }
        const list = displayItems(r.messages);
        const lines = [head(r)];
        if (isFailed(r) && r.errorMessage) lines.push(theme.fg("error", `Error: ${r.errorMessage}`));
        else if (list.length === 0) lines.push(theme.fg("muted", "(no output)"));
        else {
          lines.push(...items(list, COLLAPSED_ITEM_COUNT));
          if (list.length > COLLAPSED_ITEM_COUNT) lines.push(theme.fg("muted", "(Ctrl+O to expand)"));
        }
        const usage = formatUsage(r.usage, r.model);
        if (usage) lines.push(theme.fg("dim", usage));
        return lines;
      }

      const chain = details.mode === "chain";
      const running = details.results.filter((r) => r.status === "running").length;
      const pending = details.results.filter((r) => r.status === "pending").length;
      const succeeded = details.results.filter((r) => r.status === "completed").length;
      const failed = details.results.filter(isFailed).length;
      const active = running > 0 || pending > 0;
      const mark = active
        ? theme.fg("warning", "⏳")
        : chain ? theme.fg(succeeded === details.results.length ? "success" : "error", succeeded === details.results.length ? "✓" : "✗")
          : theme.fg(failed ? "warning" : "success", failed ? "◐" : "✓");
      const status = chain
        ? `${succeeded}/${details.results.length} steps`
        : active ? `${succeeded + failed}/${details.results.length} done, ${running} running, ${pending} pending` : `${succeeded}/${details.results.length} tasks`;
      const lines = [`${mark} ${theme.fg("toolTitle", theme.bold(chain ? "chain " : "parallel "))}${theme.fg("accent", status)}`];
      for (const r of details.results) {
        lines.push("", `${theme.fg("muted", chain ? `─── Step ${r.step}: ` : "─── ")}${theme.fg("accent", r.agent)} ${icon(r)}`);
        if (expanded && !active) {
          lines.push(theme.fg("muted", "Task: ") + theme.fg("dim", r.task), ...evidence(r), ...full(r));
          continue;
        }
        const list = displayItems(r.messages);
        if (list.length) lines.push(...items(list, 5));
        else if (r.status === "pending" || r.status === "running") lines.push(theme.fg("muted", `(${r.status}...)`));
        else lines.push(theme.fg(isFailed(r) ? "error" : "muted", isFailed(r) ? failureSummary(r) : "(no output)"));
      }
      if (!active) {
        const usage = total(details.results);
        if (usage) lines.push("", theme.fg("dim", `Total: ${usage}`));
      }
      if (!expanded) lines.push(theme.fg("muted", "(Ctrl+O to expand)"));
      return lines;
    },
  });
}
