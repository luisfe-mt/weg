import { useContext, useEffect, useState, type ComponentType } from "react";
import { ServicesContext } from "@/app/ServicesContext";
import { Button } from "@/components/ui/button";
import { Gate } from "@/screens/Gate";
import { KeyNotSaved } from "@/screens/KeyNotSaved";
import { Path } from "@/screens/Path";
import { Placement } from "@/screens/Placement";
import { Progress } from "@/screens/Progress";
import { Session } from "@/screens/Session";
import { loadLesson } from "@/screens/session/loadLesson";
import type { Lesson, Services } from "@/screens/session/types";
import { Settings } from "@/screens/Settings";
import { Talk } from "@/screens/Talk";
import { Today } from "@/screens/Today";
import { Write } from "@/screens/Write";

/** How often Today looks whether the day has changed. */
const DAY_CHECK_MS = 30_000;

/** What the shell offers a screen; each takes only what it needs. */
interface ScreenProps {
  services?: Services;
}

const NAV = ["Today", "Path", "Talk", "Write", "Progress", "Gate", "Placement", "Settings"] as const;
type ScreenName = (typeof NAV)[number] | "Session";

const SCREENS: Record<Exclude<ScreenName, "Session" | "Today">, ComponentType<ScreenProps>> = {
  Path,
  Talk,
  Write,
  Progress,
  Gate,
  Placement,
  Settings,
};

/**
 * Today's lesson, built anew each time `key` changes. Until it is there, and until the one for the
 * new key is there, there is none.
 */
function useLesson(services: Services | undefined, key: string | undefined) {
  const [built, setBuilt] = useState<{ key: string; lesson?: Lesson; error?: string }>();
  useEffect(() => {
    if (!services || key === undefined) return;
    let gone = false;
    loadLesson(services).then(
      (lesson) => !gone && setBuilt({ key, lesson }),
      (e: unknown) => !gone && setBuilt({ key, error: String(e) }),
    );
    return () => {
      gone = true;
    };
  }, [services, key]);
  return built && built.key === key ? built : undefined;
}

/** The local day, kept current while `watching`, so that an app left open moves on at midnight. */
function useDay(services: Services | undefined, watching: boolean) {
  const [day, setDay] = useState(() => services?.clock.localDay().key);
  useEffect(() => {
    if (!services || !watching) return;
    const look = () => setDay(services.clock.localDay().key);
    look();
    const timer = setInterval(look, DAY_CHECK_MS);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [services, watching]);
  return day;
}

/** Outside the app window there are no services, and screens say what is missing. */
export default function App() {
  const services = useContext(ServicesContext);
  // `visit` counts the changes of screen, so that each one builds the lesson from what is stored now.
  const [{ screen, visit }, setShown] = useState<{ screen: ScreenName; visit: number }>({ screen: "Today", visit: 0 });
  const go = (next: ScreenName) => setShown((shown) => ({ screen: next, visit: shown.visit + 1 }));

  const day = useDay(services, screen === "Today");
  // A running session keeps its lesson over midnight, so only Today's key has the day in it.
  const key = screen === "Today" ? `${visit} ${day}` : screen === "Session" ? `${visit}` : undefined;
  const built = useLesson(services, key);

  if (screen === "Session") {
    return <Session services={services} lesson={built?.lesson} error={built?.error} onExit={() => go("Today")} />;
  }

  const Current = screen === "Today" ? undefined : SCREENS[screen];
  return (
    <div className="flex min-h-screen flex-col">
      <nav aria-label="Screens" className="flex flex-wrap justify-center gap-1 border-b p-2">
        {NAV.map((name) => (
          <Button
            key={name}
            variant={name === screen ? "secondary" : "ghost"}
            className="focus-visible:ring-ring"
            aria-current={name === screen ? "page" : undefined}
            onClick={() => go(name)}
          >
            {name}
          </Button>
        ))}
      </nav>
      {screen !== "Settings" && <KeyNotSaved services={services} />}
      {/* Today asks for a full window of height; here it gets what the menu leaves. */}
      <div className="grid flex-1 *:min-h-0">
        {Current ? (
          <Current services={services} />
        ) : (
          <Today
            services={services}
            plan={built?.lesson?.plan}
            sublevel={built?.lesson?.sublevel}
            error={built?.error}
            onStart={() => go("Session")}
            onRetry={() => go("Today")}
          />
        )}
      </div>
    </div>
  );
}
