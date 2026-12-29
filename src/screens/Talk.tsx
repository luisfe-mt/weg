import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { listSublevels } from "@/content/curriculum";
import type { Sublevel, TalkScenario } from "@/content/types";
import { currentSublevel } from "@/engine/lesson";
import { startGoals, toggleGoal, type GoalState } from "@/engine/talk";
import type { L1 } from "@/ports/ai-gateway";
import type { Services } from "./session/types";
import { Conversation } from "./talk/Conversation";
import { TEXT } from "./talk/messages";

interface Loaded {
  sublevel: Sublevel;
  l1: L1;
  offline: boolean;
}

async function load({ settings }: Services): Promise<Loaded> {
  const [id, l1, offline] = await Promise.all([
    settings.get("currentSublevelId"),
    settings.get("explanationLanguage"),
    settings.get("offlineMode"),
  ]);
  return { sublevel: currentSublevel(listSublevels(), id), l1: l1 ?? "en", offline: offline ?? false };
}

function Card({ scenario, l1, onStart, onBack }: { scenario: TalkScenario; l1: L1; onStart(): void; onBack(): void }) {
  return (
    <div className="flex flex-col items-start gap-3">
      <p lang={l1} className="text-lg">
        {scenario.situation[l1]}
      </p>
      <p>
        Your partner: <span lang="de">{scenario.partnerRole}</span>
      </p>
      <p>
        You: <span lang="de">{scenario.learnerRole}</span>
      </p>
      <div className="flex gap-2">
        <Button size="lg" className="focus-visible:ring-ring" autoFocus onClick={onStart}>
          Start conversation
        </Button>
        <Button size="lg" variant="ghost" className="focus-visible:ring-ring" onClick={onBack}>
          Back
        </Button>
      </div>
    </div>
  );
}

/** The learner ticks their own goals; see `startGoals`. */
function Goals({ goals, l1, onToggle }: { goals: GoalState[]; l1: L1; onToggle(index: number): void }) {
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="font-semibold">Your goals</legend>
      {goals.map(({ goal, done }, i) => (
        <label key={i} lang={l1} className="flex gap-2">
          <input type="checkbox" checked={done} onChange={() => onToggle(i)} />
          {goal[l1]}
        </label>
      ))}
    </fieldset>
  );
}

type PracticeProps = { services: Services; sublevel: Sublevel; l1: L1 } & Pick<
  Parameters<typeof Conversation>[0],
  "paused" | "inSession" | "onSpoke" | "onTurn"
>;

/** Choose a situation, then play it. The Talk screen and the speaking block both show this. */
export function TalkPractice({ services, sublevel, l1, ...conversation }: PracticeProps) {
  const [chosen, setChosen] = useState<{ scenario: TalkScenario; goals: GoalState[]; started: boolean }>();

  if (!chosen) {
    return (
      <>
        <p lang={l1}>{TEXT.pick[l1]}</p>
        <ul className="flex flex-col items-start gap-2">
          {sublevel.talkScenarios.map((scenario) => (
            <li key={scenario.id}>
              <Button
                variant="outline"
                lang={l1}
                className="h-auto py-2 text-left whitespace-normal focus-visible:ring-ring"
                onClick={() => setChosen({ scenario, goals: startGoals(scenario), started: false })}
              >
                {scenario.title[l1]}
              </Button>
            </li>
          ))}
        </ul>
      </>
    );
  }

  return (
    <>
      <h2 lang={l1} className="text-2xl font-semibold">
        {chosen.scenario.title[l1]}
      </h2>
      {!chosen.started && (
        <Card
          scenario={chosen.scenario}
          l1={l1}
          onStart={() => setChosen({ ...chosen, started: true })}
          onBack={() => setChosen(undefined)}
        />
      )}
      <Goals goals={chosen.goals} l1={l1} onToggle={(i) => setChosen({ ...chosen, goals: toggleGoal(chosen.goals, i) })} />
      {chosen.started && (
        <Conversation
          key={chosen.scenario.id}
          scenario={chosen.scenario}
          sublevel={sublevel}
          l1={l1}
          services={services}
          onLeave={() => setChosen(undefined)}
          {...conversation}
        />
      )}
    </>
  );
}

export function Talk({ services }: { services?: Services }) {
  const [loaded, setLoaded] = useState<Loaded>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!services) return;
    load(services).then(setLoaded, () => setFailed(true));
  }, [services]);

  const l1 = loaded?.l1 ?? "en";
  return (
    <main className="mx-auto flex w-full max-w-xl flex-col items-start gap-6 p-8">
      <h1 className="text-3xl font-semibold tracking-tight">Talk</h1>
      {!services && <p className="text-muted-foreground">Talk works in the Weg app.</p>}
      {failed && <p role="alert">{TEXT.loadFailed[l1]}</p>}
      {loaded?.offline && <p role="alert">{TEXT.offline[l1]}</p>}
      {services && loaded && !loaded.offline && (
        <TalkPractice services={services} sublevel={loaded.sublevel} l1={l1} />
      )}
    </main>
  );
}
