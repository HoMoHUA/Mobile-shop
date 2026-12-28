from __future__ import annotations

import json
import os
import re
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Literal
from urllib.parse import urlparse

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response, status
from fastapi.responses import HTMLResponse, Response as RawResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import db
from .security import (
    DIAGNOSTIC_KEYS,
    PRIORITY_META,
    STATUS_META,
    STATUS_ORDER,
    LoginRateLimiter,
    compute_sla,
    format_jalali_datetime,
    format_jalali_short,
    generate_session_token,
    hash_token,
    normalize_text,
    verify_password,
)

ROOT_DIR = Path(__file__).resolve().parents[2]
FRONTEND_DIR = ROOT_DIR / "frontend"
SESSION_COOKIE = "ms_session"
SESSION_TTL_HOURS = 48

BASE_PATH = os.environ.get("APP_BASE_PATH", "").rstrip("/")
if BASE_PATH and not BASE_PATH.startswith("/"):
    BASE_PATH = "/" + BASE_PATH

rate_limiter = LoginRateLimiter(max_attempts=8, window_seconds=300)


class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=64)
    password: str = Field(..., min_length=1, max_length=128)


class StatusUpdateRequest(BaseModel):
    status: Literal[
        "pending",
        "diagnosing",
        "waiting_parts",
        "repairing",
        "ready",
        "delivered",
        "cancelled",
    ]
    note: str = Field(default="", max_length=600)
    estimated_cost: int | None = Field(default=None, ge=0, le=500_000_000)


class NoteCreateRequest(BaseModel):
    note: str = Field(..., min_length=1, max_length=600)
    estimated_cost: int | None = Field(default=None, ge=0, le=500_000_000)
    paid_deposit: int | None = Field(default=None, ge=0, le=500_000_000)


class OrderCreateRequest(BaseModel):
    customer_name: str = Field(..., min_length=2, max_length=100)
    customer_phone: str = Field(..., min_length=7, max_length=20)
    device_brand: str = Field(..., min_length=1, max_length=50)
    device_model: str = Field(..., min_length=1, max_length=80)
    device_color: str = Field(default="", max_length=40)
    imei_last4: str = Field(default="", max_length=4)
    lock_hint: str = Field(default="", max_length=60)
    issue_title: str = Field(..., min_length=3, max_length=120)
    issue_description: str = Field(default="", max_length=800)
    priority: Literal["normal", "urgent", "express"] = "normal"
    estimated_cost: int = Field(default=0, ge=0, le=500_000_000)
    paid_deposit: int = Field(default=0, ge=0, le=500_000_000)
    promised_hours: int | None = Field(default=24, ge=1, le=720)
    diagnostics: dict[str, Literal["ok", "warn", "fault", "broken", "check"]] = Field(default_factory=dict)


def _client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for")
    if fwd:
        return fwd.split(",")[0].strip()
    real = request.headers.get("x-real-ip")
    if real:
        return real.strip()
    return request.client.host if request.client else "unknown"


def _is_https(request: Request) -> bool:
    proto = request.headers.get("x-forwarded-proto", "")
    if proto:
        return proto.split(",")[0].strip().lower() == "https"
    return request.url.scheme == "https"


def _extract_token(request: Request) -> tuple[str | None, bool]:
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        return auth[7:].strip(), False
    cookie_tok = request.cookies.get(SESSION_COOKIE)
    if cookie_tok:
        return cookie_tok, True
    return None, False


def _enforce_same_origin(request: Request) -> None:
    origin = request.headers.get("origin")
    if not origin:
        return
    req_host = request.headers.get("x-forwarded-host") or request.headers.get("host") or ""
    parsed = urlparse(origin)
    if not parsed.netloc or parsed.netloc.lower() != req_host.lower():
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="مبدا درخواست مجاز نیست")


