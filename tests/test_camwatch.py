import io
import time

import pytest

from camwatch.app import create_app
from camwatch.fake_camera import JPEG, FakeCamera
from camwatch.onvif import OnvifCamera, OnvifError, _parse_duration


@pytest.fixture
def cam():
    c = FakeCamera().start()
    yield c
    c.stop()


def test_parse_duration():
    assert _parse_duration("PT0S") == 0
    assert _parse_duration("PT1M30S") == 90
    assert _parse_duration("PT1H") == 3600
    assert _parse_duration("") == 0


def test_onvif_client(cam):
    c = OnvifCamera(cam.host, cam.port, "admin", "admin")
    c.sync_time()
    info = c.get_device_info()
    assert (info.model, info.firmware, info.serial) == ("FakeCam-2000", "V1.0.0", "SN123456")
    token = c.get_profile_token()
    assert c.get_stream_uri(token).startswith("rtsp://")
    assert c.fetch_snapshot(c.get_snapshot_uri(token)) == JPEG


def test_wrong_password(cam):
    with pytest.raises(OnvifError, match="not Authorized"):
        OnvifCamera(cam.host, cam.port, "admin", "wrong").get_device_info()


def test_firmware_upgrade(cam):
    msg = OnvifCamera(cam.host, cam.port, "admin", "admin").upgrade_firmware(b"FW" * 100)
    assert "90" in msg and cam.uploaded == b"FW" * 100


def test_firmware_upgrade_unsupported():
    c = FakeCamera(support_upgrade=False).start()
    try:
        with pytest.raises(OnvifError, match="Not Implemented"):
            OnvifCamera(c.host, c.port, "admin", "admin").upgrade_firmware(b"x")
        assert c.uploaded is None
    finally:
        c.stop()


def make_app(cam, tmp_path, **extra):
    cfg = {"database": str(tmp_path / "t.db"),
           "cameras": [{"id": "c1", "name": "Двор", "host": cam.host, "port": cam.port,
                        "user": "admin", "password": "admin"}], **extra}
    app = create_app(cfg, start_monitor=False)
    app.monitor.check_all()
    return app


def test_web_ui(cam, tmp_path):
    app = make_app(cam, tmp_path)
    client = app.test_client()
    st = client.get("/api/status").get_json()["c1"]
    assert st["online"] and st["onvif_ok"] and st["firmware"] == "V1.0.0"
    assert "FakeCam-2000" in client.get("/").get_data(as_text=True)
    assert "V1.0.0" in client.get("/camera/c1").get_data(as_text=True)
    assert client.get("/camera/c1/snapshot.jpg").data == JPEG
    assert client.get("/camera/nope").status_code == 404


def test_web_firmware_requires_confirmation(cam, tmp_path):
    client = make_app(cam, tmp_path).test_client()
    client.post("/camera/c1/firmware", data={"model": "WrongModel", "confirm": "yes",
                                            "firmware": (io.BytesIO(b"x"), "fw.bin")})
    job = client.get("/api/camera/c1/job").get_json()
    assert not job["ok"] and "не совпадает" in " ".join(job["log"])
    assert cam.uploaded is None


def test_web_firmware_and_version_change_event(cam, tmp_path):
    app = make_app(cam, tmp_path)
    client = app.test_client()
    client.post("/camera/c1/firmware", data={"model": "FakeCam-2000", "confirm": "yes",
                                            "firmware": (io.BytesIO(b"IMG"), "fw.bin")})
    for _ in range(50):
        job = client.get("/api/camera/c1/job").get_json()
        if not job.get("running"):
            break
        time.sleep(0.05)
    assert job["ok"] and cam.uploaded == b"IMG"
    app.monitor.check("c1")
    msgs = [m for _, _, _, m in app.monitor.store.recent("c1")]
    assert any("V1.0.0 → V2.0.0" in m for m in msgs)


def test_offline_detection(cam, tmp_path):
    app = make_app(cam, tmp_path)
    cam.stop()
    st = app.monitor.check("c1")
    assert st.online is False
    assert any(k == "offline" for _, _, k, _ in app.monitor.store.recent("c1"))


def test_web_auth(cam, tmp_path):
    client = make_app(cam, tmp_path, web_auth={"user": "u", "password": "p"}).test_client()
    assert client.get("/").status_code == 401
    import base64
    h = {"Authorization": "Basic " + base64.b64encode(b"u:p").decode()}
    assert client.get("/", headers=h).status_code == 200


def test_non_onvif_camera(cam, tmp_path):
    cfg = {"database": str(tmp_path / "t.db"),
           "cameras": [{"id": "ok", "name": "Двор", "host": cam.host, "port": cam.port, "onvif": False,
                        "rtsp_url": "rtsp://admin:secret@1.2.3.4:10554/tcp/av0_0",
                        "manufacturer": "O-KAM", "model": "Pro", "firmware": "20.311.109.1"}]}
    app = create_app(cfg, start_monitor=False)
    st = app.monitor.check("ok")
    assert st.online and st.info.firmware == "20.311.109.1" and not st.error
    client = app.test_client()
    page = client.get("/camera/ok").get_data(as_text=True)
    assert "secret" not in page and "admin:***@" in page and "приложении производителя" in page
    assert "secret" not in client.get("/api/status").get_data(as_text=True)


def test_rtsp_probe_against_non_rtsp_port(cam):
    from camwatch.probe import rtsp_request
    assert not rtsp_request(cam.host, cam.port, "OPTIONS", "/").startswith("RTSP/")
