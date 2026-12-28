from __future__ import annotations

import json
import os
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .security import hash_password, normalize_text

DEFAULT_DB_PATH = Path(__file__).resolve().parents[2] / "data" / "mobile_shop.db"


def get_db_path() -> Path:
    env_path = os.environ.get("DB_PATH")
    if env_path:
        return Path(env_path)
    return DEFAULT_DB_PATH


def connect(db_path: Path | None = None) -> sqlite3.Connection:
    path = db_path or get_db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), timeout=10.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA busy_timeout = 5000")
    return conn


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS shops (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    city TEXT NOT NULL,
    address TEXT NOT NULL,
    phone TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    full_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('owner', 'tech')),
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    user_agent TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    order_code TEXT NOT NULL UNIQUE,
    customer_name TEXT NOT NULL,
    customer_phone TEXT NOT NULL,
    device_brand TEXT NOT NULL,
    device_model TEXT NOT NULL,
    device_color TEXT NOT NULL DEFAULT '',
    imei_last4 TEXT NOT NULL DEFAULT '',
    lock_hint TEXT NOT NULL DEFAULT '',
    issue_title TEXT NOT NULL,
    issue_description TEXT NOT NULL DEFAULT '',
    search_blob TEXT NOT NULL DEFAULT '',
    diagnostics_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL,
    priority TEXT NOT NULL DEFAULT 'normal',
    estimated_cost INTEGER NOT NULL DEFAULT 0,
    paid_deposit INTEGER NOT NULL DEFAULT 0,
    technician_name TEXT NOT NULL DEFAULT '',
    promised_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_orders_shop_status ON orders(shop_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_shop_updated ON orders(shop_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS order_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    actor_name TEXT NOT NULL,
    event_type TEXT NOT NULL CHECK(event_type IN ('created', 'status_change', 'note', 'cost_update')),
    from_status TEXT,
    to_status TEXT,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_order_shop ON order_events(order_id, shop_id, created_at ASC);
"""


DEVICE_ALIASES: dict[str, str] = {
    "apple": "اپل آیفون ایفون",
    "iphone": "آیفون ایفون",
    "ipad": "آیپد ایپد",
    "samsung": "سامسونگ گلکسی",
    "galaxy": "گلکسی",
    "xiaomi": "شیائومی شیاومی ردمی پوکو",
    "redmi": "ردمی شیائومی",
    "poco": "پوکو شیائومی",
    "huawei": "هوآوی هواوی",
    "google": "گوگل پیکسل",
    "pixel": "پیکسل گوگل",
    "oneplus": "وان پلاس وانپلاس",
}


def build_search_blob(row: dict) -> str:
    parts = [
        row.get("order_code", ""),
        row.get("customer_name", ""),
        row.get("customer_phone", ""),
        row.get("device_brand", ""),
        row.get("device_model", ""),
        row.get("imei_last4", ""),
        row.get("issue_title", ""),
        row.get("issue_description", ""),
        row.get("technician_name", ""),
    ]
    base = normalize_text(" ".join(str(p) for p in parts if p))
    extra = [aliases for key, aliases in DEVICE_ALIASES.items() if key in base]
    if extra:
        return normalize_text(base + " " + " ".join(extra))
    return base


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat(timespec="seconds")


def init_and_seed(db_path: Path | None = None, force_seed: bool = False) -> None:
    conn = connect(db_path)
    try:
        conn.executescript(SCHEMA_SQL)
        existing = conn.execute("SELECT COUNT(*) FROM shops").fetchone()[0]
        if existing > 0 and not force_seed:
            rows = conn.execute("SELECT id, order_code, customer_name, customer_phone, device_brand, device_model, imei_last4, issue_title, issue_description, technician_name FROM orders").fetchall()
            for r in rows:
                conn.execute("UPDATE orders SET search_blob = ? WHERE id = ?", (build_search_blob(dict(r)), r["id"]))
            conn.commit()
            return

        now = datetime.now(timezone.utc)
        conn.execute(
            "INSERT INTO shops (slug, name, city, address, phone, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            ("aryan", "تعمیرگاه موبایل آرین", "مشهد", "بلوار احمدآباد، نبش پاستور ۱۲", "051-38421190", _iso(now - timedelta(days=120))),
        )
        shop_aryan_id = conn.execute("SELECT id FROM shops WHERE slug = 'aryan'").fetchone()[0]

        conn.execute(
            "INSERT INTO shops (slug, name, city, address, phone, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            ("pars", "مرکز تخصصی دیجیتال پارس", "تهران", "خیابان جمهوری، پاساژ علاءالدین، طبقه ۴", "021-66749210", _iso(now - timedelta(days=90))),
        )
        shop_pars_id = conn.execute("SELECT id FROM shops WHERE slug = 'pars'").fetchone()[0]

        users = [
            (shop_aryan_id, "aryan", hash_password("Aryan@1405"), "امیرحسین رضایی", "owner"),
            (shop_aryan_id, "sara", hash_password("Tech@1405"), "سارا کریمی", "tech"),
            (shop_pars_id, "pars", hash_password("Pars@1405"), "مهدی نوری", "owner"),
        ]
        user_ids: dict[str, int] = {}
        for sid, uname, ph, fname, role in users:
            cur = conn.execute(
                "INSERT INTO users (shop_id, username, password_hash, full_name, role, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (sid, uname, ph, fname, role, _iso(now - timedelta(days=60))),
            )
            user_ids[uname] = int(cur.lastrowid)

        aryan_orders = [
            {
                "order_code": "AR-1405-101", "customer_name": "محمدجواد باقری", "customer_phone": "09153124488",
                "device_brand": "Apple", "device_model": "iPhone 15 Pro", "device_color": "تیتانیوم طبیعی",
                "imei_last4": "4821", "lock_hint": "482190",
                "issue_title": "تعویض نمایشگر اورجینال و تست FaceID",
                "issue_description": "گوشی از ارتفاع افتاده؛ تاچ نیمه بالایی قطع شده و خط سبز عمودی روی صفحه دیده می شود. بدنه فریم سالم است.",
                "diagnostics": {"screen": "broken", "touch": "fault", "battery": "ok", "charging": "ok", "camera": "ok", "speaker": "ok", "biometric": "check", "water": "ok"},
                "status": "repairing", "priority": "express", "estimated_cost": 18500000, "paid_deposit": 5000000,
                "technician_name": "سارا کریمی", "promised_at": _iso(now + timedelta(hours=3)), "created_offset_h": 14, "updated_offset_h": 1,
                "events": [
                    ("created", None, "pending", "ثبت پذیرش با نمایشگر شکسته و دریافت بیعانه", 14),
                    ("status_change", "pending", "diagnosing", "بررسی زیر میکروسکوپ: فلت FaceID سالم است", 10),
                    ("status_change", "diagnosing", "repairing", "انتقال True Tone از ال سی دی قبلی شروع شد", 1),
                ],
            },
            {
                "order_code": "AR-1405-102", "customer_name": "زهرا صادقی", "customer_phone": "09157740912",
                "device_brand": "Samsung", "device_model": "Galaxy S23 Ultra", "device_color": "مشکی فانتوم",
                "imei_last4": "9034", "lock_hint": "الگو: L معکوس",
                "issue_title": "خاموشی ناگهانی و عدم شارژ سریع",
                "issue_description": "دستگاه با شارژر ۴۵ وات واکنش نشان نمی دهد و روی ۷ درصد گیر می کند. احتمال خرابی فلت شارژ یا آی سی تغذیه.",
                "diagnostics": {"screen": "ok", "touch": "ok", "battery": "warn", "charging": "fault", "camera": "ok", "speaker": "ok", "biometric": "ok", "water": "ok"},
                "status": "waiting_parts", "priority": "urgent", "estimated_cost": 4200000, "paid_deposit": 1000000,
                "technician_name": "امیرحسین رضایی", "promised_at": _iso(now - timedelta(hours=5)), "created_offset_h": 42, "updated_offset_h": 7,
                "events": [
                    ("created", None, "pending", "تحویل دستگاه همراه با کارتن و بدون شارژر", 42),
                    ("status_change", "pending", "diagnosing", "جریان کشی روی پاور ۳۴۰ میلی آمپر", 30),
                    ("status_change", "diagnosing", "waiting_parts", "سفارش برد شارژ اصلی S918B ثبت شد", 7),
                ],
            },
            {
                "order_code": "AR-1405-103", "customer_name": "علی اکبر موسوی", "customer_phone": "09362158740",
                "device_brand": "Xiaomi", "device_model": "Redmi Note 13 Pro 5G", "device_color": "آبی یخی",
                "imei_last4": "6155", "lock_hint": "بدون رمز",
                "issue_title": "تعویض باتری و سرویس خشکی اسپیکر",
                "issue_description": "باتری بعد از ۶ ساعت کامل خالی می شود و صدای مکالمه از اسپیکر بالایی خیلی ضعیف شده است.",
                "diagnostics": {"screen": "ok", "touch": "ok", "battery": "fault", "charging": "ok", "camera": "ok", "speaker": "warn", "biometric": "ok", "water": "ok"},
                "status": "ready", "priority": "normal", "estimated_cost": 1650000, "paid_deposit": 500000,
                "technician_name": "سارا کریمی", "promised_at": _iso(now + timedelta(hours=18)), "created_offset_h": 26, "updated_offset_h": 2,
                "events": [
                    ("created", None, "pending", "پذیرش جهت تعویض باتری و تمیزکاری مش اسپیکر", 26),
                    ("status_change", "pending", "repairing", "باتری اصلی نصب و مش اسپیکر اولتراسونیک شد", 5),
                    ("status_change", "repairing", "ready", "تست شارژ و مکالمه تایید شد؛ آماده تحویل", 2),
                ],
            },
            {
                "order_code": "AR-1405-104", "customer_name": "فاطمه حسینی", "customer_phone": "09158923314",
                "device_brand": "Apple", "device_model": "iPhone 13", "device_color": "سفید استارلایت",
                "imei_last4": "1209", "lock_hint": "1381",
                "issue_title": "تعمیر شیشه دوربین عقب و فوکوس",
                "issue_description": "لنز اول شکسته و روی دوربین اصلی لکه تار افتاده است.",
                "diagnostics": {"screen": "ok", "touch": "ok", "battery": "ok", "charging": "ok", "camera": "broken", "speaker": "ok", "biometric": "ok", "water": "ok"},
                "status": "diagnosing", "priority": "normal", "estimated_cost": 2900000, "paid_deposit": 0,
                "technician_name": "سارا کریمی", "promised_at": _iso(now + timedelta(hours=22)), "created_offset_h": 6, "updated_offset_h": 2,
                "events": [
                    ("created", None, "pending", "دریافت دستگاه بدون قاب و گلس", 6),
                    ("status_change", "pending", "diagnosing", "در حال بررسی گرد و غبار روی سنسور ۱x", 2),
                ],
            },
            {
                "order_code": "AR-1405-105", "customer_name": "رضا توکلی", "customer_phone": "09154412098",
                "device_brand": "Samsung", "device_model": "Galaxy A54 5G", "device_color": "سبز لیمویی",
                "imei_last4": "7742", "lock_hint": "در انتظار اعلام مشتری",
                "issue_title": "آب خوردگی و سرویس کامل برد",
                "issue_description": "گوشی داخل استخر افتاده و بعد از ۲ ساعت خاموش شده. مشتری تاکید کرده بازیابی عکس ها در اولویت است.",
                "diagnostics": {"screen": "check", "touch": "check", "battery": "check", "charging": "fault", "camera": "check", "speaker": "check", "biometric": "check", "water": "fault"},
                "status": "pending", "priority": "express", "estimated_cost": 3100000, "paid_deposit": 1000000,
                "technician_name": "امیرحسین رضایی", "promised_at": _iso(now + timedelta(hours=5)), "created_offset_h": 1, "updated_offset_h": 1,
                "events": [
                    ("created", None, "pending", "پذیرش فوری آب خوردگی؛ بدون تست روشن کردن روی شارژر", 1),
                ],
            },
            {
                "order_code": "AR-1405-106", "customer_name": "نرگس احمدی", "customer_phone": "09391045562",
                "device_brand": "Huawei", "device_model": "P30 Pro", "device_color": "نفس کریستالی",
                "imei_last4": "3318", "lock_hint": "0939",
                "issue_title": "تعویض درب پشت و خش گیری فریم",
                "issue_description": "شیشه پشت ترک خورده است؛ نیاز به تعویض درب پشت هم رنگ با چسب ضدآب.",
                "diagnostics": {"screen": "ok", "touch": "ok", "battery": "ok", "charging": "ok", "camera": "ok", "speaker": "ok", "biometric": "ok", "water": "ok"},
                "status": "delivered", "priority": "normal", "estimated_cost": 1450000, "paid_deposit": 1450000,
                "technician_name": "سارا کریمی", "promised_at": _iso(now - timedelta(days=2)), "created_offset_h": 72, "updated_offset_h": 40,
                "events": [
                    ("created", None, "pending", "پذیرش تعویض درب پشت اصلی", 72),
                    ("status_change", "pending", "repairing", "تعویض درب با پرس حرارتی", 52),
                    ("status_change", "repairing", "ready", "تکمیل و تست شارژ بی سیم", 46),
                    ("status_change", "ready", "delivered", "تسویه کامل و تحویل به مشتری با گارانتی ۳۰ روزه", 40),
                ],
            },
            {
                "order_code": "AR-1405-107", "customer_name": "حسین کاظمی", "customer_phone": "09156609811",
                "device_brand": "Xiaomi", "device_model": "Poco X6 Pro", "device_color": "زرد",
                "imei_last4": "8490", "lock_hint": "بدون رمز",
                "issue_title": "بوت لوپ و فلش رام گلوبال",
                "issue_description": "پس از آپدیت سیستم عامل روی لوگو گیر می کند؛ مشتری اجازه پاک شدن اطلاعات را داده است.",
                "diagnostics": {"screen": "ok", "touch": "ok", "battery": "ok", "charging": "ok", "camera": "ok", "speaker": "ok", "biometric": "ok", "water": "ok"},
                "status": "ready", "priority": "urgent", "estimated_cost": 850000, "paid_deposit": 300000,
                "technician_name": "امیرحسین رضایی", "promised_at": _iso(now - timedelta(hours=2)), "created_offset_h": 20, "updated_offset_h": 3,
                "events": [
                    ("created", None, "pending", "پذیرش نرم افزاری بوت لوپ", 20),
                    ("status_change", "pending", "repairing", "فلش نسخه پایدار و ریست فکتوری انجام شد", 6),
                    ("status_change", "repairing", "ready", "تست آنتن، وای فای و سنسورها OK است", 3),
                ],
            },
            {
                "order_code": "AR-1405-108", "customer_name": "مهسا جعفری", "customer_phone": "09152291103",
                "device_brand": "Apple", "device_model": "iPhone 12 Pro Max", "device_color": "آبی پاسیفیک",
                "imei_last4": "5502", "lock_hint": "7204",
                "issue_title": "بررسی ضعف آنتن دهی",
                "issue_description": "در فضای بسته آنتن به No Service می رود. به دلیل هزینه بالای برد ساندویچی فعلاً انصراف داد.",
                "diagnostics": {"screen": "ok", "touch": "ok", "battery": "warn", "charging": "ok", "camera": "ok", "speaker": "ok", "biometric": "ok", "water": "ok"},
                "status": "cancelled", "priority": "normal", "estimated_cost": 7500000, "paid_deposit": 0,
                "technician_name": "امیرحسین رضایی", "promised_at": _iso(now - timedelta(days=1)), "created_offset_h": 55, "updated_offset_h": 28,
                "events": [
                    ("created", None, "pending", "پذیرش مشکل آنتن", 55),
                    ("status_change", "pending", "diagnosing", "نیاز به ریبال بیس باند تشخیص داده شد", 36),
                    ("status_change", "diagnosing", "cancelled", "عدم تایید هزینه توسط مشتری؛ دستگاه بدون دستکاری آماده برگشت", 28),
                ],
            },
            {
                "order_code": "AR-1405-109", "customer_name": "پویا رحیمی", "customer_phone": "09159081427",
                "device_brand": "Google", "device_model": "Pixel 8 Pro", "device_color": "مشکی ابسیدین",
                "imei_last4": "2671", "lock_hint": "الگو: Z",
                "issue_title": "تعویض فلت دکمه پاور و ولوم",
                "issue_description": "دکمه پاور به سختی عمل می کند و گاهی چند بار پشت سر هم فشار داده می شود.",
                "diagnostics": {"screen": "ok", "touch": "ok", "battery": "ok", "charging": "ok", "camera": "ok", "speaker": "ok", "biometric": "ok", "water": "ok"},
                "status": "waiting_parts", "priority": "normal", "estimated_cost": 2100000, "paid_deposit": 500000,
                "technician_name": "سارا کریمی", "promised_at": _iso(now + timedelta(days=2)), "created_offset_h": 18, "updated_offset_h": 9,
                "events": [
                    ("created", None, "pending", "ثبت پذیرش دکمه پاور", 18),
                    ("status_change", "pending", "waiting_parts", "قطعه از تامین کننده تهران درخواست شد", 9),
                ],
            },
            {
                "order_code": "AR-1405-110", "customer_name": "الهام شریفی", "customer_phone": "09307741289",
                "device_brand": "Samsung", "device_model": "Galaxy Z Flip 5", "device_color": "یاسی",
                "imei_last4": "6910", "lock_hint": "2580",
                "issue_title": "تعویض محافظ فابریک نمایشگر تاشو",
                "issue_description": "محافظ وسط صفحه حباب افتاده و گوشه لولا بلند شده است.",
                "diagnostics": {"screen": "ok", "touch": "ok", "battery": "ok", "charging": "ok", "camera": "ok", "speaker": "ok", "biometric": "ok", "water": "ok"},
                "status": "delivered", "priority": "normal", "estimated_cost": 1200000, "paid_deposit": 1200000,
                "technician_name": "سارا کریمی", "promised_at": _iso(now - timedelta(days=3)), "created_offset_h": 96, "updated_offset_h": 68,
                "events": [
                    ("created", None, "pending", "پذیرش تعویض محافظ تاشو", 96),
                    ("status_change", "pending", "repairing", "نصب محافظ فابریک بدون حباب", 75),
                    ("status_change", "repairing", "delivered", "تحویل به مشتری با تست ۵ بار تا کردن", 68),
                ],
            },
        ]

        pars_orders = [
            {
                "order_code": "PR-1405-201", "customer_name": "کیانوش فرهادی", "customer_phone": "09123456781",
                "device_brand": "Apple", "device_model": "iPhone 16 Pro Max", "device_color": "تیتانیوم صحرایی",
                "imei_last4": "9901", "lock_hint": "990100",
                "issue_title": "تعمیر فلت شارژ بی سیم MagSafe",
                "issue_description": "شارژ با کابل سالم است اما روی استند مگ سیف شناسایی نمی شود.",
                "diagnostics": {"screen": "ok", "touch": "ok", "battery": "ok", "charging": "warn", "camera": "ok", "speaker": "ok", "biometric": "ok", "water": "ok"},
                "status": "repairing", "priority": "express", "estimated_cost": 6800000, "paid_deposit": 2000000,
                "technician_name": "مهدی نوری", "promised_at": _iso(now + timedelta(hours=4)), "created_offset_h": 8, "updated_offset_h": 1,
                "events": [
                    ("created", None, "pending", "پذیرش خصوصی مرکز پارس تهران", 8),
                    ("status_change", "pending", "repairing", "فلت جدید نصب شده و در حال تست حرارت است", 1),
                ],
            },
            {
                "order_code": "PR-1405-202", "customer_name": "آرش مرادی", "customer_phone": "09128810045",
                "device_brand": "Samsung", "device_model": "Galaxy S24 Ultra", "device_color": "خاکستری تیتانیوم",
                "imei_last4": "3412", "lock_hint": "5544",
                "issue_title": "تعویض نمایشگر اورجینال با فریم",
                "issue_description": "شکستگی گوشه پایین چپ و سیاه شدن بخشی از صفحه.",
                "diagnostics": {"screen": "broken", "touch": "fault", "battery": "ok", "charging": "ok", "camera": "ok", "speaker": "ok", "biometric": "ok", "water": "ok"},
                "status": "waiting_parts", "priority": "urgent", "estimated_cost": 22500000, "paid_deposit": 8000000,
                "technician_name": "مهدی نوری", "promised_at": _iso(now + timedelta(days=1)), "created_offset_h": 24, "updated_offset_h": 4,
                "events": [
                    ("created", None, "pending", "پذیرش تعویض پنل S24 Ultra", 24),
                    ("status_change", "pending", "waiting_parts", "منتظر ارسال فریم خاکستری از انبار مرکزی", 4),
                ],
            },
            {
                "order_code": "PR-1405-203", "customer_name": "سمانه یوسفی", "customer_phone": "09359124400",
                "device_brand": "Apple", "device_model": "iPad Air M2", "device_color": "آبی",
                "imei_last4": "1188", "lock_hint": "بدون رمز",
                "issue_title": "تعویض تاچ گلس و تمیزکاری پورت Type-C",
                "issue_description": "ضربه روی گوشه راست؛ ال سی دی سالم است اما تاچ گلس ترک خورده.",
                "diagnostics": {"screen": "ok", "touch": "broken", "battery": "ok", "charging": "warn", "camera": "ok", "speaker": "ok", "biometric": "ok", "water": "ok"},
                "status": "diagnosing", "priority": "normal", "estimated_cost": 9400000, "paid_deposit": 2000000,
                "technician_name": "مهدی نوری", "promised_at": _iso(now + timedelta(hours=30)), "created_offset_h": 5, "updated_offset_h": 2,
                "events": [
                    ("created", None, "pending", "ثبت سفارش آیپد Air", 5),
                    ("status_change", "pending", "diagnosing", "تست فشار و جداکردن گلس", 2),
                ],
            },
            {
                "order_code": "PR-1405-204", "customer_name": "بهرام شکیبا", "customer_phone": "09127003399",
                "device_brand": "Xiaomi", "device_model": "Xiaomi 14 Ultra", "device_color": "سفید",
                "imei_last4": "7780", "lock_hint": "0011",
                "issue_title": "رفع خطای شارژر بی سیم و آپدیت",
                "issue_description": "سفارش محرمانه تعمیرگاه پارس — نباید در تعمیرگاه آرین قابل مشاهده باشد.",
                "diagnostics": {"screen": "ok", "touch": "ok", "battery": "ok", "charging": "ok", "camera": "ok", "speaker": "ok", "biometric": "ok", "water": "ok"},
                "status": "ready", "priority": "normal", "estimated_cost": 1900000, "paid_deposit": 1900000,
                "technician_name": "مهدی نوری", "promised_at": _iso(now + timedelta(hours=10)), "created_offset_h": 16, "updated_offset_h": 2,
                "events": [
                    ("created", None, "pending", "پذیرش دستگاه", 16),
                    ("status_change", "pending", "ready", "تعمیر تکمیل شد", 2),
                ],
            },
            {
                "order_code": "PR-1405-205", "customer_name": "مریم قاسمی", "customer_phone": "09192201188",
                "device_brand": "OnePlus", "device_model": "OnePlus 12", "device_color": "سبز زمردی",
                "imei_last4": "4022", "lock_hint": "3344",
                "issue_title": "تعویض باتری اصلی",
                "issue_description": "افت سلامت باتری به زیر ۷۵ درصد.",
                "diagnostics": {"screen": "ok", "touch": "ok", "battery": "fault", "charging": "ok", "camera": "ok", "speaker": "ok", "biometric": "ok", "water": "ok"},
                "status": "pending", "priority": "normal", "estimated_cost": 3600000, "paid_deposit": 0,
                "technician_name": "مهدی نوری", "promised_at": _iso(now + timedelta(days=2)), "created_offset_h": 3, "updated_offset_h": 3,
                "events": [
                    ("created", None, "pending", "ثبت پذیرش آنلاین", 3),
                ],
            },
            {
                "order_code": "PR-1405-206", "customer_name": "سعید اکبری", "customer_phone": "09124098871",
                "device_brand": "Apple", "device_model": "iPhone 14", "device_color": "بنفش",
                "imei_last4": "6623", "lock_hint": "9876",
                "issue_title": "تعمیر آی سی صدا و میکروفون",
                "issue_description": "در هنگام ضبط صدا و تماس طرف مقابل صدایی دریافت نمی کند.",
                "diagnostics": {"screen": "ok", "touch": "ok", "battery": "ok", "charging": "ok", "camera": "ok", "speaker": "fault", "biometric": "ok", "water": "ok"},
                "status": "delivered", "priority": "normal", "estimated_cost": 3400000, "paid_deposit": 3400000,
                "technician_name": "مهدی نوری", "promised_at": _iso(now - timedelta(days=1)), "created_offset_h": 60, "updated_offset_h": 24,
                "events": [
                    ("created", None, "pending", "پذیرش آی سی صدا", 60),
                    ("status_change", "pending", "repairing", "تعویض میکروفون پایینی و جامپر مسیر", 42),
                    ("status_change", "repairing", "delivered", "تحویل به مشتری", 24),
                ],
            },
            {
                "order_code": "PR-1405-207", "customer_name": "نیلوفر زارعی", "customer_phone": "09364409988",
                "device_brand": "Samsung", "device_model": "Galaxy A35", "device_color": "سرمه ای",
                "imei_last4": "5199", "lock_hint": "بدون رمز",
                "issue_title": "لغو تعمیر گلس پشت",
                "issue_description": "مشتری به علت مسافرت سفارش را لغو کرد.",
                "diagnostics": {"screen": "ok", "touch": "ok", "battery": "ok", "charging": "ok", "camera": "ok", "speaker": "ok", "biometric": "ok", "water": "ok"},
                "status": "cancelled", "priority": "normal", "estimated_cost": 1100000, "paid_deposit": 0,
                "technician_name": "مهدی نوری", "promised_at": None, "created_offset_h": 30, "updated_offset_h": 20,
                "events": [
                    ("created", None, "pending", "ثبت پذیرش", 30),
                    ("status_change", "pending", "cancelled", "لغو به درخواست مشتری", 20),
                ],
            },
        ]

        def insert_shop_orders(shop_id: int, actor_id: int, actor_name: str, items: list[dict]) -> None:
            for item in items:
                created_at = _iso(now - timedelta(hours=item["created_offset_h"]))
                updated_at = _iso(now - timedelta(hours=item["updated_offset_h"]))
                blob = build_search_blob(item)
                cur = conn.execute(
                    """
                    INSERT INTO orders (
                        shop_id, order_code, customer_name, customer_phone,
                        device_brand, device_model, device_color, imei_last4, lock_hint,
                        issue_title, issue_description, search_blob, diagnostics_json,
                        status, priority, estimated_cost, paid_deposit, technician_name,
                        promised_at, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        shop_id, item["order_code"], item["customer_name"], item["customer_phone"],
                        item["device_brand"], item["device_model"], item["device_color"], item["imei_last4"], item["lock_hint"],
                        item["issue_title"], item["issue_description"], blob, json.dumps(item["diagnostics"], ensure_ascii=False),
                        item["status"], item["priority"], item["estimated_cost"], item["paid_deposit"], item["technician_name"],
                        item["promised_at"], created_at, updated_at,
                    ),
                )
                oid = int(cur.lastrowid)
                for ev_type, from_s, to_s, note, offset_h in item["events"]:
                    conn.execute(
                        """
                        INSERT INTO order_events (
                            order_id, shop_id, user_id, actor_name, event_type,
                            from_status, to_status, note, created_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            oid, shop_id, actor_id,
                            item["technician_name"] if ev_type != "created" else actor_name,
                            ev_type, from_s, to_s, note, _iso(now - timedelta(hours=offset_h)),
                        ),
                    )

        insert_shop_orders(shop_aryan_id, user_ids["aryan"], "امیرحسین رضایی", aryan_orders)
        insert_shop_orders(shop_pars_id, user_ids["pars"], "مهدی نوری", pars_orders)
        conn.commit()
    finally:
        conn.close()
