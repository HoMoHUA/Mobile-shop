from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import threading
import time
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone

IRAN_TZ = timezone(timedelta(hours=3, minutes=30))

STATUS_ORDER = [
    "pending",
    "diagnosing",
    "waiting_parts",
    "repairing",
    "ready",
    "delivered",
    "cancelled",
]

STATUS_META: dict[str, dict] = {
    "pending": {
        "key": "pending",
        "label": "در انتظار بررسی",
        "short": "در انتظار",
        "tone": "slate",
        "step": 1,
        "next": ["diagnosing", "waiting_parts", "repairing", "cancelled"],
        "requires_note": False,
    },
    "diagnosing": {
        "key": "diagnosing",
        "label": "در حال عیب یابی",
        "short": "عیب یابی",
        "tone": "info",
        "step": 2,
        "next": ["waiting_parts", "repairing", "ready", "cancelled"],
        "requires_note": False,
    },
    "waiting_parts": {
        "key": "waiting_parts",
        "label": "منتظر قطعه",
        "short": "منتظر قطعه",
        "tone": "warn",
        "step": 3,
        "next": ["repairing", "diagnosing", "cancelled"],
        "requires_note": False,
    },
    "repairing": {
        "key": "repairing",
        "label": "در حال تعمیر",
        "short": "در حال تعمیر",
        "tone": "accent",
        "step": 4,
        "next": ["ready", "waiting_parts", "cancelled"],
        "requires_note": False,
    },
    "ready": {
        "key": "ready",
        "label": "آماده تحویل",
        "short": "آماده تحویل",
        "tone": "ok",
        "step": 5,
        "next": ["delivered", "repairing", "cancelled"],
        "requires_note": False,
    },
    "delivered": {
        "key": "delivered",
        "label": "تحویل داده شده",
        "short": "تحویل شد",
        "tone": "done",
        "step": 6,
        "next": ["diagnosing"],
        "requires_note": True,
    },
    "cancelled": {
        "key": "cancelled",
        "label": "لغو شده",
        "short": "لغو شده",
        "tone": "danger",
        "step": 0,
        "next": ["pending", "diagnosing"],
        "requires_note": True,
    },
}

PRIORITY_META: dict[str, dict] = {
    "normal": {"key": "normal", "label": "عادی"},
    "urgent": {"key": "urgent", "label": "فوری"},
    "express": {"key": "express", "label": "اکسپرس (تحویل امروز)"},
}

DIAGNOSTIC_KEYS: dict[str, str] = {
    "screen": "صفحه نمایش",
    "touch": "تاچ",
    "battery": "باتری",
    "charging": "سوکت شارژ",
    "camera": "دوربین",
    "speaker": "اسپیکر و میکروفون",
    "biometric": "FaceID / اثر انگشت",
    "water": "نشانه آب خوردگی",
}

_DIGIT_MAP = str.maketrans(
    "۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩",
    "01234567890123456789",
)
_CHAR_MAP = str.maketrans(
    {
        "ي": "ی",
        "ى": "ی",
        "ك": "ک",
        "ة": "ه",
        "ۀ": "ه",
        "أ": "ا",
        "إ": "ا",
        "آ": "ا",
        "ؤ": "و",
        "ئ": "ی",
        "\u200c": " ",
        "\u200f": "",
        "\u200e": "",
        "\u0640": "",
    }
)


def normalize_text(value: str | None) -> str:
    if not value:
        return ""
    s = value.translate(_DIGIT_MAP).translate(_CHAR_MAP).lower()
    s = re.sub(r"\s+", " ", s).strip()
    return s


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    n, r, p = 16384, 8, 1
    digest = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=n, r=r, p=p, dklen=32)
    return f"scrypt${n}${r}${p}${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        scheme, n_s, r_s, p_s, salt_hex, hash_hex = stored.split("$")
        if scheme != "scrypt":
            return False
        digest = hashlib.scrypt(
            password.encode("utf-8"),
            salt=bytes.fromhex(salt_hex),
            n=int(n_s),
            r=int(r_s),
            p=int(p_s),
            dklen=len(bytes.fromhex(hash_hex)),
        )
        return hmac.compare_digest(digest.hex(), hash_hex)
    except Exception:
        return False


