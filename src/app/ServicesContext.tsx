import { createContext } from "react";
import type { Services } from "@/screens/session/types";

/** Undefined outside the app window, and screens then say what is missing. */
export const ServicesContext = createContext<Services | undefined>(undefined);
