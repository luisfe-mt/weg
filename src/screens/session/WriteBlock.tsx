import { Button } from "@/components/ui/button";
import type { BlockProps } from "./types";
import { TEXT } from "./write/messages";
import { TaskForm } from "./write/TaskForm";

/**
 * North star §6, module 5: a short timed text, then hints, one resubmit and the fixes. Needs
 * `services` clock, settings, attempts, errors, ai and grammarCheck.
 */
export function WriteBlock(props: BlockProps) {
  const { plan, sublevel, l1, onDone } = props;
  const task = sublevel.writeTasks?.find((t) => t.id === plan.writeTaskId);
  if (task) return <TaskForm {...props} task={task} />;
  return (
    <div className="flex flex-col items-start gap-4">
      <p lang={l1} className="text-xl">
        {TEXT.noTask[l1]}
      </p>
      <Button size="lg" className="focus-visible:ring-ring" autoFocus onClick={() => onDone("No writing task today")}>
        Finish block
      </Button>
    </div>
  );
}
