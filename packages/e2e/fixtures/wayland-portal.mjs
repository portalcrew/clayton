import Gio from "gi://Gio";
import GLib from "gi://GLib";
import System from "system";

const desktop = "/org/freedesktop/portal/desktop";
const portal = "org.freedesktop.portal.Desktop";
const request = "org.freedesktop.portal.Request";
const variant = (signature, value) => new GLib.Variant(signature, value);
const screencastXml = `
<node><interface name="org.freedesktop.portal.ScreenCast">
  <property name="AvailableSourceTypes" type="u" access="read"/>
  <method name="CreateSession"><arg type="a{sv}" direction="in"/><arg type="o" direction="out"/></method>
  <method name="SelectSources"><arg type="o" direction="in"/><arg type="a{sv}" direction="in"/><arg type="o" direction="out"/></method>
  <method name="Start"><arg type="o" direction="in"/><arg type="s" direction="in"/><arg type="a{sv}" direction="in"/><arg type="o" direction="out"/></method>
  <method name="OpenPipeWireRemote"><arg type="o" direction="in"/><arg type="a{sv}" direction="in"/><arg type="h" direction="out"/></method>
</interface></node>`;

function waitForSocket(runtime) {
    const path = `${runtime}/pipewire-0`;
    const loop = new GLib.MainLoop(null, false);
    const monitor = Gio.File.new_for_path(runtime).monitor_directory(Gio.FileMonitorFlags.NONE, null);
    const available = () => GLib.file_test(path, GLib.FileTest.EXISTS);
    monitor.connect("changed", () => {
        if (available()) {
            loop.quit();
        }
    });
    const deadline = GLib.timeout_source_new_seconds(5);
    deadline.set_callback(() => {
        loop.quit();
        return GLib.SOURCE_REMOVE;
    });
    deadline.attach(null);
    try {
        if (!available()) {
            loop.run();
        }
        if (!available()) {
            throw new Error("PipeWire did not open its socket");
        }
        return path;
    } finally {
        deadline.destroy();
        monitor.cancel();
    }
}

function findFixtureNode(name) {
    const watcher = Gio.Subprocess.new(["timeout", "10", "pw-dump", "-m"], Gio.SubprocessFlags.STDOUT_PIPE);
    const output = new Gio.DataInputStream({ base_stream: watcher.get_stdout_pipe() });
    try {
        let packet = [];
        while (true) {
            const [line] = output.read_line_utf8(null);
            if (line === null) {
                throw new Error("The PipeWire fixture node never appeared");
            }
            if (line.startsWith("[")) {
                packet = [];
            }
            packet.push(line);
            if (line.startsWith("]")) {
                const match = JSON.parse(packet.join("\n")).find((entry) => entry.info?.props?.["node.name"] === name);
                if (match !== undefined) {
                    return match.id;
                }
            }
        }
    } finally {
        watcher.force_exit();
        watcher.wait(null);
    }
}

function startSource(name) {
    return Gio.Subprocess.new(
        [
            "gst-launch-1.0",
            "-q",
            "videotestsrc",
            "is-live=true",
            "pattern=ball",
            "!",
            "video/x-raw,format=I420,width=640,height=480,framerate=10/1",
            "!",
            "pipewiresink",
            "mode=provide",
            `stream-properties=props,media.class=Video/Source,node.name=${name}`,
        ],
        Gio.SubprocessFlags.NONE,
    );
}

function stopSource(child) {
    child.force_exit();
    child.wait(null);
}