def get_current_user(request: Request) -> dict[str, Any]:
    token, via_cookie = _extract_token(request)
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="ابتدا وارد حساب خود شوید")

    if via_cookie and request.method in ("POST", "PATCH", "PUT", "DELETE"):
        _enforce_same_origin(request)

    conn = db.connect()
    try:
        tok_hash = hash_token(token)
        row = conn.execute(
            """
            SELECT u.id, u.shop_id, u.username, u.full_name, u.role,
                   s.name AS shop_name, s.slug AS shop_slug, s.city AS shop_city,
                   s.address AS shop_address, s.phone AS shop_phone,
                   ses.expires_at
            FROM sessions ses
            JOIN users u ON u.id = ses.user_id
            JOIN shops s ON s.id = ses.shop_id AND s.id = u.shop_id
            WHERE ses.token_hash = ?
            """,
            (tok_hash,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="نشست نامعتبر است")
        expires = datetime.fromisoformat(row["expires_at"].replace("Z", "+00:00"))
        if expires <= datetime.now(timezone.utc):
            conn.execute("DELETE FROM sessions WHERE token_hash = ?", (tok_hash,))
            conn.commit()
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="نشست منقضی شده است")
        return dict(row)
    finally:
        conn.close()


def _serialize_order(row: Any, include_events: list[dict] | None = None) -> dict[str, Any]:
    d = dict(row)
    st = d["status"]
    meta = STATUS_META.get(st, STATUS_META["pending"])
    try:
        diag = json.loads(d.get("diagnostics_json") or "{}")
    except Exception:
        diag = {}
    sla = compute_sla(st, d.get("promised_at"))
    balance = max(0, int(d.get("estimated_cost") or 0) - int(d.get("paid_deposit") or 0))
    payload = {
        "id": d["id"],
        "shop_id": d["shop_id"],
        "order_code": d["order_code"],
        "customer_name": d["customer_name"],
        "customer_phone": d["customer_phone"],
        "device_brand": d["device_brand"],
        "device_model": d["device_model"],
        "device_color": d.get("device_color", ""),
        "imei_last4": d.get("imei_last4", ""),
        "lock_hint": d.get("lock_hint", ""),
        "issue_title": d["issue_title"],
        "issue_description": d.get("issue_description", ""),
        "diagnostics": diag,
        "status": st,
        "status_label": meta["label"],
        "status_short": meta["short"],
        "status_tone": meta["tone"],
        "status_step": meta["step"],
        "allowed_next": meta["next"],
        "priority": d.get("priority", "normal"),
        "priority_label": PRIORITY_META.get(d.get("priority", "normal"), PRIORITY_META["normal"])["label"],
        "estimated_cost": int(d.get("estimated_cost") or 0),
        "paid_deposit": int(d.get("paid_deposit") or 0),
        "balance_due": balance,
        "technician_name": d.get("technician_name", ""),
        "promised_at": d.get("promised_at"),
        "promised_jalali": format_jalali_short(d.get("promised_at")),
        "created_at": d["created_at"],
        "created_jalali": format_jalali_datetime(d["created_at"]),
        "updated_at": d["updated_at"],
        "updated_jalali": format_jalali_short(d["updated_at"]),
        "sla": sla,
    }
    if include_events is not None:
        payload["events"] = include_events
    return payload


def _serialize_event(row: Any) -> dict[str, Any]:
    d = dict(row)
    from_meta = STATUS_META.get(d["from_status"]) if d.get("from_status") else None
    to_meta = STATUS_META.get(d["to_status"]) if d.get("to_status") else None
    return {
        "id": d["id"],
        "event_type": d["event_type"],
        "actor_name": d["actor_name"],
        "from_status": d.get("from_status"),
        "from_label": from_meta["label"] if from_meta else None,
        "to_status": d.get("to_status"),
        "to_label": to_meta["label"] if to_meta else None,
        "note": d.get("note", ""),
        "created_at": d["created_at"],
        "created_jalali": format_jalali_datetime(d["created_at"]),
    }


