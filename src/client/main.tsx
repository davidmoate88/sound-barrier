import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import SoundBarrierApp from "./SoundBarrierApp";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SoundBarrierApp />
  </StrictMode>,
);