function testWithPortal(path, argv) {
    const bus = Gio.bus_get_sync(Gio.BusType.SESSION, null);
    const loop = new GLib.MainLoop(null, false);
    const sessions = new Map();
    let test = null;
    let status = 1;

    const ownerPath = (sender) => sender.slice(1).replaceAll(".", "_");
    const respond = (invocation, options, result, body = {}) => {
        const sender = invocation.get_sender();
        const objectPath = `${desktop}/request/${ownerPath(sender)}/${options.handle_token.deepUnpack()}`;
        invocation.return_value(variant("(o)", [objectPath]));
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            bus.emit_signal(sender, objectPath, request, "Response", variant("(ua{sv})", [result, body]));
            return GLib.SOURCE_REMOVE;
        });
    };
    const sessionMatches = (invocation, path, stage) => {
        const session = sessions.get(path);
        return session?.owner === invocation.get_sender() && session.stage === stage;
    };
    const exported = Gio.DBusExportedObject.wrapJSObject(screencastXml, {
        AvailableSourceTypes: 1,
        CreateSessionAsync([options], invocation) {
            const owner = invocation.get_sender();
            const path = `${desktop}/session/${ownerPath(owner)}/${options.session_handle_token.deepUnpack()}`;
            const session = Gio.DBusExportedObject.wrapJSObject(
                '<node><interface name="org.freedesktop.portal.Session"><method name="Close"/></interface></node>',
                {
                    Close() {
                        session.unexport();
                        const active = sessions.get(path);
                        sessions.delete(path);
                        if (active?.source) {
                            stopSource(active.source);
                        }
                    },
                },
            );
            session.export(bus, path);
            sessions.set(path, { owner, stage: "created" });
            respond(invocation, options, 0, { session_handle: variant("s", path) });
        },
        SelectSourcesAsync([path, options], invocation) {
            if (
                !sessionMatches(invocation, path, "created") ||
                options.types?.deepUnpack() !== 1 ||
                options.multiple?.deepUnpack() !== false
            ) {
                respond(invocation, options, 2);
                return;
            }
            sessions.get(path).stage = "selected";
            respond(invocation, options, 0);
        },
        StartAsync([path, _parent, options], invocation) {
            if (!sessionMatches(invocation, path, "selected")) {
                respond(invocation, options, 2);
                return;
            }
            // The test source belongs to the portal session, just like a compositor screen cast.
            const name = `clayton-fixture-${GLib.uuid_string_random()}`;
            const active = sessions.get(path);
            const source = startSource(name);
            active.source = source;
            let node;
            try {
                node = findFixtureNode(name);
            } catch (error) {
                printerr(error.message);
                stopSource(source);
                active.source = null;
                respond(invocation, options, 2);
                return;
            }
            active.stage = "started";
            respond(invocation, options, 0, {
                streams: variant("a(ua{sv})", [[node, { source_type: variant("u", 1) }]]),
            });
        },
        OpenPipeWireRemoteAsync([session], invocation) {
            if (!sessionMatches(invocation, session, "started")) {
                invocation.return_dbus_error("org.freedesktop.DBus.Error.AccessDenied", "Screen was not selected");
                return;
            }
            const connection = new Gio.SocketClient().connect(Gio.UnixSocketAddress.new(path), null);
            try {
                const descriptors = new Gio.UnixFDList();
                const handle = descriptors.append(connection.get_socket().get_fd());
                invocation.return_value_with_unix_fd_list(variant("(h)", [handle]), descriptors);
            } finally {
                connection.close(null);
            }
        },
    });
    exported.export(bus, desktop);
    const name = Gio.bus_own_name_on_connection(
        bus,
        portal,
        Gio.BusNameOwnerFlags.NONE,
        () => {
            test = Gio.Subprocess.new(argv, Gio.SubprocessFlags.NONE);
            test.wait_async(null, (child, result) => {
                child.wait_finish(result);
                status = child.get_if_exited() ? child.get_exit_status() : 1;
                loop.quit();
            });
        },
        () => loop.quit(),
    );
    try {
        loop.run();
        return status;
    } finally {
        Gio.bus_unown_name(name);
        exported.unexport();
        test?.force_exit();
        for (const active of sessions.values()) {
            if (active.source) {
                stopSource(active.source);
            }
        }
    }
}

function main() {
    const runtime = GLib.dir_make_tmp("clayton-pipewire-XXXXXX");
    GLib.setenv("XDG_RUNTIME_DIR", runtime, true);
    GLib.setenv("XDG_SESSION_TYPE", "wayland", true);
    GLib.setenv("WAYLAND_DISPLAY", "wayland-fixture", true);
    const processes = [];
    const start = (argv) => processes.push(Gio.Subprocess.new(argv, Gio.SubprocessFlags.NONE));
    try {
        start(["pipewire"]);
        const socket = waitForSocket(runtime);
        start(["wireplumber"]);
        return testWithPortal(socket, ARGV);
    } finally {
        for (const child of processes.reverse()) {
            child.force_exit();
            child.wait(null);
        }
    }
}

System.exit(main());