def _build_sms_text(order: dict[str, Any], shop_name: str, shop_phone: str) -> str:
    code = order["order_code"]
    name = order["customer_name"]
    dev = f"{order['device_brand']} {order['device_model']}".strip()
    cost = f"{order['estimated_cost']:,}".replace(",", "٬")
    bal = f"{order['balance_due']:,}".replace(",", "٬")
    st = order["status"]

    if st == "ready":
        return (
            f"{name} عزیز، سفارش {code} ({dev}) آماده تحویل است.\n"
            f"مبلغ باقی مانده: {bal} تومان\n"
            f"{shop_name} | {shop_phone}"
        )
    if st == "waiting_parts":
        return (
            f"{name} عزیز، سفارش {code} ({dev}) در مرحله تامین قطعه است و به محض دریافت، تعمیر ادامه می یابد.\n"
            f"{shop_name} | {shop_phone}"
        )
    if st == "repairing":
        return (
            f"{name} عزیز، سفارش {code} ({dev}) در حال تعمیر توسط تکنسین است.\n"
            f"هزینه برآوردی: {cost} تومان\n"
            f"{shop_name} | {shop_phone}"
        )
    if st == "diagnosing":
        return (
            f"{name} عزیز، سفارش {code} ({dev}) در حال عیب یابی تخصصی است. نتیجه بررسی به شما اطلاع داده می شود.\n"
            f"{shop_name} | {shop_phone}"
        )
    if st == "delivered":
        return (
            f"{name} عزیز، سفارش {code} ({dev}) تحویل داده شد. از اعتماد شما سپاس گزاریم.\n"
            f"{shop_name} | {shop_phone}"
        )
    if st == "cancelled":
        return (
            f"{name} عزیز، سفارش {code} ({dev}) لغو شد. برای دریافت دستگاه می توانید مراجعه کنید.\n"
            f"{shop_name} | {shop_phone}"
        )
    return (
        f"{name} عزیز، سفارش {code} ({dev}) با موفقیت در {shop_name} ثبت شد.\n"
        f"هزینه برآوردی اولیه: {cost} تومان\n"
        f"پشتیبانی: {shop_phone}"
    )


def _render_index() -> str:
    html = (FRONTEND_DIR / "index.html").read_text(encoding="utf-8")
    return html.replace("__APP_BASE__", BASE_PATH)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    db.init_and_seed()
    yield


app = FastAPI(title="Mobile Shop Repair Panel", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "same-origin"
    response.headers["X-Robots-Tag"] = "noindex, nofollow"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; "
        "script-src 'self'; "
        "style-src 'self'; "
        "img-src 'self' data:; "
        "font-src 'self' data:; "
        "connect-src 'self'; "
        "form-action 'self'; "
        "base-uri 'self'; "
        "frame-ancestors 'none'"
    )
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/favicon.ico")
def favicon():
    svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'
        '<rect width="64" height="64" rx="16" fill="#2f33e6"/>'
        '<rect x="20" y="11" width="24" height="42" rx="5" fill="none" stroke="#fff" stroke-width="4"/>'
        '<circle cx="32" cy="46" r="2.4" fill="#fff"/></svg>'
    )
    return RawResponse(content=svg, media_type="image/svg+xml", headers={"Cache-Control": "public, max-age=86400"})


@app.get("/api/health")
def health():
    conn = db.connect()
    try:
        conn.execute("SELECT 1").fetchone()
    finally:
        conn.close()
    return {"ok": True, "service": "mobile-shop", "base_path": BASE_PATH or "/"}


