import { computerIdSchema } from "@clayton/client";
import { createRootRoute, createRoute, createRouter, Outlet, redirect } from "@tanstack/react-router";
import * as v from "valibot";
import type { ClaytonApplication } from "../../view-models/clayton-application.ts";
import { createTerminalManagementStore } from "../../view-models/computer/terminal-management-store.ts";
import { createHomeStore } from "../../view-models/home/home-store.ts";
import { createComputerNavigationStore } from "../../view-models/terminal/computer-navigation-store.ts";
import { createTerminalStore } from "../../view-models/terminal/terminal-store.ts";
import { ComputerPage } from "../computer/computer-page.tsx";
import { HomePage } from "../home/home-page.tsx";
import { TerminalPage } from "../terminal/terminal-page.tsx";
import { NotFoundPage } from "./not-found-page.tsx";

export function createApplicationRouter(application: ClaytonApplication) {
    const root = createRootRoute({ component: Outlet, notFoundComponent: NotFoundPage });
    const home = createRoute({
        getParentRoute: () => root,
        path: "/",
        loader: () => {
            const now = Date.now();
            const managementId = application.deviceAccess.lastManagement(now);
            if (managementId !== null) {
                throw redirect({ to: "/computer/$computerId", params: { computerId: managementId }, replace: true });
            }
            const computerId = application.deviceAccess.lastComputer(now);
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
    // Keep just the teardown for the page's current connection.
    let closeActive: (() => void) | null = null;
    const connect = (session: { readonly open: () => void; readonly close: () => void }) => {
        closeActive?.();
        closeActive = session.close;
        session.open();
    };
    const disconnect = (close: (() => void) | undefined) => {
        if (close !== undefined && close === closeActive) {
            closeActive = null;
            close();
        }
    };
    const terminal = createRoute({
        getParentRoute: () => root,
        path: "/terminal/$computerId",
        preload: false,
        loader: ({ params }) => {
            const computerId = v.safeParse(computerIdSchema, params.computerId);
            if (!computerId.success) {
                return null;
            }
            const store = createTerminalStore(application, computerId.output);
            const navigation = createComputerNavigationStore(application, computerId.output);
            navigation.getState().refresh();
            connect(store.getState());
            return { terminal: store, navigation, managementId: application.deviceAccess.lastManagement(Date.now()) };
        },
        staleTime: 0,
        onLeave: ({ loaderData }) => disconnect(loaderData?.terminal.getState().close),
        component: function TerminalRoute() {
            const store = terminal.useLoaderData();
            return store === null ? (
                <NotFoundPage />
            ) : (
                <TerminalPage
                    store={store.terminal}
                    presentation={{
                        kind: "standalone",
                        navigation: store.navigation,
                        managementId: store.managementId,
                    }}
                />
            );
        },
    });
    const computer = createRoute({
        getParentRoute: () => root,
        path: "/computer/$computerId",
        preload: false,
        loader: ({ params }) => {
            const parsed = v.safeParse(computerIdSchema, params.computerId);
            if (!parsed.success) {
                return null;
            }
            const store = createTerminalManagementStore(application, parsed.output);
            connect(store.getState());
            return store;
        },
        staleTime: 0,
        onLeave: ({ loaderData }) => disconnect(loaderData?.getState().close),
        component: function ComputerRoute() {
            const store = computer.useLoaderData();
            return store === null ? <NotFoundPage /> : <ComputerPage store={store} />;
        },
    });
    return createRouter({ routeTree: root.addChildren([home, setup, terminal, computer]) });
}
