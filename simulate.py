import requests
import time
import random

url = "http://localhost:8000/api/upload_data"
TINGGI_DASAR_CM = 30.0
pkt_count = 0

print("Memulai simulasi alat ESP32 + LoRa... (Tekan Ctrl+C untuk berhenti)")

while True:
    tinggi_cm = round(random.uniform(0.0, 26.0), 1)
    jarak_cm = round(max(0.0, TINGGI_DASAR_CM - tinggi_cm), 1)
    level_pct = round((tinggi_cm / TINGGI_DASAR_CM) * 100.0, 1)
    suhu = round(random.uniform(26.5, 33.5), 1)

    if jarak_cm <= 14.0:
        status = "BAHAYA"
    elif jarak_cm <= 22.0:
        status = "WASPADA"
    else:
        status = "AMAN"

    pkt_count += 1
    data = {
        "device_id": "ESP32_DRAINASE_01",
        "water_level": level_pct,
        "water_height_cm": tinggi_cm,
        "distance_cm": jarak_cm,
        "temperature": suhu,
        "flow_rate_lpm": 11.5 if status == "BAHAYA" else 0.0,
        "mass_flow_kgs": 0.19 if status == "BAHAYA" else 0.0,
        "solar_v": round(random.uniform(12.8, 15.2), 2),
        "batt_v": round(random.uniform(11.8, 12.6), 2),
        "batt_pct": random.randint(82, 96),
        "lora_rssi": random.randint(-95, -62),
        "lora_snr": round(random.uniform(2.5, 9.5), 1),
        "lora_packets": pkt_count,
        "charge_mode": "SOLAR",
        "system_mode": "AUTO",
        "status": status,
    }

    try:
        response = requests.post(url, json=data, timeout=4)
        print(f"Terkirim: {tinggi_cm} cm ({status}) | LoRa {data['lora_rssi']} dBm | HTTP {response.status_code}")
    except Exception:
        print("Gagal mengirim data. Pastikan server main.py masih menyala!")

    time.sleep(3)