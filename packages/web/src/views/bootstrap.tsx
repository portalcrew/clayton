import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { ClaytonApplication } from "../view-models/clayton-application.ts";
import { createApplicationRouter } from "./application/router.tsx";

/** Builds the whole application for an application root. Production and tests share this assembly. */
export function assembleClayton(application: ClaytonApplication) {
    const router = createApplicationRouter(application);
    return <RouterProvider router={router} />;
}

export function mountClayton(element: HTMLElement, application: ClaytonApplication): () => void {
    const root = createRoot(element);
    root.render(<StrictMode>{assembleClayton(application)}</StrictMode>);
    return () => root.unmount();
}
