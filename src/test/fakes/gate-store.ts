// In-memory GateStore. It copies on the way in and out, as a database does.
import type { GateResult, GateStore } from "../../ports/gate-store";

export function createFakeGateStore(): GateStore {
  const results: GateResult[] = [];
  const order = (a: GateResult["scores"][number], b: GateResult["scores"][number]) =>
    a.taskId.localeCompare(b.taskId) || a.criterion.localeCompare(b.criterion);
  return {
    save: async (result) => {
      const stored: GateResult = { ...structuredClone(result), id: `gate-result-${results.length + 1}` };
      stored.scores.sort(order);
      results.push(stored);
      return structuredClone(stored);
    },
    list: async (filter) =>
      structuredClone(results.filter((r) => !filter?.sublevelId || r.sublevelId === filter.sublevelId)).sort((a, b) =>
        a.at.localeCompare(b.at),
      ),
    rate: async (resultId, { taskId, criterion }, { humanBand, raterNote }) => {
      const score = results
        .find((r) => r.id === resultId)
        ?.scores.find((s) => s.taskId === taskId && s.criterion === criterion);
      if (!score) throw new Error("no such score to rate");
      score.humanBand = humanBand;
      if (raterNote === undefined) delete score.raterNote;
      else score.raterNote = raterNote;
    },
  };
}
