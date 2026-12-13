from fastapi import FastAPI
from pydantic import BaseModel
import uvicorn
from datetime import datetime
from fastapi.middleware.cors import CORSMiddleware
import requests
import threading
import base64
import io
import time

app = FastAPI(title="A.E.G.I.S Smart Flood, LoRa & YOLOv10n Backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

class SensorData(BaseModel):
    device_id: str
    water_level: float              # Persentase (0-100%)
    water_height_cm: float = 0.0    # Tinggi air fisik (0-30 cm)
    distance_cm: float = 30.0       # Jarak pantul ultrasonik (0-30 cm)
    temperature: float = 0.0
    flow_rate_lpm: float = 0.0
    mass_flow_kgs: float = 0.0
    solar_v: float = 0.0
    batt_v: float = 0.0
    batt_pct: int = 0
    lora_rssi: int = 0              # RSSI aktual SX1278 / Ra-02 (dBm)
    lora_snr: float = 0.0           # SNR aktual SX1278 / Ra-02 (dB)
    lora_packets: int = 0           # Jumlah paket valid diterima
    charge_mode: str = "SOLAR"
    system_mode: str = "AUTO"
    status: str

class YoloDetectRequest(BaseModel):
    image: str                      # Base64 JPEG (boleh dengan prefix data:image/jpeg;base64,...)
    conf: float = 0.35              # Ambang confidence (0.15 - 0.90)

db_data = []
state_lock = threading.Lock()

# --- LAZY LOADER MODEL YOLOv10n AKTUAL (ULTRALYTICS) ---
yolo_model = None
yolo_load_error = None
yolo_lock = threading.Lock()

def get_yolo_model():
    global yolo_model, yolo_load_error
    if yolo_model is not None:
        return yolo_model
    with yolo_lock:
        if yolo_model is not None:
            return yolo_model
        try:
            from ultralytics import YOLO
            # Otomatis mengunduh bobot resmi yolov10n.pt saat pertama kali dipanggil
            yolo_model = YOLO("yolov10n.pt")
            yolo_load_error = None
            print("✅ Model YOLOv10n (yolov10n.pt) berhasil dimuat!")
            return yolo_model
        except Exception as e:
            yolo_load_error = f"Install dependency: pip install ultralytics pillow numpy ({e})"
            print("⚠️ Gagal memuat YOLOv10n:", yolo_load_error)
            return None

# --- PENGATURAN TELEGRAM ---
TELEGRAM_TOKEN = "8747686027:AAHv-CpXhgpM7EvPYFdjh_vSkF6CKLVt_6Q"
TELEGRAM_CHAT_ID = "8233815181"

status_terakhir = "AMAN"
status_pompa = "MATI"

def kirim_notifikasi_telegram(pesan: str):
    url = f"https://api.telegram.org/bot{TELEGRAM_TOKEN}/sendMessage"
    payload = {"chat_id": TELEGRAM_CHAT_ID, "text": pesan}
    try:
        requests.post(url, json=payload, timeout=4)
        print("📨 Notifikasi Telegram terkirim!")
    except Exception as e:
        print("⚠️ Telegram gagal/timeout:", e)

@app.post("/api/upload_data")
def upload_data(data: SensorData):
    global status_terakhir, status_pompa

    pesan_telegram = ""
    with state_lock:
        pesan_pompa = ""
        if data.system_mode.upper() == "AUTO":
            if data.status == "BAHAYA" and status_pompa == "MATI":
                status_pompa = "MENYALA"
                pesan_pompa = "\n\n🚰 TINDAKAN MITIGASI:\nPOMPA PENGURAS (CH1) DIAKTIFKAN secara otomatis!"
                print("🚨 POMPA DIAKTIFKAN!")
            elif data.status != "BAHAYA" and status_pompa == "MENYALA":
                status_pompa = "MATI"
                pesan_pompa = "\n\n✅ TINDAKAN MITIGASI:\nAir turun dari batas bahaya. POMPA (CH1) DIMATIKAN."
                print("✅ POMPA DIMATIKAN!")

        tinggi_cm = data.water_height_cm if data.water_height_cm > 0 else max(0.0, round(30.0 - data.distance_cm, 1))

        record = {
            "timestamp": datetime.now().strftime("%H:%M:%S"),
            "device_id": data.device_id,
            "water_level": data.water_level,
            "water_level_pct": data.water_level,
            "water_height_cm": tinggi_cm,
            "distance_cm": data.distance_cm,
            "temperature": data.temperature,
            "flow_rate_lpm": data.flow_rate_lpm,
            "mass_flow_kgs": data.mass_flow_kgs,
            "solar_v": data.solar_v,
            "batt_v": data.batt_v,
            "batt_pct": data.batt_pct,
            "lora_rssi": data.lora_rssi,
            "lora_snr": data.lora_snr,
            "lora_packets": data.lora_packets,
            "charge_mode": data.charge_mode,
            "system_mode": data.system_mode,
            "status": data.status,
            "pump_active": "ON" if status_pompa == "MENYALA" else "OFF"
        }

        db_data.append(record)
        if len(db_data) > 500:
            db_data.pop(0)

        if data.status != status_terakhir or pesan_pompa != "":
            info_air = f"Tinggi Air: {tinggi_cm:.1f} cm ({data.water_level:.1f}%)\nJarak Pantul: {data.distance_cm:.1f} cm"
            if data.status == "WASPADA":
                pesan_telegram = f"⚠️ SIAGA BANJIR KALIDERES!\n\n{info_air}\nKeterangan: Air mulai naik.{pesan_pompa}"
            elif data.status == "BAHAYA":
                pesan_telegram = f"🚨 AWAS! BAHAYA BANJIR!\n\n{info_air}\nKeterangan: Segera Evakuasi ke Posko Kelurahan Kamal!{pesan_pompa}"
            elif data.status == "AMAN":
                pesan_telegram = f"✅ KONDISI AMAN\n\n{info_air}\nKeterangan: Situasi terkendali.{pesan_pompa}"
            status_terakhir = data.status

    print(f"✅ Data masuk: {record}")

    if pesan_telegram:
        threading.Thread(target=kirim_notifikasi_telegram, args=(pesan_telegram,), daemon=True).start()

    return {"message": "Data disimpan", "data": record}

@app.get("/api/yolo/health")
def yolo_health():
    return {
        "status": "ready" if yolo_model is not None else "idle",
        "model": "yolov10n.pt",
        "error": yolo_load_error
    }

@app.post("/api/yolo/detect")
def yolo_detect(req: YoloDetectRequest):
    model = get_yolo_model()
    if model is None:
        return {"detections": [], "error": yolo_load_error or "Model YOLOv10n belum tersedia"}

    try:
        from PIL import Image
        import numpy as np

        b64 = req.image.split(",", 1)[1] if "," in req.image else req.image
        img_bytes = base64.b64decode(b64)
        pil_img = Image.open(io.BytesIO(img_bytes)).convert("RGB")
        img_w, img_h = pil_img.size
        np_img = np.array(pil_img)

        t0 = time.perf_counter()
        conf_val = min(0.9, max(0.15, float(req.conf)))
        results = model.predict(source=np_img, conf=conf_val, verbose=False)
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)

        detections = []
        if results and len(results) > 0:
            r = results[0]
            names = r.names
            for box in r.boxes:
                x1, y1, x2, y2 = box.xyxy[0].tolist()
                cls_id = int(box.cls[0].item())
                score = float(box.conf[0].item())
                detections.append({
                    "label": str(names.get(cls_id, cls_id)),
                    "score": round(score, 4),
                    "bbox": [round(x1, 1), round(y1, 1), round(x2 - x1, 1), round(y2 - y1, 1)]
                })

        return {
            "model": "yolov10n.pt",
            "img_w": img_w,
            "img_h": img_h,
            "inference_ms": elapsed_ms,
            "detections": detections
        }
    except Exception as e:
        return {"detections": [], "error": f"Gagal inferensi frame: {e}"}

@app.get("/api/pump_status")
def get_pump_status():
    with state_lock:
        return {"pump_active": "ON" if status_pompa == "MENYALA" else "OFF"}

@app.get("/api/get_data")
def get_data():
    with state_lock:
        return {"history": list(db_data)}

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8000)