@app.post("/api/auth/login")
def login(payload: LoginRequest, request: Request, response: Response):
    ip = _client_ip(request)
    uname = payload.username.strip().lower()
    if rate_limiter.is_blocked(ip, uname):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="تعداد تلاش های ناموفق زیاد است؛ لطفاً چند دقیقه دیگر دوباره امتحان کنید",
        )

    conn = db.connect()
    try:
        user = conn.execute(
            """
            SELECT u.id, u.shop_id, u.username, u.password_hash, u.full_name, u.role,
                   s.name AS shop_name, s.slug AS shop_slug, s.city AS shop_city,
                   s.address AS shop_address, s.phone AS shop_phone
            FROM users u
            JOIN shops s ON s.id = u.shop_id
            WHERE lower(u.username) = ?
            """,
            (uname,),
        ).fetchone()
        if not user or not verify_password(payload.password, user["password_hash"]):
            rate_limiter.record_failure(ip, uname)
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="نام کاربری یا رمز عبور اشتباه است",
            )

        rate_limiter.reset(ip, uname)
        token = generate_session_token()
        now = datetime.now(timezone.utc)
        expires = now + timedelta(hours=SESSION_TTL_HOURS)
        conn.execute(
            "INSERT INTO sessions (token_hash, user_id, shop_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?, ?)",
            (
                hash_token(token),
                user["id"],
                user["shop_id"],
                now.isoformat(timespec="seconds"),
                expires.isoformat(timespec="seconds"),
                (request.headers.get("user-agent") or "")[:200],
            ),
        )
        conn.execute("DELETE FROM sessions WHERE expires_at <= ?", (now.isoformat(timespec="seconds"),))
        conn.commit()

        response.set_cookie(
            key=SESSION_COOKIE,
            value=token,
            httponly=True,
            samesite="lax",
            secure=_is_https(request),
            max_age=SESSION_TTL_HOURS * 3600,
            path=(BASE_PATH + "/") if BASE_PATH else "/",
        )
        return {
            "user": {
                "id": user["id"],
                "username": user["username"],
                "full_name": user["full_name"],
                "role": user["role"],
                "role_label": "مدیر تعمیرگاه" if user["role"] == "owner" else "تکنسین",
            },
            "shop": {
                "id": user["shop_id"],
                "slug": user["shop_slug"],
                "name": user["shop_name"],
                "city": user["shop_city"],
                "address": user["shop_address"],
                "phone": user["shop_phone"],
            },
            "token": token,
        }
    finally:
        conn.close()


@app.post("/api/auth/logout")
def logout(request: Request, response: Response):
    token, _ = _extract_token(request)
    if token:
        conn = db.connect()
        try:
            conn.execute("DELETE FROM sessions WHERE token_hash = ?", (hash_token(token),))
            conn.commit()
        finally:
            conn.close()
    response.delete_cookie(key=SESSION_COOKIE, path=(BASE_PATH + "/") if BASE_PATH else "/")
    return {"ok": True}


@app.get("/api/auth/me")
def me(user: dict[str, Any] = Depends(get_current_user)):
    return {
        "user": {
            "id": user["id"],
            "username": user["username"],
            "full_name": user["full_name"],
            "role": user["role"],
            "role_label": "مدیر تعمیرگاه" if user["role"] == "owner" else "تکنسین",
        },
        "shop": {
            "id": user["shop_id"],
            "slug": user["shop_slug"],
            "name": user["shop_name"],
            "city": user["shop_city"],
            "address": user["shop_address"],
            "phone": user["shop_phone"],
        },
        "meta": {
            "statuses": [STATUS_META[k] for k in STATUS_ORDER],
            "priorities": list(PRIORITY_META.values()),
            "diagnostics": DIAGNOSTIC_KEYS,
        },
    }


