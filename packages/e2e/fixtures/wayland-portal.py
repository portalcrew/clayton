"""Run a browser journey against a test portal and a real, synthetic PipeWire stream."""

import json
import os
import signal
import socket
import subprocess
import sys
import tempfile

import gi

from gi.repository import Gio, GLib

DESKTOP = "/org/freedesktop/portal/desktop"
PORTAL = "org.freedesktop.portal.Desktop"
REQUEST = "org.freedesktop.portal.Request"
SCREENCAST = """
<node><interface name="org.freedesktop.portal.ScreenCast">
  <property name="AvailableSourceTypes" type="u" access="read"/>
  <method name="CreateSession"><arg type="a{sv}" direction="in"/><arg type="o" direction="out"/></method>
  <method name="SelectSources"><arg type="o" direction="in"/><arg type="a{sv}" direction="in"/><arg type="o" direction="out"/></method>
  <method name="Start"><arg type="o" direction="in"/><arg type="s" direction="in"/><arg type="a{sv}" direction="in"/><arg type="o" direction="out"/></method>
  <method name="OpenPipeWireRemote"><arg type="o" direction="in"/><arg type="a{sv}" direction="in"/><arg type="h" direction="out"/></method>
</interface></node>
"""
SESSION = """
<node><interface name="org.freedesktop.portal.Session"><method name="Close"/></interface></node>
"""


def wait_for_socket(runtime):
    loop = GLib.MainLoop()
    monitor = Gio.File.new_for_path(runtime).monitor_directory(Gio.FileMonitorFlags.NONE, None)
    path = os.path.join(runtime, "pipewire-0")
    monitor.connect("changed", lambda *_: loop.quit() if os.path.exists(path) else None)
    timeout = GLib.timeout_add_seconds(5, loop.quit)
    try:
        if not os.path.exists(path):
            loop.run()
        if not os.path.exists(path):
            raise RuntimeError("PipeWire did not open its socket")
    finally:
        monitor.cancel()
        if GLib.MainContext.default().find_source_by_id(timeout) is not None:
            GLib.source_remove(timeout)
    return path


def find_fixture_node():
    watcher = subprocess.Popen(["pw-dump", "-m"], stdout=subprocess.PIPE, text=True)
    try:
        packet = []
        for line in watcher.stdout:
            if line.startswith("["):
                packet = []
            packet.append(line)
            if line.startswith("]"):
                for entry in json.loads("".join(packet)):
                    props = entry.get("info", {}).get("props", {})
                    if props.get("node.name") == "clayton-fixture":
                        return entry["id"]
        raise RuntimeError("The PipeWire fixture node never appeared")
    finally:
        watcher.terminate()
        watcher.wait()


def test_with_portal(pipewire_path, node, command):
    bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
    loop = GLib.MainLoop()
    sessions = {}
    session_interface = Gio.DBusNodeInfo.new_for_xml(SESSION).interfaces[0]
    process = None
    status = 1

    def close_session(_bus, sender, path, _iface, _method, _args, invocation):
        registration, owner, _stage = sessions[path]
        if sender != owner:
            invocation.return_dbus_error("org.freedesktop.DBus.Error.AccessDenied", "Wrong session owner")
            return
        invocation.return_value(GLib.Variant("()", ()))
        bus.unregister_object(registration)
        del sessions[path]

    def method_call(_bus, sender, _path, _iface, method, params, invocation):
        args = params.unpack()
        if method == "OpenPipeWireRemote":
            if args[0] not in sessions or sessions[args[0]][1:] != (sender, "started"):
                invocation.return_dbus_error("org.freedesktop.DBus.Error.AccessDenied", "Screen was not selected")
                return
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as connection:
                connection.connect(pipewire_path)
                descriptors = Gio.UnixFDList.new()
                handle = descriptors.append(connection.fileno())
                invocation.return_value_with_unix_fd_list(GLib.Variant("(h)", (handle,)), descriptors)
            return

        options = args[-1]
        client = sender[1:].replace(".", "_")
        request_path = DESKTOP + "/request/" + client + "/" + options["handle_token"]
        reply = {}
        result = 0
        if method == "CreateSession":
            session = DESKTOP + "/session/" + client + "/" + options["session_handle_token"]
            registration = bus.register_object(session, session_interface, close_session, None, None)
            sessions[session] = registration, sender, "created"
            reply["session_handle"] = GLib.Variant("s", session)
        elif method == "SelectSources" and sessions.get(args[0], (None,))[1:] == (sender, "created"):
            if options.get("types") == 1 and options.get("multiple") is False:
                sessions[args[0]] = sessions[args[0]][0], sender, "selected"
            else:
                result = 2
        elif method == "Start" and sessions.get(args[0], (None,))[1:] == (sender, "selected"):
            sessions[args[0]] = sessions[args[0]][0], sender, "started"
            reply["streams"] = GLib.Variant("a(ua{sv})", [(node, {"source_type": GLib.Variant("u", 1)})])
        else:
            result = 2
        invocation.return_value(GLib.Variant("(o)", (request_path,)))
        GLib.idle_add(lambda: bus.emit_signal(
            sender, request_path, REQUEST, "Response", GLib.Variant("(ua{sv})", (result, reply))
        ) and GLib.SOURCE_REMOVE)

    def property_value(*_args):
        return GLib.Variant("u", 1)

    def exited(_pid, wait_status):
        nonlocal status
        status = os.waitstatus_to_exitcode(wait_status)
        process.returncode = status
        loop.quit()

    def acquired(_bus, _name):
        nonlocal process
        process = subprocess.Popen(command)
        GLib.child_watch_add(process.pid, exited)

    interface = Gio.DBusNodeInfo.new_for_xml(SCREENCAST).interfaces[0]
    bus.register_object(DESKTOP, interface, method_call, property_value, None)
    name = Gio.bus_own_name_on_connection(bus, PORTAL, Gio.BusNameOwnerFlags.NONE, acquired, lambda *_: loop.quit())
    try:
        loop.run()
        return status
    finally:
        Gio.bus_unown_name(name)
        if process is not None and process.poll() is None:
            process.terminate()
            process.wait()


def main():
    with tempfile.TemporaryDirectory(prefix="clayton-pipewire-") as runtime:
        os.environ.update(XDG_RUNTIME_DIR=runtime, XDG_SESSION_TYPE="wayland", WAYLAND_DISPLAY="wayland-fixture")
        pipewire = subprocess.Popen(["pipewire"])
        wireplumber = None
        producer = None
        try:
            path = wait_for_socket(runtime)
            wireplumber = subprocess.Popen(["wireplumber"])
            producer = subprocess.Popen([
                "gst-launch-1.0", "-q", "videotestsrc", "is-live=true", "pattern=ball", "!",
                "video/x-raw,format=I420,width=640,height=480,framerate=10/1", "!",
                "pipewiresink", "mode=provide", "stream-properties=props,media.class=Video/Source,node.name=clayton-fixture",
            ])
            return test_with_portal(path, find_fixture_node(), sys.argv[1:])
        finally:
            for process in (producer, wireplumber, pipewire):
                if process is not None:
                    process.terminate()
                    process.wait(timeout=5)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    sys.exit(main())
