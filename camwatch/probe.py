"""Find out what a camera speaks: open ports, ONVIF, RTSP paths.

    python -m camwatch.probe 192.168.1.10 --user admin --password ПАРОЛЬ

Run it on a computer in the same network as the camera.
"""
from __future__ import annotations

import argparse
import socket
import uuid

from .monitor import tcp_ping
from .onvif import OnvifCamera, OnvifError

PORTS = {
    80: "HTTP / ONVIF", 443: "HTTPS", 554: "RTSP", 5000: "ONVIF (часть китайских камер)",
    6688: "ONVIF (часть китайских камер)", 8000: "ONVIF / SDK", 8080: "HTTP / ONVIF",
    8899: "ONVIF (часто у дешёвых камер)", 10080: "HTTP", 10554: "RTSP (O-KAM и похожие)",
    10555: "RTSP (O-KAM)", 34567: "XMEye / DVRIP",
}
RTSP_PATHS = ["/tcp/av0_0", "/udp/av0_0", "/TCP/av0_0", "/av0_0", "/live/ch00_0", "/onvif1",
              "/11", "/12", "/h264", "/stream1", "/live", "/"]


def rtsp_request(host: str, port: int, method: str, path: str, timeout: float = 3.0) -> str:
    """Send one RTSP request, return the status line ('' if no RTSP answer)."""
    url = f"rtsp://{host}:{port}{path}"
    req = f"{method} {url} RTSP/1.0\r\nCSeq: 1\r\nUser-Agent: CamWatch\r\n"
    if method == "DESCRIBE":
        req += "Accept: application/sdp\r\n"
    try:
        with socket.create_connection((host, port), timeout=timeout) as s:
            s.sendall((req + "\r\n").encode())
            return s.recv(1024).decode(errors="replace").split("\r\n", 1)[0]
    except OSError:
        return ""


def ws_discovery(timeout: float = 3.0) -> list[tuple[str, str]]:
    """ONVIF WS-Discovery multicast probe on the local network."""
    msg = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<e:Envelope xmlns:e="http://www.w3.org/2003/05/soap-envelope" '
        'xmlns:w="http://schemas.xmlsoap.org/ws/2004/08/addressing" '
        'xmlns:d="http://schemas.xmlsoap.org/ws/2005/04/discovery" '
        'xmlns:dn="http://www.onvif.org/ver10/network/wsdl">'
        f"<e:Header><w:MessageID>uuid:{uuid.uuid4()}</w:MessageID>"
        "<w:To>urn:schemas-xmlsoap-org:ws:2005:04:discovery</w:To>"
        "<w:Action>http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe</w:Action></e:Header>"
        "<e:Body><d:Probe><d:Types>dn:NetworkVideoTransmitter</d:Types></d:Probe></e:Body></e:Envelope>"
    )
    found = []
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.settimeout(timeout)
    try:
        s.sendto(msg.encode(), ("239.255.255.250", 3702))
        while True:
            data, addr = s.recvfrom(65535)
            text = data.decode(errors="replace")
            start = text.find("XAddrs>")
            xaddrs = text[start + 7:text.find("<", start)] if start >= 0 else ""
            found.append((addr[0], xaddrs))
    except OSError:
        pass
    finally:
        s.close()
    return found


def main():
    p = argparse.ArgumentParser(description="Проверка, что умеет IP-камера")
    p.add_argument("host")
    p.add_argument("--user", default="admin")
    p.add_argument("--password", default="")
    a = p.parse_args()

    print(f"== Открытые порты на {a.host}")
    open_ports = []
    for port, what in PORTS.items():
        ms = tcp_ping(a.host, port, timeout=1.5)
        if ms is not None:
            open_ports.append(port)
            print(f"  {port:>5}  открыт  ({what})")
    if not open_ports:
        print("  ни одного известного порта не открыто — камера работает только через облако,")
        print("  или IP неверный. Проверьте IP в приложении и что вы в той же Wi-Fi сети.")

    print("\n== ONVIF (WS-Discovery в локальной сети)")
    disc = [d for d in ws_discovery() if d[0] == a.host]
    print("  " + ("; ".join(x for _, x in disc) if disc else "камера на поиск ONVIF не ответила"))

    print("\n== ONVIF-запросы")
    onvif_port = None
    for port in [p_ for p_ in (80, 8899, 8000, 8080, 5000, 6688) if p_ in open_ports]:
        cam = OnvifCamera(a.host, port, a.user, a.password, timeout=3)
        try:
            cam.sync_time()
        except OnvifError:
            continue
        onvif_port = port
        try:
            info = cam.get_device_info()
            print(f"  порт {port}: {info.manufacturer} {info.model}, прошивка {info.firmware}")
            token = cam.get_profile_token()
            print(f"  RTSP по ONVIF: {cam.get_stream_uri(token)}")
        except OnvifError as e:
            print(f"  порт {port}: ONVIF есть, но запрос не прошёл: {e} (проверьте логин/пароль)")
        break
    if onvif_port is None:
        print("  ONVIF не найден")

    print("\n== RTSP")
    rtsp_ports = [p_ for p_ in (554, 10554, 10555) if p_ in open_ports]
    for port in rtsp_ports:
        status = rtsp_request(a.host, port, "OPTIONS", "/")
        if not status.startswith("RTSP/"):
            continue
        print(f"  порт {port}: RTSP-сервер отвечает ({status})")
        for path in RTSP_PATHS:
            st = rtsp_request(a.host, port, "DESCRIBE", path)
            code = st.split(" ")[1] if len(st.split(" ")) > 1 else "?"
            if code in ("200", "401"):
                note = "поток открыт без пароля" if code == "200" else "нужен пароль"
                print(f"    rtsp://{a.host}:{port}{path}  — {note}")
    if not rtsp_ports:
        print("  RTSP-порты закрыты")

    print("\n== Что вписать в config.yaml")
    if onvif_port:
        print(f"  port: {onvif_port}  (onvif: true)")
    elif rtsp_ports:
        print(f"  onvif: false\n  port: {rtsp_ports[0]}\n"
              f"  rtsp_url: rtsp://{a.user}:ПАРОЛЬ@{a.host}:{rtsp_ports[0]}/tcp/av0_0  # путь — из списка выше")
    elif open_ports:
        print(f"  onvif: false\n  port: {open_ports[0]}   # только контроль «в сети / не в сети»")


if __name__ == "__main__":
    main()