@app.get("/api/orders")
def list_orders(
    q: str = Query(default="", max_length=120),
    status_filter: str = Query(default="all", alias="status", max_length=32),
    sla_filter: str = Query(default="all", alias="sla", max_length=24),
    sort: str = Query(default="updated_desc", max_length=24),
    user: dict[str, Any] = Depends(get_current_user),
):
    shop_id = int(user["shop_id"])
    norm_q = normalize_text(q)

    conn = db.connect()
    try:
        all_rows = conn.execute(
            "SELECT * FROM orders WHERE shop_id = ? ORDER BY updated_at DESC",
            (shop_id,),
        ).fetchall()
    finally:
        conn.close()

    counts = {k: 0 for k in STATUS_ORDER}
    counts["all"] = len(all_rows)
    sla_summary = {"overdue": 0, "due_soon": 0, "active": 0, "revenue_ready": 0}
    serialized_all = []
    for row in all_rows:
        counts[row["status"]] = counts.get(row["status"], 0) + 1
        item = _serialize_order(row)
        item["_blob"] = row["search_blob"]
        if item["status"] not in ("delivered", "cancelled"):
            sla_summary["active"] += 1
        if item["sla"]["state"] == "overdue":
            sla_summary["overdue"] += 1
        elif item["sla"]["state"] == "due_soon":
            sla_summary["due_soon"] += 1
        if item["status"] == "ready":
            sla_summary["revenue_ready"] += item["balance_due"]
        serialized_all.append(item)

    filtered = []
    for item in serialized_all:
        if status_filter and status_filter != "all" and item["status"] != status_filter:
            continue
        if sla_filter == "attention" and item["sla"]["state"] not in ("overdue", "due_soon"):
            continue
        if sla_filter == "overdue" and item["sla"]["state"] != "overdue":
            continue
        if norm_q:
            tokens = norm_q.split(" ")
            blob = item["_blob"]
            if not all(tok in blob for tok in tokens):
                continue
        filtered.append({k: v for k, v in item.items() if k != "_blob"})

    if sort == "promised_asc":
        filtered.sort(key=lambda x: (x["promised_at"] is None, x["promised_at"] or "9999"))
    elif sort == "cost_desc":
        filtered.sort(key=lambda x: x["estimated_cost"], reverse=True)
    elif sort == "created_desc":
        filtered.sort(key=lambda x: x["created_at"], reverse=True)
    else:
        filtered.sort(key=lambda x: x["updated_at"], reverse=True)

    return {
        "orders": filtered,
        "total": len(filtered),
        "counts": counts,
        "sla_summary": sla_summary,
        "shop": {
            "id": user["shop_id"],
            "name": user["shop_name"],
            "city": user["shop_city"],
        },
        "meta": {
            "statuses": [STATUS_META[k] for k in STATUS_ORDER],
        },
    }


@app.post("/api/orders", status_code=status.HTTP_201_CREATED)
def create_order(payload: OrderCreateRequest, user: dict[str, Any] = Depends(get_current_user)):
    shop_id = int(user["shop_id"])
    now = datetime.now(timezone.utc)
    now_iso = now.isoformat(timespec="seconds")
    promised_iso = (now + timedelta(hours=payload.promised_hours)).isoformat(timespec="seconds") if payload.promised_hours else None

    trans = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789")
    clean_phone = payload.customer_phone.translate(trans).strip()
    clean_imei = re.sub(r"\D", "", payload.imei_last4.translate(trans))[:4]

    conn = db.connect()
    try:
        prefix = "AR" if user["shop_slug"] == "aryan" else ("PR" if user["shop_slug"] == "pars" else user["shop_slug"][:2].upper())
        seq_row = conn.execute("SELECT COUNT(*) FROM orders WHERE shop_id = ?", (shop_id,)).fetchone()
        next_num = (seq_row[0] or 0) + (101 if shop_id == 1 else 201)
        order_code = f"{prefix}-1405-{next_num}"
        while conn.execute("SELECT 1 FROM orders WHERE order_code = ?", (order_code,)).fetchone():
            next_num += 1
            order_code = f"{prefix}-1405-{next_num}"

        row_dict = {
            "order_code": order_code,
            "customer_name": payload.customer_name.strip(),
            "customer_phone": clean_phone,
            "device_brand": payload.device_brand.strip(),
            "device_model": payload.device_model.strip(),
            "imei_last4": clean_imei,
            "issue_title": payload.issue_title.strip(),
            "issue_description": payload.issue_description.strip(),
            "technician_name": user["full_name"],
        }
        blob = db.build_search_blob(row_dict)
        diag = {k: payload.diagnostics.get(k, "ok") for k in DIAGNOSTIC_KEYS}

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
                shop_id, order_code, row_dict["customer_name"], clean_phone,
                row_dict["device_brand"], row_dict["device_model"], payload.device_color.strip(),
                clean_imei, payload.lock_hint.strip(), row_dict["issue_title"], row_dict["issue_description"],
                blob, json.dumps(diag, ensure_ascii=False), "pending", payload.priority,
                payload.estimated_cost, payload.paid_deposit, user["full_name"],
                promised_iso, now_iso, now_iso,
            ),
        )
        oid = int(cur.lastrowid)
        conn.execute(
            """
            INSERT INTO order_events (
                order_id, shop_id, user_id, actor_name, event_type,
                from_status, to_status, note, created_at
            ) VALUES (?, ?, ?, ?, 'created', NULL, 'pending', ?, ?)
            """,
            (oid, shop_id, user["id"], user["full_name"], "ثبت پذیرش جدید در سیستم", now_iso),
        )
        conn.commit()
        order = conn.execute("SELECT * FROM orders WHERE id = ? AND shop_id = ?", (oid, shop_id)).fetchone()
        events = conn.execute(
            "SELECT * FROM order_events WHERE order_id = ? AND shop_id = ? ORDER BY created_at ASC, id ASC",
            (oid, shop_id),
        ).fetchall()
        return _serialize_order(order, [_serialize_event(e) for e in events])
    finally:
        conn.close()


