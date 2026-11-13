import type { CloudBindings } from "./contracts/bindings.ts";
import { createApplication } from "./worker/application.ts";

const application = createApplication();

export default {
    fetch: (request, env, ctx) => application.fetch(request, env, ctx),
} satisfies ExportedHandler<CloudBindings>;

export { TerminalRelay } from "./terminal-relay/terminal-relay.ts";
