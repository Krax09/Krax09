"""Background monitoring: polls every camera, keeps state, logs events to SQLite."""
from __future__ import annotations

import socket
import sqlite3
import threading
import time
from dataclasses import dataclass, field

import requests

from .onvif import DeviceInfo, OnvifCamera, OnvifError


@dataclass
class CameraConfig:
    id: str
    name: str
    host: str
    port: int = 80
    user: str = ""
    password: str = ""
    onvif: bool = True        # False: camera without ONVIF (e.g. O-KAM Pro) — ping + RTSP only
    rtsp_url: str = ""        # RTSP stream for cameras without ONVIF
    manufacturer: str = ""    # for cameras without ONVIF: shown as-is from the config
    model: str = ""
    firmware: str = ""


@dataclass
class CameraState:
    online: bool | None = None
    onvif_ok: bool = False
    last_check: float = 0.0
    last_seen: float = 0.0
    latency_ms: float | None = None
    error: str = ""
    info: DeviceInfo = field(default_factory=DeviceInfo)
    stream_uri: str = ""
    snapshot_uri: str = ""


class Store:
    def __init__(self, path: str):
        self.lock = threading.Lock()
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.execute("CREATE TABLE IF NOT EXISTS events (ts REAL, camera TEXT, kind TEXT, message TEXT)")
        self.db.commit()

    def add(self, camera: str, kind: str, message: str) -> None:
        with self.lock:
            self.db.execute("INSERT INTO events VALUES (?,?,?,?)", (time.time(), camera, kind, message))
            self.db.commit()

    def recent(self, camera: str | None = None, limit: int = 50) -> list[tuple]:
        with self.lock:
            if camera:
                cur = self.db.execute("SELECT ts, camera, kind, message FROM events WHERE camera=? "
                                      "ORDER BY ts DESC LIMIT ?", (camera, limit))
            else:
                cur = self.db.execute("SELECT ts, camera, kind, message FROM events ORDER BY ts DESC LIMIT ?",
                                      (limit,))
            return cur.fetchall()


class TelegramNotifier:
    def __init__(self, token: str = "", chat_id: str = ""):
        self.token, self.chat_id = token, chat_id

    def send(self, text: str) -> None:
        if not (self.token and self.chat_id):
            return
        try:
            requests.post(f"https://api.telegram.org/bot{self.token}/sendMessage",
                          data={"chat_id": self.chat_id, "text": text}, timeout=10)
        except requests.RequestException:
            pass


def tcp_ping(host: str, port: int, timeout: float = 3.0) -> float | None:
    start = time.monotonic()
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return (time.monotonic() - start) * 1000
    except OSError:
        return None


class Monitor:
    def __init__(self, cameras: list[CameraConfig], store: Store, interval: float = 30,
                 notifier: TelegramNotifier | None = None):
        self.cameras = {c.id: c for c in cameras}
        self.state = {c.id: CameraState() for c in cameras}
        self.store = store
        self.interval = interval
        self.notifier = notifier or TelegramNotifier()
        self._stop = threading.Event()

    def client(self, cam_id: str) -> OnvifCamera:
        c = self.cameras[cam_id]
        return OnvifCamera(c.host, c.port, c.user, c.password)

    def event(self, cam_id: str, kind: str, message: str, notify: bool = False) -> None:
        self.store.add(cam_id, kind, message)
        if notify:
            self.notifier.send(f"[{self.cameras[cam_id].name}] {message}")

    def check(self, cam_id: str) -> CameraState:
        cfg, st = self.cameras[cam_id], self.state[cam_id]
        was_online = st.online
        st.last_check = time.time()
        st.latency_ms = tcp_ping(cfg.host, cfg.port)
        online = st.latency_ms is not None

        if online and not cfg.onvif:
            st.last_seen = st.last_check
            st.stream_uri, st.error = cfg.rtsp_url, ""
            st.info = DeviceInfo(manufacturer=cfg.manufacturer, model=cfg.model, firmware=cfg.firmware)
        elif online:
            st.last_seen = st.last_check
            cam = self.client(cam_id)
            try:
                cam.sync_time()
                info = cam.get_device_info()
                if st.info.firmware and info.firmware != st.info.firmware:
                    self.event(cam_id, "firmware",
                               f"Версия прошивки изменилась: {st.info.firmware} → {info.firmware}", notify=True)
                st.info = info
                if not st.stream_uri:
                    token = cam.get_profile_token()
                    st.stream_uri = cam.get_stream_uri(token)
                    st.snapshot_uri = cam.get_snapshot_uri(token)
                st.onvif_ok, st.error = True, ""
            except OnvifError as e:
                st.onvif_ok, st.error = False, str(e)
        else:
            st.onvif_ok, st.error = False, "камера не отвечает"

        if was_online is None:
            self.event(cam_id, "start", "Мониторинг запущен: " + ("в сети" if online else "НЕ в сети"))
        elif was_online and not online:
            self.event(cam_id, "offline", "Камера пропала из сети", notify=True)
        elif not was_online and online:
            self.event(cam_id, "online", "Камера снова в сети", notify=True)
        st.online = online
        return st

    def check_all(self) -> None:
        for cam_id in self.cameras:
            try:
                self.check(cam_id)
            except Exception as e:  # never let one camera kill the loop
                self.state[cam_id].error = f"внутренняя ошибка: {e}"

    def run_forever(self) -> None:
        while not self._stop.is_set():
            self.check_all()
            self._stop.wait(self.interval)

    def start(self) -> threading.Thread:
        t = threading.Thread(target=self.run_forever, daemon=True)
        t.start()
        return t

    def stop(self) -> None:
        self._stop.set()
