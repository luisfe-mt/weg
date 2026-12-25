import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { createServices } from "./app/services";
import { ServicesContext } from "./app/ServicesContext";
import { startup } from "./app/startup";
import "./index.css";

// Made once, outside React: drafts, sounds and unsaved answers are kept against this object.
const services = createServices();
// Not waited for, and it does not fail: the window opens whatever happens to it.
void startup(services);

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <ServicesContext value={services}>
      <App />
    </ServicesContext>
  </StrictMode>,
);
