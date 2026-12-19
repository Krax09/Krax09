"""Minimal ONVIF client (SOAP 1.2 + WS-Security UsernameToken digest).

Only what the app needs: device info, time, capabilities, stream and
snapshot URIs, and firmware upgrade. No zeep/WSDL dependency.
"""
from __future__ import annotations

import base64
import datetime as dt
import hashlib
import os
import time
import xml.etree.ElementTree as ET
from dataclasses import dataclass

import requests

NS_DEVICE = "http://www.onvif.org/ver10/device/wsdl"
NS_MEDIA = "http://www.onvif.org/ver10/media/wsdl"
NS_SCHEMA = "http://www.onvif.org/ver10/schema"


class OnvifError(Exception):
    pass


@dataclass
class DeviceInfo:
    manufacturer: str = ""
    model: str = ""
    firmware: str = ""
    serial: str = ""
    hardware: str = ""


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def find(root: ET.Element, name: str) -> ET.Element | None:
    """Find the first descendant whose local name is `name`, namespace ignored."""
    for el in root.iter():
        if _local(el.tag) == name:
            return el
    return None


def find_text(root: ET.Element, name: str) -> str:
    el = find(root, name)
    return (el.text or "").strip() if el is not None else ""


def password_digest(nonce: bytes, created: str, password: str) -> str:
    raw = nonce + created.encode() + password.encode()
    return base64.b64encode(hashlib.sha1(raw).digest()).decode()


