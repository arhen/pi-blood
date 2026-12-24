// Summarizes the whole conversation with another model when the session compacts, instead of keeping the
// latest turns. Change MODEL to the model that should write the summary.

const MODEL = ["openai", "gpt-5-mini"];

export default function (pi) {
  pi.on("session_before_compact", async (event, ctx) => {
    const { messagesToSummarize, turnPrefixMessages, tokensBefore, firstKeptEntryId, previousSummary } = event.preparation;
    const model = ctx.modelRegistry.find(...MODEL);
    if (!model) {
      ctx.ui.notify("Could not find " + MODEL.join("/") + ", using default compaction", "warning");
      return;
    }
    const textOf = (content) => typeof content === "string" ? content : (content ?? []).map((c) => c.text ?? c.name ?? "").join(" ");
    const conversation = [...messagesToSummarize, ...turnPrefixMessages].map((m) => m.role + ": " + textOf(m.content)).join("\n");
    const before = previousSummary ? "\n\nThe summary so far:\n" + previousSummary : "";
    const prompt = "Summarize this conversation: the goals, the decisions, the files changed, what is left to do." +
      before + "\n\n<conversation>\n" + conversation + "\n</conversation>";
    try {
      const response = await ctx.modelRegistry.complete(model, { messages: [{ role: "user", content: prompt }] }, { maxTokens: 8192, cacheRetention: "none" });
      const summary = response.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
      if (!summary.trim()) {
        ctx.ui.notify("Compaction summary was empty, using default compaction", "warning");
        return;
      }
      return { compaction: { summary, firstKeptEntryId, tokensBefore } };
    } catch (error) {
      ctx.ui.notify("Compaction failed: " + error.message, "error");
    }
  });
}
