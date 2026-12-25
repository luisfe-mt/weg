import type { Sublevel, WriteTask } from "@/content/types";
import type { L1 } from "@/ports/ai-gateway";
import { TaskForm } from "../session/write/TaskForm";
import type { Services } from "../session/types";
import { TEXT } from "./messages";
import { useWritingVisit } from "./useWritingVisit";

interface PracticeProps {
  services: Services;
  sublevel: Sublevel;
  task: WriteTask;
  l1: L1;
  onDone(line: string): void;
}

/** One practice task, in the form the session's write block uses. */
export function Practice({ services, sublevel, task, l1, onDone }: PracticeProps) {
  const timeNotSaved = useWritingVisit(services, sublevel.id, task.minutes);
  // The day the task was picked, for as long as it is on screen.
  const day = services.clock.localDay().key;
  return (
    <>
      {timeNotSaved && (
        <p role="alert" lang={l1}>
          {TEXT.timeNotSaved[l1]}
        </p>
      )}
      <TaskForm
        task={task}
        block={{ kind: "write", minutes: task.minutes, done: false }}
        plan={{ day, sublevelId: sublevel.id, lessonIndex: 0, themeId: task.theme, writeTaskId: task.id, blocks: [] }}
        sublevel={sublevel}
        l1={l1}
        services={services}
        paused={false}
        secondsDone={0}
        onDone={onDone}
      />
    </>
  );
}
