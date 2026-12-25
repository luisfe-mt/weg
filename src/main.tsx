import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { createServices } from "./app/services";
import { ServicesContext } from "./app/ServicesContext";
import "./index.css";

// Made once, outside React: drafts, sounds and unsaved answers are kept against this object.
const services = createServices();

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <ServicesContext value={services}>
      <App />
    </ServicesContext>
  </StrictMode>,
);