def generate_session_token() -> str:
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def gregorian_to_jalali(gy: int, gm: int, gd: int) -> tuple[int, int, int]:
    g_d_m = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334]
    if gy > 1600:
        jy = 979
        gy -= 1600
    else:
        jy = 0
        gy -= 621
    gy2 = gy + 1 if gm > 2 else gy
    days = (
        (365 * gy)
        + ((gy2 + 3) // 4)
        - ((gy2 + 99) // 100)
        + ((gy2 + 399) // 400)
        - 80
        + gd
        + g_d_m[gm - 1]
    )
    jy += 33 * (days // 12053)
    days %= 12053
    jy += 4 * (days // 1461)
    days %= 1461
    if days > 365:
        jy += (days - 1) // 365
        days = (days - 1) % 365
    if days < 186:
        jm = 1 + (days // 31)
        jd = 1 + (days % 31)
    else:
        jm = 7 + ((days - 186) // 30)
        jd = 1 + ((days - 186) % 30)
    return jy, jm, jd


_JALALI_MONTHS = [
    "",
    "فروردین",
    "اردیبهشت",
    "خرداد",
    "تیر",
    "مرداد",
    "شهریور",
    "مهر",
    "آبان",
    "آذر",
    "دی",
    "بهمن",
    "اسفند",
]


def format_jalali_datetime(iso_str: str | None) -> str:
    if not iso_str:
        return "—"
    try:
        dt = datetime.fromisoformat(iso_str.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        local_dt = dt.astimezone(IRAN_TZ)
        jy, jm, jd = gregorian_to_jalali(local_dt.year, local_dt.month, local_dt.day)
        return f"{jd} {_JALALI_MONTHS[jm]} {jy} - {local_dt.strftime('%H:%M')}"
    except Exception:
        return iso_str


def format_jalali_short(iso_str: str | None) -> str:
    if not iso_str:
        return "—"
    try:
        dt = datetime.fromisoformat(iso_str.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        local_dt = dt.astimezone(IRAN_TZ)
        _, jm, jd = gregorian_to_jalali(local_dt.year, local_dt.month, local_dt.day)
        return f"{jd} {_JALALI_MONTHS[jm]}، {local_dt.strftime('%H:%M')}"
    except Exception:
        return iso_str


def compute_sla(status: str, promised_at: str | None, now: datetime | None = None) -> dict:
    if status in ("delivered", "cancelled"):
        return {"state": "closed", "label": "بسته شده", "hours_left": None}
    if not promised_at:
        return {"state": "normal", "label": "بدون سررسید", "hours_left": None}
    try:
        due = datetime.fromisoformat(promised_at.replace("Z", "+00:00"))
        if due.tzinfo is None:
            due = due.replace(tzinfo=timezone.utc)
        cur = now or datetime.now(timezone.utc)
        diff_hours = (due - cur).total_seconds() / 3600.0
        if diff_hours < 0:
            overdue_h = max(1, int(round(abs(diff_hours))))
            if overdue_h >= 24:
                return {"state": "overdue", "label": f"{overdue_h // 24} روز تاخیر", "hours_left": round(diff_hours, 1)}
            return {"state": "overdue", "label": f"{overdue_h} ساعت تاخیر", "hours_left": round(diff_hours, 1)}
        if diff_hours <= 6:
            return {"state": "due_soon", "label": f"{max(1, int(round(diff_hours)))} ساعت مانده", "hours_left": round(diff_hours, 1)}
        if diff_hours < 24:
            return {"state": "on_track", "label": f"{int(round(diff_hours))} ساعت مانده", "hours_left": round(diff_hours, 1)}
        days = int(round(diff_hours / 24))
        return {"state": "on_track", "label": f"{days} روز مانده", "hours_left": round(diff_hours, 1)}
    except Exception:
        return {"state": "normal", "label": "نامشخص", "hours_left": None}


class LoginRateLimiter:
    def __init__(self, max_attempts: int = 8, window_seconds: int = 300):
        self.max_attempts = max_attempts
        self.window_seconds = window_seconds
        self._hits: dict[tuple[str, str], deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def _prune(self, dq: deque[float], now: float) -> None:
        cutoff = now - self.window_seconds
        while dq and dq[0] <= cutoff:
            dq.popleft()

    def is_blocked(self, ip: str, username: str) -> bool:
        key = (ip, username.lower())
        now = time.monotonic()
        with self._lock:
            dq = self._hits.get(key)
            if not dq:
                return False
            self._prune(dq, now)
            return len(dq) >= self.max_attempts

    def record_failure(self, ip: str, username: str) -> None:
        key = (ip, username.lower())
        now = time.monotonic()
        with self._lock:
            dq = self._hits[key]
            self._prune(dq, now)
            dq.append(now)

    def reset(self, ip: str, username: str) -> None:
        key = (ip, username.lower())
        with self._lock:
            self._hits.pop(key, None)
