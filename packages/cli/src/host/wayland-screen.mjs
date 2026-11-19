import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Gst from "gi://Gst?version=1.0";
import System from "system";

const portal = "org.freedesktop.portal.Desktop";
const desktop = "/org/freedesktop/portal/desktop";
const screencast = "org.freedesktop.portal.ScreenCast";
const variant = (signature, value) => new GLib.Variant(signature, value);
const token = () => `clayton_${GLib.uuid_string_random().replaceAll("-", "")}`;

let activeLoop = null;
let stopping = false;

function runLoop(loop) {
    if (!stopping) {
        activeLoop = loop;
        try {
            loop.run();
        } finally {
            activeLoop = null;
        }
    }
}

function portalRequest(bus, method, signature, args, options, seconds = 5) {
    const loop = new GLib.MainLoop(null, false);
    let result = null;
    let path = null;
    const subscription = bus.signal_subscribe(
        portal,
        "org.freedesktop.portal.Request",
        "Response",
        null,
        null,
        Gio.DBusSignalFlags.NONE,
        (_connection, _sender, objectPath, _interface, _signal, values) => {
            if (objectPath === path) {
                result = values.deepUnpack();
                loop.quit();
            }
        },
    );
    const timer = GLib.timeout_source_new_seconds(seconds);
    timer.set_callback(() => {
        loop.quit();
        return GLib.SOURCE_REMOVE;
    });
    timer.attach(null);
    try {
        const reply = bus.call_sync(
            portal,
            desktop,
            screencast,
            method,
            variant(signature, [...args, { ...options, handle_token: variant("s", token()) }]),
            new GLib.VariantType("(o)"),
            Gio.DBusCallFlags.NONE,
            5_000,
            null,
        );
        [path] = reply.deepUnpack();
        runLoop(loop);
        if (result === null || result[0] !== 0) {
            throw new Error("Screen selection was cancelled or unavailable");
        }
        return result[1];
    } finally {
        timer.destroy();
        bus.signal_unsubscribe(subscription);
    }
}

function runPipeline(fd, node, ffmpeg) {
    const pipeline = Gst.parse_launch(
        "pipewiresrc name=screen keepalive-time=1000 ! queue max-size-buffers=2 leaky=downstream ! " +
            "videoconvert ! videorate drop-only=true ! " +
            "video/x-raw,format=I420,framerate=1/1 ! y4menc ! fdsink name=encoder sync=false",
    );
    const screen = pipeline.get_by_name("screen");
    screen.set_property("fd", fd);
    screen.set_property("path", String(node));
    const encoder = Gio.Subprocess.new(ffmpeg, Gio.SubprocessFlags.STDIN_PIPE);
    const stdin = encoder.get_stdin_pipe();
    const loop = new GLib.MainLoop(null, false);
    const bus = pipeline.get_bus();
    const watch = new Gio.Cancellable();
    let failure = null;
    bus.add_signal_watch();
    bus.connect("message", (_bus, message) => {
        if (message.type === Gst.MessageType.ERROR) {
            [failure] = message.parse_error();
            loop.quit();
        } else if (message.type === Gst.MessageType.EOS) {
            loop.quit();
        }
    });
    encoder.wait_async(watch, (child, result) => {
        try {
            child.wait_finish(result);
            if (!child.get_successful()) {
                failure ??= new Error("FFmpeg could not encode the PipeWire stream");
            }
        } catch (_error) {
            // The pipeline owner cancels this watch during shutdown.
        }
        loop.quit();
    });
    try {
        pipeline.get_by_name("encoder").set_property("fd", stdin.get_fd());
        if (pipeline.set_state(Gst.State.PLAYING) === Gst.StateChangeReturn.FAILURE) {
            throw new Error("Could not start the PipeWire capture");
        }
        runLoop(loop);
        if (failure !== null) {
            throw failure;
        }
    } finally {
        watch.cancel();
        encoder.force_exit();
        pipeline.set_state(Gst.State.NULL);
        bus.remove_signal_watch();
        stdin.close(null);
        encoder.wait(null);
    }
}

function cast(bus, ffmpeg) {
    const created = portalRequest(bus, "CreateSession", "(a{sv})", [], {
        session_handle_token: variant("s", token()),
    });
    const session = created.session_handle?.deepUnpack();
    if (typeof session !== "string") {
        throw new Error("The portal did not create a screen sharing session");
    }
    try {
        portalRequest(bus, "SelectSources", "(oa{sv})", [session], {
            types: variant("u", 1),
            multiple: variant("b", false),
        });
        const selected = portalRequest(bus, "Start", "(osa{sv})", [session, ""], {}, 45);
        const streams = selected.streams?.deepUnpack();
        if (!Array.isArray(streams) || streams.length !== 1) {
            throw new Error("The portal did not return one monitor");
        }
        const [reply, descriptors] = bus.call_with_unix_fd_list_sync(
            portal,
            desktop,
            screencast,
            "OpenPipeWireRemote",
            variant("(oa{sv})", [session, {}]),
            new GLib.VariantType("(h)"),
            Gio.DBusCallFlags.NONE,
            5_000,
            null,
            null,
        );
        const fd = descriptors.get(reply.deepUnpack()[0]);
        try {
            runPipeline(fd, streams[0][0], ffmpeg);
        } finally {
            GLib.close(fd);
        }
    } finally {
        try {
            bus.call_sync(
                portal,
                session,
                "org.freedesktop.portal.Session",
                "Close",
                null,
                null,
                Gio.DBusCallFlags.NONE,
                500,
                null,
            );
        } catch (_error) {
            // A portal may end a session before the local process closes it.
        }
    }
}

function main() {
    Gst.init(null);
    const bus = Gio.bus_get_sync(Gio.BusType.SESSION, null);
    if (ARGV[0] === "--check") {
        for (const element of ["pipewiresrc", "queue", "videoconvert", "videorate", "y4menc", "fdsink"]) {
            if (Gst.ElementFactory.find(element) === null) {
                return 1;
            }
        }
        const reply = bus.call_sync(
            portal,
            desktop,
            "org.freedesktop.DBus.Properties",
            "Get",
            variant("(ss)", [screencast, "AvailableSourceTypes"]),
            new GLib.VariantType("(v)"),
            Gio.DBusCallFlags.NONE,
            2_000,
            null,
        );
        return reply.deepUnpack()[0].deepUnpack() & 1 ? 0 : 1;
    }
    const stop = GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, 15, () => {
        stopping = true;
        activeLoop?.quit();
        return GLib.SOURCE_CONTINUE;
    });
    try {
        cast(bus, ARGV);
        return 0;
    } finally {
        GLib.Source.remove(stop);
    }
}

try {
    System.exit(main());
} catch (error) {
    if (!stopping) {
        printerr(error.message);
    }
    System.exit(stopping ? 0 : 1);
}