@app.get("/api/orders/{order_id}")
def get_order(order_id: int, user: dict[str, Any] = Depends(get_current_user)):
    shop_id = int(user["shop_id"])
    conn = db.connect()
    try:
        order = conn.execute(
            "SELECT * FROM orders WHERE id = ? AND shop_id = ?",
            (order_id, shop_id),
        ).fetchone()
        if not order:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="سفارش پیدا نشد یا متعلق به تعمیرگاه شما نیست")
        events = conn.execute(
            "SELECT * FROM order_events WHERE order_id = ? AND shop_id = ? ORDER BY created_at ASC, id ASC",
            (order_id, shop_id),
        ).fetchall()
        return {
            "order": _serialize_order(order, [_serialize_event(e) for e in events]),
            "shop": {
                "id": user["shop_id"],
                "name": user["shop_name"],
                "city": user["shop_city"],
                "address": user["shop_address"],
                "phone": user["shop_phone"],
            },
            "meta": {
                "statuses": [STATUS_META[k] for k in STATUS_ORDER],
                "diagnostics": DIAGNOSTIC_KEYS,
            },
        }
    finally:
        conn.close()


@app.patch("/api/orders/{order_id}/status")
def update_order_status(
    order_id: int,
    payload: StatusUpdateRequest,
    user: dict[str, Any] = Depends(get_current_user),
):
    shop_id = int(user["shop_id"])
    new_status = payload.status
    note = payload.note.strip()

    conn = db.connect()
    try:
        order = conn.execute(
            "SELECT * FROM orders WHERE id = ? AND shop_id = ?",
            (order_id, shop_id),
        ).fetchone()
        if not order:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="سفارش پیدا نشد یا متعلق به تعمیرگاه شما نیست")

        old_status = order["status"]
        if old_status == new_status and payload.estimated_cost is None:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="وضعیت انتخاب شده با وضعیت فعلی یکسان است")

        if new_status != old_status and (new_status == "cancelled" or old_status in ("delivered", "cancelled")):
            if not note:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="برای لغو سفارش یا بازگشایی سفارش بسته شده، نوشتن توضیح الزامی است",
                )

        now_iso = datetime.now(timezone.utc).isoformat(timespec="seconds")
        new_cost = int(payload.estimated_cost) if payload.estimated_cost is not None else int(order["estimated_cost"])

        conn.execute(
            "UPDATE orders SET status = ?, estimated_cost = ?, updated_at = ? WHERE id = ? AND shop_id = ?",
            (new_status, new_cost, now_iso, order_id, shop_id),
        )
        default_note = f"تغییر وضعیت از «{STATUS_META[old_status]['label']}» به «{STATUS_META[new_status]['label']}»"
        conn.execute(
            """
            INSERT INTO order_events (
                order_id, shop_id, user_id, actor_name, event_type,
                from_status, to_status, note, created_at
            ) VALUES (?, ?, ?, ?, 'status_change', ?, ?, ?, ?)
            """,
            (order_id, shop_id, user["id"], user["full_name"], old_status, new_status, note or default_note, now_iso),
        )
        conn.commit()
        updated = conn.execute("SELECT * FROM orders WHERE id = ? AND shop_id = ?", (order_id, shop_id)).fetchone()
        events = conn.execute(
            "SELECT * FROM order_events WHERE order_id = ? AND shop_id = ? ORDER BY created_at ASC, id ASC",
            (order_id, shop_id),
        ).fetchall()
        return {"order": _serialize_order(updated, [_serialize_event(e) for e in events])}
    finally:
        conn.close()


