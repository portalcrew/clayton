import { computerIdSchema } from "@clayton/client";
import { createRootRoute, createRoute, createRouter, Outlet } from "@tanstack/react-router";
import * as v from "valibot";
import type { ClaytonApplication } from "../../view-models/clayton-application.ts";
import { createTerminalStore } from "../../view-models/terminal/terminal-store.ts";
import { HomePage } from "../home/home-page.tsx";
import { TerminalPage } from "../terminal/terminal-page.tsx";
import { NotFoundPage } from "./not-found-page.tsx";

export function createApplicationRouter(application: ClaytonApplication) {
    const root = createRootRoute({ component: Outlet, notFoundComponent: NotFoundPage });
    const home = createRoute({ getParentRoute: () => root, path: "/", component: HomePage });
    const terminal = createRoute({
        getParentRoute: () => root,
        path: "/terminal/$computerId",
        // The page's connection lives exactly as long as the route: started on load, closed on leave.
        loader: ({ params }) => {
            const computerId = v.safeParse(computerIdSchema, params.computerId);
            if (!computerId.success) {
                return null;
            }
            const store = createTerminalStore(application, computerId.output);
            store.getState().open();
            return store;
        },
        staleTime: Number.POSITIVE_INFINITY,
        onLeave: ({ loaderData }) => loaderData?.getState().close(),
        component: function TerminalRoute() {
            const store = terminal.useLoaderData();
            return store === null ? <NotFoundPage /> : <TerminalPage store={store} />;
        },
    });
    return createRouter({ routeTree: root.addChildren([home, terminal]) });
}
