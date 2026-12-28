import os
import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from backend.app import db, main as app_main


class TenantIsolationAndWorkflowTests(unittest.TestCase):
    def setUp(self) -> None:
        self._td = tempfile.TemporaryDirectory(prefix="ms-test-")
        self.db_path = Path(self._td.name) / "test.db"
        os.environ["DB_PATH"] = str(self.db_path)
        db.init_and_seed(self.db_path, force_seed=True)
        app_main.rate_limiter._hits.clear()
        self.client = TestClient(app_main.app)

    def tearDown(self) -> None:
        os.environ.pop("DB_PATH", None)
        self._td.cleanup()

    def _login(self, username: str, password: str) -> str:
        res = self.client.post("/api/auth/login", json={"username": username, "password": password})
        self.assertEqual(res.status_code, 200, res.text)
        return res.json()["token"]

    def test_unauthenticated_blocked(self) -> None:
        self.assertEqual(self.client.get("/api/orders").status_code, 401)
        self.assertEqual(self.client.get("/api/orders/1").status_code, 401)
        self.assertEqual(self.client.patch("/api/orders/1/status", json={"status": "ready"}).status_code, 401)
        self.assertEqual(self.client.get("/api/auth/me").status_code, 401)

    def test_cross_tenant_list_search_detail_and_mutation_blocked(self) -> None:
        tok_aryan = self._login("aryan", "Aryan@1405")
        tok_pars = self._login("pars", "Pars@1405")

        h_aryan = {"Authorization": f"Bearer {tok_aryan}"}
        h_pars = {"Authorization": f"Bearer {tok_pars}"}

        aryan_list = self.client.get("/api/orders", headers=h_aryan).json()
        pars_list = self.client.get("/api/orders", headers=h_pars).json()

        aryan_ids = {o["id"] for o in aryan_list["orders"]}
        pars_ids = {o["id"] for o in pars_list["orders"]}

        self.assertEqual(len(aryan_ids), 10)
        self.assertEqual(len(pars_ids), 7)
        self.assertTrue(aryan_ids.isdisjoint(pars_ids))

        for needle in ["PR-1405-204", "09127003399", "7780", "بهرام شکیبا"]:
            res = self.client.get("/api/orders", params={"q": needle}, headers=h_aryan)
            self.assertEqual(res.status_code, 200)
            self.assertEqual(res.json()["total"], 0, f"Leak on query={needle}")

        pars_order_id = next(iter(pars_ids))
        self.assertEqual(self.client.get(f"/api/orders/{pars_order_id}", headers=h_aryan).status_code, 404)
        self.assertEqual(self.client.get(f"/api/orders/{pars_order_id}/sms-template", headers=h_aryan).status_code, 404)
        self.assertEqual(
            self.client.patch(f"/api/orders/{pars_order_id}/status", json={"status": "cancelled", "note": "hack"}, headers=h_aryan).status_code,
            404,
        )
        self.assertEqual(
            self.client.post(f"/api/orders/{pars_order_id}/notes", json={"note": "injected"}, headers=h_aryan).status_code,
            404,
        )

        still_ok = self.client.get(f"/api/orders/{pars_order_id}", headers=h_pars)
        self.assertEqual(still_ok.status_code, 200)
        self.assertNotEqual(still_ok.json()["order"]["status"], "cancelled")
        notes = [e["note"] for e in still_ok.json()["order"]["events"]]
        self.assertNotIn("injected", notes)

    def test_persian_digit_and_arabic_char_normalization(self) -> None:
        tok = self._login("aryan", "Aryan@1405")
        h = {"Authorization": f"Bearer {tok}"}

        res_fa = self.client.get("/api/orders", params={"q": "۱۰۱"}, headers=h)
        self.assertEqual(res_fa.status_code, 200)
        self.assertTrue(any(o["order_code"] == "AR-1405-101" for o in res_fa.json()["orders"]))

        for q_term in ["ايفون ۱۳", "آیفون ۱۳", "سامسونگ", "شیائومی"]:
            res_ar = self.client.get("/api/orders", params={"q": q_term}, headers=h)
            self.assertEqual(res_ar.status_code, 200)
            self.assertGreaterEqual(res_ar.json()["total"], 1, f"Failed bilingual query: {q_term}")

    def test_favicon_and_security_headers(self) -> None:
        fav = self.client.get("/favicon.ico")
        self.assertEqual(fav.status_code, 200)
        self.assertIn("svg", fav.headers.get("content-type", ""))
        idx = self.client.get("/login")
        self.assertEqual(idx.status_code, 200)
        self.assertIn("style-src 'self'", idx.headers.get("content-security-policy", ""))
        self.assertEqual(idx.headers.get("x-frame-options"), "DENY")

    def test_forged_shop_id_ignored_on_create(self) -> None:
        tok_aryan = self._login("aryan", "Aryan@1405")
        h_aryan = {"Authorization": f"Bearer {tok_aryan}"}
        res = self.client.post(
            "/api/orders",
            headers=h_aryan,
            json={
                "shop_id": 999,
                "customer_name": "تست ایزوله",
                "customer_phone": "09150001122",
                "device_brand": "Apple",
                "device_model": "iPhone 15",
                "issue_title": "تست تعویض باتری",
                "estimated_cost": 2500000,
            },
        )
        self.assertEqual(res.status_code, 201, res.text)
        self.assertEqual(res.json()["shop_id"], 1)
        self.assertTrue(res.json()["order_code"].startswith("AR-"))

    def test_status_change_and_cancel_note_requirement(self) -> None:
        tok_aryan = self._login("aryan", "Aryan@1405")
        h = {"Authorization": f"Bearer {tok_aryan}"}
        order = self.client.get("/api/orders", params={"q": "AR-1405-105"}, headers=h).json()["orders"][0]
        oid = order["id"]

        bad = self.client.patch(f"/api/orders/{oid}/status", json={"status": "cancelled", "note": ""}, headers=h)
        self.assertEqual(bad.status_code, 422)

        good = self.client.patch(f"/api/orders/{oid}/status", json={"status": "diagnosing", "note": "باز شدن دستگاه"}, headers=h)
        self.assertEqual(good.status_code, 200)
        self.assertEqual(good.json()["order"]["status"], "diagnosing")
        self.assertEqual(good.json()["order"]["events"][-1]["note"], "باز شدن دستگاه")

        sms = self.client.get(f"/api/orders/{oid}/sms-template", headers=h)
        self.assertEqual(sms.status_code, 200)
        self.assertIn("AR-1405-105", sms.json()["message"])

    def test_rate_limit_and_logout_invalidation(self) -> None:
        for _ in range(8):
            r = self.client.post("/api/auth/login", json={"username": "aryan", "password": "wrong"})
            self.assertEqual(r.status_code, 401)
        blocked = self.client.post("/api/auth/login", json={"username": "aryan", "password": "wrong"})
        self.assertEqual(blocked.status_code, 429)

        tok_pars = self._login("pars", "Pars@1405")
        h = {"Authorization": f"Bearer {tok_pars}"}
        self.assertEqual(self.client.get("/api/auth/me", headers=h).status_code, 200)
        self.assertEqual(self.client.post("/api/auth/logout", headers=h).status_code, 200)
        self.assertEqual(self.client.get("/api/auth/me", headers=h).status_code, 401)

    def test_cross_origin_cookie_mutation_blocked(self) -> None:
        c = TestClient(app_main.app)
        r = c.post("/api/auth/login", json={"username": "aryan", "password": "Aryan@1405"})
        self.assertEqual(r.status_code, 200)
        evil = c.patch(
            "/api/orders/1/status",
            json={"status": "ready"},
            headers={"Origin": "https://evil.example"},
        )
        self.assertEqual(evil.status_code, 403)


if __name__ == "__main__":
    unittest.main()
