import { TooltipProvider } from "@agent/ui";
import { LazyMotion, MotionConfig, domMax } from "motion/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./app/app.js";
import { ApplicationErrorBoundary } from "./app/application-error-boundary.js";
import { NativeOverlayProvider } from "@/shared/ui/native-overlay-provider.js";
import "./styles/index.css";

const rootElement = document.getElementById("root");

if (rootElement === null) {
  throw new Error("The application root element is missing.");
}

createRoot(rootElement).render(
  <StrictMode>
    <ApplicationErrorBoundary>
      <NativeOverlayProvider>
        <TooltipProvider>
          <MotionConfig reducedMotion="user">
            <LazyMotion features={domMax} strict>
              <App />
            </LazyMotion>
          </MotionConfig>
        </TooltipProvider>
      </NativeOverlayProvider>
    </ApplicationErrorBoundary>
  </StrictMode>,
);
