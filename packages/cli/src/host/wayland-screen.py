"""Read one portal-authorized PipeWire monitor and pass its video to FFmpeg."""

import os
import subprocess
import sys
import uuid

import gi

gi.require_version("Gst", "1.0")
from gi.repository import Gio, GLib, Gst

PORTAL = "org.freedesktop.portal.Desktop"
DESKTOP = "/org/freedesktop/portal/desktop"
SCREENCAST = "org.freedesktop.portal.ScreenCast"
REQUEST = "org.freedesktop.portal.Request"
SESSION = "org.freedesktop.portal.Session"


def token():
    return "clayton_" + uuid.uuid4().hex


def portal_request(bus, method, signature, args, options, seconds=5):
    loop = GLib.MainLoop()
    result = []
    path = None

    def response(_connection, _sender, object_path, _interface, _signal, values):
        if object_path == path:
            result.extend(values.unpack())
            loop.quit()

    def timeout():
        loop.quit()
        return GLib.SOURCE_REMOVE

    subscription = bus.signal_subscribe(
        PORTAL, REQUEST, "Response", None, None, Gio.DBusSignalFlags.NONE, response
    )
    timer = GLib.timeout_source_new_seconds(seconds)
    timer.set_callback(timeout)
    timer.attach(None)
    try:
        options["handle_token"] = GLib.Variant("s", token())
        reply = bus.call_sync(
            PORTAL, DESKTOP, SCREENCAST, method,
            GLib.Variant(signature, (*args, options)), GLib.VariantType.new("(o)"),
            Gio.DBusCallFlags.NONE, 5_000, None,
        )
        path = reply.unpack()[0]
        loop.run()
        if not result or result[0] != 0:
            raise RuntimeError("Screen selection was cancelled or unavailable")
        return result[1]
    finally:
        timer.destroy()
        bus.signal_unsubscribe(subscription)


def close_portal_session(bus, session):
    try:
        bus.call_sync(PORTAL, session, SESSION, "Close", None, None,
                      Gio.DBusCallFlags.NONE, 500, None)
    except GLib.Error:
        pass


def cast(bus, ffmpeg):
    session = portal_request(bus, "CreateSession", "(a{sv})", (), {
        "session_handle_token": GLib.Variant("s", token()),
    })["session_handle"]
    try:
        portal_request(bus, "SelectSources", "(oa{sv})", (session,), {
            "types": GLib.Variant("u", 1),
            "multiple": GLib.Variant("b", False),
        })
        streams = portal_request(bus, "Start", "(osa{sv})", (session, ""), {}, 45).get("streams", [])
        if len(streams) != 1:
            raise RuntimeError("The portal did not return one monitor")
        node, _properties = streams[0]
        reply, descriptors = bus.call_with_unix_fd_list_sync(
            PORTAL, DESKTOP, SCREENCAST, "OpenPipeWireRemote",
            GLib.Variant("(oa{sv})", (session, {})), GLib.VariantType.new("(h)"),
            Gio.DBusCallFlags.NONE, 5_000, None, None,
        )
        fd = descriptors.get(reply.unpack()[0])
        try:
            run_pipeline(fd, node, ffmpeg)
        finally:
            os.close(fd)
    finally:
        close_portal_session(bus, session)


def run_pipeline(fd, node, ffmpeg):
    pipeline = Gst.parse_launch(
        "pipewiresrc name=screen ! queue max-size-buffers=2 leaky=downstream ! "
        "videoconvert ! videorate drop-only=true ! "
        "video/x-raw,format=I420,framerate=1/1 ! y4menc ! fdsink name=encoder sync=false"
    )
    screen = pipeline.get_by_name("screen")
    screen.set_property("fd", fd)
    screen.set_property("path", str(node))
    if screen.find_property("keepalive-time") is not None:
        screen.set_property("keepalive-time", 1_000)
    encoder = subprocess.Popen(ffmpeg, stdin=subprocess.PIPE)
    loop = GLib.MainLoop()
    gst_bus = pipeline.get_bus()
    gst_bus.add_signal_watch()

    def on_message(_bus, message):
        if message.type in (Gst.MessageType.ERROR, Gst.MessageType.EOS):
            loop.quit()

    def check_encoder():
        if encoder.poll() is not None:
            loop.quit()
            return GLib.SOURCE_REMOVE
        return GLib.SOURCE_CONTINUE

    timer = GLib.timeout_source_new(250)
    timer.set_callback(check_encoder)
    timer.attach(None)
    gst_bus.connect("message", on_message)
    try:
        pipeline.get_by_name("encoder").set_property("fd", encoder.stdin.fileno())
        if pipeline.set_state(Gst.State.PLAYING) == Gst.StateChangeReturn.FAILURE:
            raise RuntimeError("Could not start the PipeWire capture")
        loop.run()
    finally:
        timer.destroy()
        encoder.terminate()
        pipeline.set_state(Gst.State.NULL)
        gst_bus.remove_signal_watch()
        encoder.stdin.close()
        try:
            encoder.wait(timeout=2)
        except subprocess.TimeoutExpired:
            encoder.kill()
            encoder.wait()


def main():
    Gst.init(None)
    bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
    if sys.argv[1:] == ["--check"]:
        for element in ("pipewiresrc", "queue", "videoconvert", "videorate", "y4menc", "fdsink"):
            if Gst.ElementFactory.find(element) is None:
                return 1
        result = bus.call_sync(
            PORTAL, DESKTOP, "org.freedesktop.DBus.Properties", "Get",
            GLib.Variant("(ss)", (SCREENCAST, "AvailableSourceTypes")), GLib.VariantType.new("(v)"),
            Gio.DBusCallFlags.NONE, 2_000, None,
        )
        return 0 if result.unpack()[0] & 1 else 1
    cast(bus, sys.argv[1:])
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (GLib.Error, RuntimeError, KeyError, OSError):
        sys.exit(1)
