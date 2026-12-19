"""A tiny fake ONVIF camera for demos and tests.

    python -m camwatch.fake_camera --port 8000

It checks the WS-Security digest, answers the calls CamWatch uses,
serves a JPEG snapshot and accepts a firmware upload (which bumps its
reported firmware version).
"""
from __future__ import annotations

import argparse
import base64
import threading
import xml.etree.ElementTree as ET
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from .onvif import find, find_text, password_digest

# 1x1 grey JPEG
JPEG = base64.b64decode(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5"
    "PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==")


def envelope(body: str) -> bytes:
    return ('<?xml version="1.0"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" '
            'xmlns:tds="http://www.onvif.org/ver10/device/wsdl" xmlns:trt="http://www.onvif.org/ver10/media/wsdl" '
            'xmlns:tt="http://www.onvif.org/ver10/schema">'
            f"<s:Body>{body}</s:Body></s:Envelope>").encode()


def fault(text: str) -> bytes:
    return envelope(f'<s:Fault><s:Code><s:Value>s:Sender</s:Value></s:Code>'
                    f'<s:Reason><s:Text xml:lang="en">{text}</s:Text></s:Reason></s:Fault>')


class FakeCamera:
    def __init__(self, user="admin", password="admin", host="127.0.0.1", port=0,
                 model="FakeCam-2000", firmware="V1.0.0", support_upgrade=True):
        self.user, self.password = user, password
        self.model, self.firmware = model, firmware
        self.support_upgrade = support_upgrade
        self.uploaded: bytes | None = None
        cam = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def _send(self, code, data, ctype="application/soap+xml"):
                self.send_response(code)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_GET(self):
                if self.path.startswith("/snapshot"):
                    self._send(200, JPEG, "image/jpeg")
                else:
                    self._send(404, b"")

            def do_POST(self):
                data = self.rfile.read(int(self.headers.get("Content-Length", 0)))
                if self.path == "/firmware_upload":
                    cam.uploaded = data
                    cam.firmware = "V2.0.0"
                    return self._send(200, b"OK", "text/plain")
                code, resp = cam.handle(data)
                self._send(code, resp)

        self.server = ThreadingHTTPServer((host, port), Handler)
        self.host, self.port = self.server.server_address[:2]
        self.url = f"http://{self.host}:{self.port}"

    def authorized(self, root) -> bool:
        token = find(root, "UsernameToken")
        if token is None:
            return False
        nonce = base64.b64decode(find_text(token, "Nonce"))
        expected = password_digest(nonce, find_text(token, "Created"), self.password)
        return find_text(token, "Username") == self.user and find_text(token, "Password") == expected

    def handle(self, data: bytes) -> tuple[int, bytes]:
        root = ET.fromstring(data)
        body = find(root, "Body")
        action = body[0].tag.rsplit("}", 1)[-1] if len(body) else ""
        if action == "GetSystemDateAndTime":
            import datetime as dt
            n = dt.datetime.now(dt.timezone.utc)
            return 200, envelope(
                "<tds:GetSystemDateAndTimeResponse><tds:SystemDateAndTime><tt:UTCDateTime>"
                f"<tt:Time><tt:Hour>{n.hour}</tt:Hour><tt:Minute>{n.minute}</tt:Minute><tt:Second>{n.second}</tt:Second></tt:Time>"
                f"<tt:Date><tt:Year>{n.year}</tt:Year><tt:Month>{n.month}</tt:Month><tt:Day>{n.day}</tt:Day></tt:Date>"
                "</tt:UTCDateTime></tds:SystemDateAndTime></tds:GetSystemDateAndTimeResponse>")
        if not self.authorized(root):
            return 400, fault("Sender not Authorized")
        if action == "GetDeviceInformation":
            return 200, envelope(
                f"<tds:GetDeviceInformationResponse><tds:Manufacturer>FakeVendor</tds:Manufacturer>"
                f"<tds:Model>{self.model}</tds:Model><tds:FirmwareVersion>{self.firmware}</tds:FirmwareVersion>"
                "<tds:SerialNumber>SN123456</tds:SerialNumber><tds:HardwareId>HW-A</tds:HardwareId>"
                "</tds:GetDeviceInformationResponse>")
        if action == "GetCapabilities":
            return 200, envelope(
                "<tds:GetCapabilitiesResponse><tds:Capabilities>"
                f"<tt:Media><tt:XAddr>{self.url}/onvif/media_service</tt:XAddr></tt:Media>"
                "</tds:Capabilities></tds:GetCapabilitiesResponse>")
        if action == "GetProfiles":
            return 200, envelope('<trt:GetProfilesResponse><trt:Profiles token="main"><tt:Name>main</tt:Name>'
                                 "</trt:Profiles></trt:GetProfilesResponse>")
        if action == "GetStreamUri":
            return 200, envelope("<trt:GetStreamUriResponse><trt:MediaUri>"
                                 f"<tt:Uri>rtsp://{self.host}:554/main</tt:Uri></trt:MediaUri></trt:GetStreamUriResponse>")
        if action == "GetSnapshotUri":
            return 200, envelope("<trt:GetSnapshotUriResponse><trt:MediaUri>"
                                 f"<tt:Uri>{self.url}/snapshot.jpg</tt:Uri></trt:MediaUri></trt:GetSnapshotUriResponse>")
        if action == "SystemReboot":
            return 200, envelope("<tds:SystemRebootResponse><tds:Message>Rebooting</tds:Message></tds:SystemRebootResponse>")
        if action == "StartFirmwareUpgrade":
            if not self.support_upgrade:
                return 400, fault("Optional Action Not Implemented")
            return 200, envelope(
                f"<tds:StartFirmwareUpgradeResponse><tds:UploadUri>{self.url}/firmware_upload</tds:UploadUri>"
                "<tds:UploadDelay>PT0S</tds:UploadDelay><tds:ExpectedDownTime>PT1M30S</tds:ExpectedDownTime>"
                "</tds:StartFirmwareUpgradeResponse>")
        return 400, fault(f"Action {action} not supported")

    def start(self):
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        return self

    def stop(self):
        self.server.shutdown()
        self.server.server_close()


def main():
    p = argparse.ArgumentParser(description="Эмулятор ONVIF-камеры для проверки CamWatch")
    p.add_argument("--port", type=int, default=8000)
    p.add_argument("--user", default="admin")
    p.add_argument("--password", default="admin")
    a = p.parse_args()
    cam = FakeCamera(a.user, a.password, port=a.port)
    print(f"Фейковая камера: {cam.url} (логин {a.user} / {a.password})")
    cam.server.serve_forever()


if __name__ == "__main__":
    main()
