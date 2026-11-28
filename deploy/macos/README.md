# Mac Apple Silicon + OrbStack

## NVR IMOU và go2rtc độc lập

Triển khai ngày 28/11/2026 dùng NVR `192.168.1.39` thay Frigate ghi hình.

Admin → Thiết bị → 📼 tìm bản ghi theo từng ngày và phát qua máy chủ.
`nvr.go2rtc_config` trỏ tới cấu hình go2rtc bảo mật nêu bên dưới, dùng để
ánh xạ camera sang kênh NVR và lấy thông tin kết nối. FFmpeg phải có libx264,
AAC; trình duyệt cần hỗ trợ MediaSource H.264/AAC. Việc tìm theo từng ngày
tránh kết quả thiếu khi truy vấn NVR qua ranh giới ngày.

Xem trực tiếp camera mặc định ưu tiên WebRTC qua TCP; nếu không kết nối được
TCP, giao diện thử lại bằng UDP. Để ưu tiên UDP cho một camera cụ thể có thể
đặt `devices.extra.webrtc_transport: "udp"`. Cài đặt này không thay đổi dữ liệu NVR.
go2rtc chạy bằng binary trong image Frigate hiện có, không chạy ứng dụng Frigate;
`nvr-go2rtc-launch.sh` và launch agent `dev.smarthome.nvr-go2rtc` tự khởi động
container `smarthome-go2rtc`. Cấu hình chứa mật khẩu ở
`~/Library/SmartHome/nvr-go2rtc.yml` (chỉ chủ tài khoản đọc/ghi), không commit.
`setup-nvr-go2rtc.py` đọc JSON chứa `user` và `password` từ stdin, tránh đưa
thông tin đăng nhập vào dòng lệnh. Các kênh hiện tại: 4 phòng khách, 5 bếp,
6 phòng sinh hoạt. Nếu đổi cách kết nối camera với đầu thu, phải xác minh lại.

Luồng chính HEVC được chuyển thành H.264 720p và Opus để phát trên màn hình;
camera vẫn được điều khiển PTZ và phát loa trực tiếp. `frigate.enabled: false`
chuyển giao diện ghi hình sang hướng dẫn quản lý trên NVR; MQTT đang tắt. Tính
năng hỏi người và lịch sử phát hiện người chưa có nguồn thay thế đã kiểm chứng.
Giữ bản ghi cũ và bản sao cấu hình trước chuyển đổi để khôi phục khi cần.

Các file trong thư mục này là mẫu triển khai không chứa tài khoản camera.
Database, model, video và cấu hình có mật khẩu vẫn nằm trong `data/` hoặc
`/Volumes/Camera/frigate`, được Git bỏ qua.

1. Cài và khởi động OrbStack. Sao chép các file mẫu vào `data/frigate/`;
   giữ `docker-compose.mac.yml` và `ptz_proxy.py` cùng thư mục.
2. Chuẩn bị `/Volumes/Camera/frigate/config/config.yml` với nguồn RTSP
   của camera và model ONNX tại `config/model_cache/yolo.onnx`. Cấu hình detector
   Frigate dùng `type: zmq`, `endpoint: tcp://host.docker.internal:5555`.
   Ghi video vào `/Volumes/Camera/frigate/media`; sao chép
   `mosquitto.conf` tới `/Volumes/Camera/frigate/mosquitto.conf`.
3. Cài detector native từ <https://github.com/frigate-nvr/apple-silicon-detector>.
   Sửa đường dẫn người dùng trong `dev.smarthome.frigate-detector.plist` trước
   khi đặt vào `~/Library/LaunchAgents/`. Detector lắng nghe localhost:5555.
4. Chạy `docker compose -f data/frigate/docker-compose.mac.yml up -d`.

Để tự đồng bộ IP camera sang Frigate, đặt `frigate.config_path` là
`/Volumes/Camera/frigate/config/config.yml` và `frigate.docker_command` là
`/usr/local/bin/docker` trong `config.yaml`. Camera cần có tên Frigate trong
`driver_data.frigate`. Sau khi SmartHome cập nhật IP, vòng kiểm tra camera sẽ
cập nhật các nguồn RTSP tương ứng và khởi động lại container; nếu khởi động
lại thất bại, hệ thống thử lại ở lần kiểm tra tiếp theo.

