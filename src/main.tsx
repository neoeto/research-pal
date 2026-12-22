import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import QuickDropApp from "./components/QuickDropApp";
import "./index.css";

const params = new URLSearchParams(window.location.search);
const isQuickDrop = params.get("window") === "quick-drop";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {isQuickDrop ? <QuickDropApp /> : <App />}
  </React.StrictMode>
);
