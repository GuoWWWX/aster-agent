import { LazyMotion, MotionConfig, domAnimation } from "motion/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./app/app.js";
import { ApplicationErrorBoundary } from "./app/application-error-boundary.js";
import { TooltipProvider } from "@/shared/ui/tooltip.js";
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
            <LazyMotion features={domAnimation} strict>
              <App />
            </LazyMotion>
          </MotionConfig>
        </TooltipProvider>
      </NativeOverlayProvider>
    </ApplicationErrorBoundary>
  </StrictMode>,
);
