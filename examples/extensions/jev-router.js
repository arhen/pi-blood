// A virtual model, jev/auto, that plans on a strong model and implements on a cheap one. The Jev classifier
// rates the first message: GPT-5.6 Sol plans complex work, GPT-5.6 Terra the rest. After the first successful
// edit or write, the same turn goes on with GPT-5.6 Luna, so the session changes models once.
// Needs TYPESAFE_API_KEY and an OpenAI Codex sign-in: pi-blood -e ./jev-router.js --model jev/auto

const PROVIDER = "openai-codex";
const SOL = "gpt-5.6-sol";
const TERRA = "gpt-5.6-terra";
const LUNA = "gpt-5.6-luna";
const EDIT_TOOLS = new Set(["edit", "write"]);

function routeTo(request, ctx, id, state) {
  const model = ctx.modelRegistry.find(PROVIDER, id);
  if (!model) throw new Error("Model " + PROVIDER + "/" + id + " is not in the catalog");
  return { model, thinkingLevel: request.thinkingLevel, state };
}

function lastUserText(messages) {
  const content = messages.filter((m) => m.role === "user").at(-1)?.content ?? "";
  if (typeof content === "string") return content;
  return content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
}

function editedThisTurn(messages) {
  const lastUser = messages.findLastIndex((m) => m.role === "user");
  return messages.slice(lastUser + 1).some((m) => m.role === "toolResult" && EDIT_TOOLS.has(m.toolName) && !m.isError);
}

async function choosePlanningModel(request, ctx) {
  // A planning model the session already uses is kept: switching to jev/auto then costs no cache miss.
  const previous = request.previous?.model;
  if (previous?.provider === PROVIDER && (previous.id === SOL || previous.id === TERRA)) return previous.id;
  const jev = ctx.modelRegistry.findOfType("classifier", "typesafe", "jev-latest");
  if (!jev) return TERRA;
  const result = await ctx.modelRegistry.classify(jev, {
    state: { prompt: lastUserText(request.messages).slice(0, 16000) },
    questions: {
      complexity: {
        type: "choice",
        instructions: "How demanding is the software engineering work requested in `prompt`?",
        criteria: { standard: "Ordinary features, fixes, reviews, or questions", complex: "Subtle design, cross-cutting changes, or hard debugging" },
      },
    },
  });
  const answer = result.stopReason === "stop" ? result.answers.complexity : undefined;
  return answer && (answer.probabilities?.complex ?? 0) >= 0.5 ? SOL : TERRA;
}

export default function (pi) {
  pi.registerVirtualModel({
    provider: "jev",
    id: "auto",
    name: "Auto (Jev)",
    thinkingLevels: ["low", "medium", "high", "xhigh"],
    contextWindow: 272000,
    maxTokens: 128000,
    async route(request, ctx) {
      if (request.reason === "direct") return routeTo(request, ctx, LUNA);
      const state = request.state;
      if (!state) {
        const model = await choosePlanningModel(request, ctx);
        return routeTo(request, ctx, model, { phase: "planning", model });
      }
      if (state.phase === "planning" && editedThisTurn(request.messages)) {
        return routeTo(request, ctx, LUNA, { phase: "implementation", model: LUNA });
      }
      return routeTo(request, ctx, state.model);
    },
  });
}
