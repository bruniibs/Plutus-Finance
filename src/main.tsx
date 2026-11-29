import React from "react";
import { createRoot } from "react-dom/client";
import { StoreProvider } from "./store/store";
import { UIProvider } from "./ui/ui";
import { App } from "./ui/App";
import "./styles.css";
import "./skins/toasts.css";
import { setupPWA } from "./ui/pwa";

setupPWA();

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <StoreProvider>
      <UIProvider>
        <App />
      </UIProvider>
    </StoreProvider>
  </React.StrictMode>,
);