class OnvifCamera:
    def __init__(self, host: str, port: int = 80, user: str = "", password: str = "",
                 timeout: float = 5.0, scheme: str = "http"):
        self.host = host
        self.port = port
        self.user = user
        self.password = password
        self.timeout = timeout
        self.base = f"{scheme}://{host}:{port}"
        self.device_url = f"{self.base}/onvif/device_service"
        self.media_url: str | None = None
        self.time_offset = 0.0  # camera clock minus local clock, seconds

    # ---------- SOAP plumbing ----------
    def _security_header(self) -> str:
        if not self.user:
            return ""
        nonce = os.urandom(16)
        created = (dt.datetime.now(dt.timezone.utc)
                   + dt.timedelta(seconds=self.time_offset)).strftime("%Y-%m-%dT%H:%M:%S.000Z")
        digest = password_digest(nonce, created, self.password)
        return (
            '<s:Header><wsse:Security s:mustUnderstand="1" '
            'xmlns:wsse="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd" '
            'xmlns:wsu="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd">'
            "<wsse:UsernameToken>"
            f"<wsse:Username>{_xml_escape(self.user)}</wsse:Username>"
            '<wsse:Password Type="http://docs.oasis-open.org/wss/2004/01/'
            f'oasis-200401-wss-username-token-profile-1.0#PasswordDigest">{digest}</wsse:Password>'
            '<wsse:Nonce EncodingType="http://docs.oasis-open.org/wss/2004/01/'
            f'oasis-200401-wss-soap-message-security-1.0#Base64Binary">{base64.b64encode(nonce).decode()}</wsse:Nonce>'
            f"<wsu:Created>{created}</wsu:Created>"
            "</wsse:UsernameToken></wsse:Security></s:Header>"
        )

    def call(self, url: str, body: str, auth: bool = True) -> ET.Element:
        envelope = (
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" '
            f'xmlns:tds="{NS_DEVICE}" xmlns:trt="{NS_MEDIA}" xmlns:tt="{NS_SCHEMA}">'
            f"{self._security_header() if auth else ''}"
            f"<s:Body>{body}</s:Body></s:Envelope>"
        )
        try:
            r = requests.post(url, data=envelope.encode(), timeout=self.timeout,
                              headers={"Content-Type": "application/soap+xml; charset=utf-8"})
        except requests.RequestException as e:
            raise OnvifError(f"нет связи с камерой: {e}") from e
        try:
            root = ET.fromstring(r.content)
        except ET.ParseError as e:
            raise OnvifError(f"HTTP {r.status_code}: ответ не похож на ONVIF") from e
        fault = find(root, "Fault")
        if fault is not None:
            reason = find_text(fault, "Text") or find_text(fault, "faultstring") or "SOAP Fault"
            raise OnvifError(reason)
        if r.status_code >= 400:
            raise OnvifError(f"HTTP {r.status_code}")
        return root

    # ---------- Device service ----------
    def sync_time(self) -> None:
        """Read camera clock (no auth needed) so the digest timestamp is accepted."""
        root = self.call(self.device_url, "<tds:GetSystemDateAndTime/>", auth=False)
        utc = find(root, "UTCDateTime")
        if utc is None:
            return
        d, t = find(utc, "Date"), find(utc, "Time")
        if d is None or t is None:
            return
        cam = dt.datetime(int(find_text(d, "Year")), int(find_text(d, "Month")), int(find_text(d, "Day")),
                          int(find_text(t, "Hour")), int(find_text(t, "Minute")), int(find_text(t, "Second")),
                          tzinfo=dt.timezone.utc)
        self.time_offset = (cam - dt.datetime.now(dt.timezone.utc)).total_seconds()

    def get_device_info(self) -> DeviceInfo:
        root = self.call(self.device_url, "<tds:GetDeviceInformation/>")
        return DeviceInfo(
            manufacturer=find_text(root, "Manufacturer"),
            model=find_text(root, "Model"),
            firmware=find_text(root, "FirmwareVersion"),
            serial=find_text(root, "SerialNumber"),
            hardware=find_text(root, "HardwareId"),
        )

    def _media(self) -> str:
        if self.media_url is None:
            root = self.call(self.device_url,
                             "<tds:GetCapabilities><tds:Category>All</tds:Category></tds:GetCapabilities>")
            media = find(root, "Media")
            xaddr = find_text(media, "XAddr") if media is not None else ""
            self.media_url = xaddr or f"{self.base}/onvif/media_service"
        return self.media_url

    def get_profile_token(self) -> str:
        root = self.call(self._media(), "<trt:GetProfiles/>")
        for el in root.iter():
            if _local(el.tag) == "Profiles" and el.get("token"):
                return el.get("token")
        raise OnvifError("камера не вернула ни одного медиапрофиля")

    def get_stream_uri(self, token: str) -> str:
        body = (
            "<trt:GetStreamUri><trt:StreamSetup>"
            "<tt:Stream>RTP-Unicast</tt:Stream>"
            "<tt:Transport><tt:Protocol>RTSP</tt:Protocol></tt:Transport>"
            f"</trt:StreamSetup><trt:ProfileToken>{_xml_escape(token)}</trt:ProfileToken></trt:GetStreamUri>"
        )
        return find_text(self.call(self._media(), body), "Uri")

    def get_snapshot_uri(self, token: str) -> str:
        body = f"<trt:GetSnapshotUri><trt:ProfileToken>{_xml_escape(token)}</trt:ProfileToken></trt:GetSnapshotUri>"
        return find_text(self.call(self._media(), body), "Uri")

    def fetch_snapshot(self, uri: str) -> bytes:
        """Snapshot URIs usually want HTTP Digest; some cameras want Basic."""
        last = None
        for auth in (requests.auth.HTTPDigestAuth(self.user, self.password),
                     requests.auth.HTTPBasicAuth(self.user, self.password)):
            try:
                r = requests.get(uri, auth=auth, timeout=self.timeout)
            except requests.RequestException as e:
                raise OnvifError(f"снимок недоступен: {e}") from e
            if r.ok and r.content:
                return r.content
            last = r.status_code
        raise OnvifError(f"снимок недоступен: HTTP {last}")

    def reboot(self) -> str:
        return find_text(self.call(self.device_url, "<tds:SystemReboot/>"), "Message")

    # ---------- Firmware ----------
    def upgrade_firmware(self, firmware: bytes, progress=lambda msg: None) -> str:
        """ONVIF StartFirmwareUpgrade: ask for an upload URI, then POST the image.

        Uses only the standard ONVIF procedure. Cameras that don't implement
        it answer with a SOAP Fault, which is raised as OnvifError, and
        nothing is sent to the camera.
        """
        progress("Запрашиваю у камеры адрес для загрузки прошивки…")
        root = self.call(self.device_url, "<tds:StartFirmwareUpgrade/>")
        upload_uri = find_text(root, "UploadUri")
        if not upload_uri:
            raise OnvifError("камера не поддерживает обновление прошивки через ONVIF")
        delay = _parse_duration(find_text(root, "UploadDelay"))
        downtime = _parse_duration(find_text(root, "ExpectedDownTime"))
        if delay:
            progress(f"Камера просит подождать {delay:.0f} с перед загрузкой…")
            time.sleep(delay)
        progress(f"Загружаю {len(firmware)} байт…")
        try:
            r = requests.post(upload_uri, data=firmware, timeout=max(self.timeout, 300),
                              headers={"Content-Type": "application/octet-stream"},
                              auth=requests.auth.HTTPDigestAuth(self.user, self.password))
        except requests.RequestException as e:
            raise OnvifError(f"загрузка прервалась: {e}") from e
        if not r.ok:
            raise OnvifError(f"камера отклонила файл прошивки: HTTP {r.status_code}")
        msg = f"Прошивка загружена. Камера перезагрузится, ожидаемое время простоя ~{downtime:.0f} с."
        progress(msg)
        return msg


def _parse_duration(value: str) -> float:
    """Parse an xs:duration like PT30S or PT1M5S into seconds."""
    if not value or not value.startswith("P"):
        return 0.0
    total, num = 0.0, ""
    units = {"H": 3600, "M": 60, "S": 1}
    for ch in value.split("T", 1)[-1]:
        if ch.isdigit() or ch == ".":
            num += ch
        elif ch in units and num:
            total += float(num) * units[ch]
            num = ""
    return total


def _xml_escape(s: str) -> str:
    return (s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            .replace('"', "&quot;").replace("'", "&apos;"))