@app.post("/api/orders/{order_id}/notes")
def add_order_note(
    order_id: int,
    payload: NoteCreateRequest,
    user: dict[str, Any] = Depends(get_current_user),
):
    shop_id = int(user["shop_id"])
    conn = db.connect()
    try:
        order = conn.execute(
            "SELECT * FROM orders WHERE id = ? AND shop_id = ?",
            (order_id, shop_id),
        ).fetchone()
        if not order:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="سفارش پیدا نشد یا متعلق به تعمیرگاه شما نیست")

        now_iso = datetime.now(timezone.utc).isoformat(timespec="seconds")
        new_cost = int(payload.estimated_cost) if payload.estimated_cost is not None else int(order["estimated_cost"])
        new_deposit = int(payload.paid_deposit) if payload.paid_deposit is not None else int(order["paid_deposit"])

        conn.execute(
            "UPDATE orders SET estimated_cost = ?, paid_deposit = ?, updated_at = ? WHERE id = ? AND shop_id = ?",
            (new_cost, new_deposit, now_iso, order_id, shop_id),
        )
        ev_type = "cost_update" if (payload.estimated_cost is not None or payload.paid_deposit is not None) else "note"
        conn.execute(
            """
            INSERT INTO order_events (
                order_id, shop_id, user_id, actor_name, event_type,
                from_status, to_status, note, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (order_id, shop_id, user["id"], user["full_name"], ev_type, order["status"], order["status"], payload.note.strip(), now_iso),
        )
        conn.commit()
        updated = conn.execute("SELECT * FROM orders WHERE id = ? AND shop_id = ?", (order_id, shop_id)).fetchone()
        events = conn.execute(
            "SELECT * FROM order_events WHERE order_id = ? AND shop_id = ? ORDER BY created_at ASC, id ASC",
            (order_id, shop_id),
        ).fetchall()
        return {"order": _serialize_order(updated, [_serialize_event(e) for e in events])}
    finally:
        conn.close()


@app.get("/api/orders/{order_id}/sms-template")
def get_sms_template(order_id: int, user: dict[str, Any] = Depends(get_current_user)):
    shop_id = int(user["shop_id"])
    conn = db.connect()
    try:
        order = conn.execute(
            "SELECT * FROM orders WHERE id = ? AND shop_id = ?",
            (order_id, shop_id),
        ).fetchone()
        if not order:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="سفارش پیدا نشد یا متعلق به تعمیرگاه شما نیست")
        ser = _serialize_order(order)
        return {
            "order_code": ser["order_code"],
            "customer_phone": ser["customer_phone"],
            "message": _build_sms_text(ser, user["shop_name"], user["shop_phone"]),
        }
    finally:
        conn.close()


app.mount("/assets", StaticFiles(directory=str(FRONTEND_DIR)), name="assets")


@app.get("/", response_class=HTMLResponse)
@app.get("/login", response_class=HTMLResponse)
@app.get("/orders/{order_id}", response_class=HTMLResponse)
def spa_routes(order_id: str | None = None):
    return HTMLResponse(_render_index(), headers={"Cache-Control": "no-cache"})