Đặt `database.path: /frigate-db/frigate.db` trong cấu hình Frigate và mount
`/Volumes/Data/frigate` vào `/frigate-db` để lưu SQLite trên ổ Data APFS,
tách khỏi ổ exFAT chứa video. Di chuyển DB khi Frigate đã dừng, giữ bản sao
gốc và kiểm tra `PRAGMA integrity_check` trước khi khởi động lại. Chạy
`deploy/macos/install-frigate-db-backup.sh` để tạo bản sao SQLite nhất quán,
kiểm tra toàn vẹn mỗi 15 phút sau khi đăng nhập; giữ ba bản gần nhất trong
`/Volumes/Data/frigate/backups`. Khôi phục vẫn cần dừng Frigate và
chọn bản sao tốt; bản sao không thay thế được bộ lưu điện (UPS).
   Frigate UI ở cổng 8971; API nội bộ ở localhost:5001. IP trong compose là IP
   của bản triển khai hiện tại, cần sửa nếu địa chỉ camera/thiết bị thay đổi.
5. Dùng cấu hình `camera.ptz_proxy` và `network.tcp_proxies` trong
   `config.example.yaml` khi server nền trên Mac không truy cập được LAN.
   Đổi `frigate.base_url` thành `http://127.0.0.1:5001` và bật MQTT localhost.

Để PTZ tự theo IP mới, tạo thư mục `data/frigate/ptz`, cấu hình
`camera.ptz_devices` theo MAC như trong `config.example.yaml`, và bật mount
`./ptz:/app/ptz:ro` cùng `PTZ_TARGET_FILES` trong compose. Mỗi camera dùng
một cổng relay và một tệp riêng. Khi kết nối, server ghi IP đang có trong DB
vào tệp, relay đọc tệp cho từng kết nối; tệp thiếu hoặc không hợp lệ thì relay
từ chối kết nối. Cần cập nhật bản `ptz_proxy.py` đã mount và tạo lại relay.

Relay inverter tự cập nhật IP: tạo `data/frigate/solar/inverter-host` chứa IP
inverter hiện tại, rồi cấu hình `solar.tcp_proxy: 127.0.0.1:15020` và
`solar.proxy_target_file: data/frigate/solar/inverter-host`. Khi mất dữ liệu
liên tục 30 phút, server quét theo MAC và cập nhật tệp; lần quét tiếp theo
cách ít nhất 30 phút. Sau khi tìm thấy IP mới, lần đọc theo lịch sẽ thử lại.

## Tự khởi động sau khi đăng nhập/reboot

Chạy một lần trên Mac từ thư mục checkout:

```sh
chmod +x deploy/macos/install-autostart.sh deploy/macos/smarthome-launch.sh
./deploy/macos/install-autostart.sh
```

Script cài LaunchAgent `dev.smarthome` vào `~/Library/LaunchAgents`. Agent sẽ
tự mở OrbStack, chờ Docker sẵn sàng, chạy `docker compose up -d`, rồi khởi động
`server.py`; nếu server chết thì macOS tự chạy lại. Log nằm trong
`Logs/` trong thư mục project (ví dụ `/Volumes/Data/Projects/SmartHome/Logs`). Nếu detector nằm ở
`~/Library/SmartHome/apple-silicon-detector`, script cũng tự cài LaunchAgent
cho detector và sửa lỗi username hard-code trong plist mẫu. Cài lại script sau
khi đổi vị trí thư mục project.

PTZ cần bộ thư viện NetSDK Mach-O ARM64 trong SmartPSS ARM64 của Dahua;
không dùng DLL Windows. Đường dẫn mặc định:
`~/Library/SmartHome/SmartPSS.app/Contents/Frameworks`.

`model-build.Dockerfile` lưu công thức xuất YOLOv9-t 320px đã dùng khi triển khai.
Đặt mã nguồn YOLOv9 ở `model-build-src/yolov9/` và trọng số
`model-build-src/yolov9-t-converted.pt` trong build context. Công thức dùng wheel
Torch CPU cho Linux amd64, nên build với `--platform linux/amd64`; chỉ chạy
bước xuất model trong container. Model ONNX chạy bằng CoreML trên Mac.
