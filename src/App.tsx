import { useState, type ComponentType } from "react";
import { Button } from "@/components/ui/button";
import { Gate } from "@/screens/Gate";
import { Path } from "@/screens/Path";
import { Placement } from "@/screens/Placement";
import { Progress } from "@/screens/Progress";
import { Session } from "@/screens/Session";
import type { Services } from "@/screens/session/types";
import { Settings } from "@/screens/Settings";
import { Talk } from "@/screens/Talk";
import { Today } from "@/screens/Today";
import { Write } from "@/screens/Write";

/** What the shell offers a screen; each takes only what it needs. */
interface ScreenProps {
  services?: Services;
  onStart(): void;
}

// Session is in the menu until Today's Start button opens it.
const NAV = ["Today", "Session", "Path", "Talk", "Write", "Progress", "Gate", "Placement", "Settings"] as const;
type ScreenName = (typeof NAV)[number];

const SCREENS: Record<Exclude<ScreenName, "Session">, ComponentType<ScreenProps>> = {
  Today,
  Path,
  Talk,
  Write,
  Progress,
  Gate,
  Placement,
  Settings,
};

/** `services` is filled in by the composition root; without it screens say what is missing. */
export default function App({ services }: { services?: Services }) {
  const [screen, setScreen] = useState<ScreenName>("Today");

  if (screen === "Session") return <Session services={services} onExit={() => setScreen("Today")} />;

  const Current = SCREENS[screen];
  return (
    <div className="flex min-h-screen flex-col">
      <nav aria-label="Screens" className="flex flex-wrap justify-center gap-1 border-b p-2">
        {NAV.map((name) => (
          <Button
            key={name}
            variant={name === screen ? "secondary" : "ghost"}
            className="focus-visible:ring-ring"
            aria-current={name === screen ? "page" : undefined}
            onClick={() => setScreen(name)}
          >
            {name}
          </Button>
        ))}
      </nav>
      {/* Today asks for a full window of height; here it gets what the menu leaves. */}
      <div className="grid flex-1 *:min-h-0">
        <Current services={services} onStart={() => setScreen("Session")} />
      </div>
    </div>
  );
}
