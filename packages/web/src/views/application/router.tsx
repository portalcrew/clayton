import { computerIdSchema } from "@clayton/client";
import { createRootRoute, createRoute, createRouter, Outlet, redirect } from "@tanstack/react-router";
import * as v from "valibot";
import type { ClaytonApplication } from "../../view-models/clayton-application.ts";
import { createHomeStore } from "../../view-models/home/home-store.ts";
import { createComputerNavigationStore } from "../../view-models/terminal/computer-navigation-store.ts";
import { createTerminalStore } from "../../view-models/terminal/terminal-store.ts";
import { HomePage } from "../home/home-page.tsx";
import { TerminalPage } from "../terminal/terminal-page.tsx";
import { NotFoundPage } from "./not-found-page.tsx";

export function createApplicationRouter(application: ClaytonApplication) {
    const root = createRootRoute({ component: Outlet, notFoundComponent: NotFoundPage });
    const home = createRoute({
        getParentRoute: () => root,
        path: "/",
        loader: () => {
            const computerId = application.deviceAccess.lastComputer(Date.now());
            if (computerId !== null) {
                throw redirect({ to: "/terminal/$computerId", params: { computerId }, replace: true });
            }
            return createHomeStore(application);
        },
        staleTime: 0,
        onLeave: ({ loaderData }) => loaderData?.getState().close(),
        component: function HomeRoute() {
            return <HomePage store={home.useLoaderData()} />;
        },
    });
    const setup = createRoute({
        getParentRoute: () => root,
        path: "/setup",
        loader: () => createHomeStore(application),
        staleTime: 0,
        onLeave: ({ loaderData }) => loaderData?.getState().close(),
        component: function SetupRoute() {
            return <HomePage store={setup.useLoaderData()} />;
        },
    });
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
            const navigation = createComputerNavigationStore(application, computerId.output);
            navigation.getState().refresh();
            store.getState().open();
            return { terminal: store, navigation };
        },
        staleTime: 0,
        onLeave: ({ loaderData }) => loaderData?.terminal.getState().close(),
        component: function TerminalRoute() {
            const store = terminal.useLoaderData();
            return store === null ? (
                <NotFoundPage />
            ) : (
                <TerminalPage store={store.terminal} navigation={store.navigation} />
            );
        },
    });
    return createRouter({ routeTree: root.addChildren([home, setup, terminal]) });
}
