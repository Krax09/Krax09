"""Web UI for CamWatch."""
from __future__ import annotations

import argparse
import datetime as dt
import functools
import os
import re
import shutil
import subprocess
import threading
import time

import yaml
from flask import Flask, Response, abort, jsonify, redirect, render_template, request, url_for

from .monitor import CameraConfig, Monitor, Store, TelegramNotifier
from .onvif import OnvifError

MAX_FIRMWARE = 256 * 1024 * 1024


def load_config(path: str) -> dict:
    with open(path, encoding="utf-8") as f:
        cfg = yaml.safe_load(f) or {}
    for cam in cfg.get("cameras", []):
        # Allow keeping the password out of the file: password_env: CAM1_PASSWORD
        if "password_env" in cam:
            cam["password"] = os.environ.get(cam.pop("password_env"), "")
    return cfg


def create_app(cfg: dict, start_monitor: bool = True) -> Flask:
    app = Flask(__name__)
    app.config["MAX_CONTENT_LENGTH"] = MAX_FIRMWARE
    cameras = [CameraConfig(**c) for c in cfg.get("cameras", [])]
    tg = cfg.get("telegram") or {}
    monitor = Monitor(cameras, Store(cfg.get("database", "camwatch.db")),
                      interval=float(cfg.get("interval", 30)),
                      notifier=TelegramNotifier(tg.get("token", ""), str(tg.get("chat_id", ""))))
    app.monitor = monitor
    jobs: dict[str, dict] = {}  # firmware upgrade progress per camera
    ui_auth = cfg.get("web_auth") or {}

    if start_monitor:
        monitor.start()

    def protected(view):
        @functools.wraps(view)
        def wrapper(*a, **kw):
            if ui_auth:
                a_ = request.authorization
                if not a_ or a_.username != ui_auth.get("user") or a_.password != ui_auth.get("password"):
                    return Response("Нужен вход", 401, {"WWW-Authenticate": 'Basic realm="CamWatch"'})
            return view(*a, **kw)
        return wrapper

    def cam_or_404(cam_id):
        if cam_id not in monitor.cameras:
            abort(404)
        return monitor.cameras[cam_id]

    @app.template_filter("mask")
    def mask(url):
        return re.sub(r"(rtsp://[^:/@]+:)[^@]*@", r"\1***@", url or "")

    @app.template_filter("ts")
    def fmt_ts(ts):
        return dt.datetime.fromtimestamp(ts).strftime("%d.%m %H:%M:%S") if ts else "—"

    @app.route("/")
    @protected
    def index():
        return render_template("index.html", cams=monitor.cameras, state=monitor.state,
                               events=monitor.store.recent(limit=20))

    @app.route("/camera/<cam_id>")
    @protected
    def camera(cam_id):
        cfg_ = cam_or_404(cam_id)
        return render_template("camera.html", cam=cfg_, st=monitor.state[cam_id],
                               events=monitor.store.recent(cam_id), job=jobs.get(cam_id))

    @app.route("/camera/<cam_id>/check", methods=["POST"])
    @protected
    def check_now(cam_id):
        cam_or_404(cam_id)
        monitor.check(cam_id)
        return redirect(url_for("camera", cam_id=cam_id))

    @app.route("/camera/<cam_id>/snapshot.jpg")
    @protected
    def snapshot(cam_id):
        cam_or_404(cam_id)
        st = monitor.state[cam_id]
        uri = st.snapshot_uri
        if not uri and st.stream_uri:
            return rtsp_frame(st.stream_uri)
        if not uri:
            abort(404)
        try:
            data = monitor.client(cam_id).fetch_snapshot(uri)
        except OnvifError as e:
            return Response(str(e), 502)
        return Response(data, mimetype="image/jpeg", headers={"Cache-Control": "no-store"})

    def rtsp_frame(url):
        """Grab one frame from an RTSP stream with ffmpeg (for cameras without ONVIF)."""
        if not shutil.which("ffmpeg"):
            return Response("Для снимка без ONVIF установите ffmpeg", 501)
        try:
            out = subprocess.run(["ffmpeg", "-loglevel", "error", "-rtsp_transport", "tcp", "-i", url,
                                  "-frames:v", "1", "-f", "image2", "-vcodec", "mjpeg", "-"],
                                 capture_output=True, timeout=15)
        except subprocess.TimeoutExpired:
            return Response("Камера не отдала кадр за 15 секунд", 504)
        if out.returncode or not out.stdout:
            return Response("Не удалось получить кадр: " + out.stderr.decode(errors="replace")[-300:], 502)
        return Response(out.stdout, mimetype="image/jpeg", headers={"Cache-Control": "no-store"})

    @app.route("/camera/<cam_id>/reboot", methods=["POST"])
    @protected
    def reboot(cam_id):
        cam_or_404(cam_id)
        try:
            monitor.client(cam_id).reboot()
            monitor.event(cam_id, "reboot", "Отправлена команда перезагрузки")
        except OnvifError as e:
            monitor.event(cam_id, "error", f"Перезагрузка не удалась: {e}")
        return redirect(url_for("camera", cam_id=cam_id))

    @app.route("/camera/<cam_id>/firmware", methods=["POST"])
    @protected
    def firmware(cam_id):
        cam_or_404(cam_id)
        st = monitor.state[cam_id]
        f = request.files.get("firmware")
        errors = []
        if not f or not f.filename:
            errors.append("Не выбран файл прошивки.")
        if request.form.get("confirm") != "yes":
            errors.append("Не отмечено подтверждение риска.")
        if not st.info.model:
            errors.append("Модель камеры неизвестна — сначала дождитесь успешной проверки по ONVIF.")
        elif request.form.get("model", "").strip() != st.info.model:
            errors.append(f"Введённая модель не совпадает с моделью камеры ({st.info.model}).")
        if cam_id in jobs and jobs[cam_id].get("running"):
            errors.append("Обновление уже идёт.")
        if errors:
            jobs[cam_id] = {"running": False, "log": errors, "ok": False}
            return redirect(url_for("camera", cam_id=cam_id))

        data, name = f.read(), f.filename
        job = jobs[cam_id] = {"running": True, "log": [f"Файл: {name}, {len(data)} байт"], "ok": False}
        monitor.event(cam_id, "firmware", f"Начато обновление прошивки файлом {name} "
                                          f"(текущая версия {st.info.firmware or '?'})", notify=True)

        def worker():
            try:
                msg = monitor.client(cam_id).upgrade_firmware(data, progress=job["log"].append)
                job["ok"] = True
                monitor.event(cam_id, "firmware", msg, notify=True)
            except OnvifError as e:
                job["log"].append(f"Ошибка: {e}")
                monitor.event(cam_id, "error", f"Обновление прошивки не удалось: {e}", notify=True)
            finally:
                job["running"] = False

        threading.Thread(target=worker, daemon=True).start()
        return redirect(url_for("camera", cam_id=cam_id))

    @app.route("/api/status")
    @protected
    def api_status():
        out = {}
        for cam_id, st in monitor.state.items():
            out[cam_id] = {
                "name": monitor.cameras[cam_id].name, "online": st.online, "onvif_ok": st.onvif_ok,
                "latency_ms": st.latency_ms, "last_check": st.last_check, "last_seen": st.last_seen,
                "error": st.error, "manufacturer": st.info.manufacturer, "model": st.info.model,
                "firmware": st.info.firmware, "serial": st.info.serial, "stream_uri": mask(st.stream_uri),
            }
        return jsonify(out)

    @app.route("/api/camera/<cam_id>/job")
    @protected
    def api_job(cam_id):
        cam_or_404(cam_id)
        return jsonify(jobs.get(cam_id) or {})

    return app


def main():
    p = argparse.ArgumentParser(description="CamWatch — мониторинг IP-камер")
    p.add_argument("-c", "--config", default="config.yaml")
    p.add_argument("--host", default="127.0.0.1", help="0.0.0.0 — открыть доступ из локальной сети")
    p.add_argument("--port", type=int, default=8080)
    args = p.parse_args()
    app = create_app(load_config(args.config))
    print(f"CamWatch: http://{args.host}:{args.port}")
    app.run(host=args.host, port=args.port, threaded=True)


if __name__ == "__main__":
    main()
