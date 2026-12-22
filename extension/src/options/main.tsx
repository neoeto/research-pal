import React from "react";
import { createRoot } from "react-dom/client";
import "../shared/theme.css";
import OptionsApp from "./OptionsApp";

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <OptionsApp />
  </React.StrictMode>
);
