import json
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

from starlette.requests import Request

from backend.app import main as api
from shared.python_core.core import build_web_map_html


def request():
    return Request({"type": "http", "path": "/", "method": "GET", "query_string": b"",
                    "headers": [(b"x-doo-user-id", b"member"), (b"x-doo-user-email", b"user@example.org")]})


class WebStabilityTests(unittest.TestCase):
    def test_personal_routes_require_session(self):
        for endpoint in [api.get_user_bookmark, api.delete_history_all, api.get_history,
                         api.get_billing_status, api.get_home_state]:
            with self.subTest(endpoint=endpoint), self.assertRaises(api.HTTPException) as err:
                endpoint(request())
            self.assertEqual(err.exception.status_code, 401)
        self.assertEqual(api._request_identity_with_created_at(request()), ("", "", ""))

    def test_shared_map_does_not_read_or_change_private_state(self):
        job = {"user_id": "owner", "user_email": "user@example.org", "shared_viewer_state": {"zoom": 4}}
        with patch.object(api, "_request_identity_with_created_at", return_value=("other", "user@example.org", "")), \
             patch.object(api, "_load_job", return_value=job), patch.object(api, "_save_json") as save, \
             patch.object(api, "_viewer_state_supabase_fetch") as fetch:
            self.assertEqual(json.loads(api.get_viewer_state("job", request()).body), {"zoom": 4})
            fetch.assert_not_called()
            with self.assertRaises(api.HTTPException) as err:
                api.save_viewer_state("job", request(), {"zoom": 8})
            self.assertEqual(err.exception.status_code, 403)
            with self.assertRaises(api.HTTPException) as err:
                api.download_txt("job", request())
            self.assertEqual(err.exception.status_code, 404)
            save.assert_not_called()

    def test_owner_can_save(self):
        with patch.object(api, "_request_identity_with_created_at", return_value=("owner", "", "")), \
             patch.object(api, "_load_job", return_value={"user_id": "owner", "job_id": "job"}), \
             patch.object(api, "_job_owner_billing_status", return_value={"billing_enabled": False}), \
             patch.object(api, "_viewer_state_supabase_upsert"), patch.object(api, "_save_json") as save:
            self.assertTrue(api.save_viewer_state("job", request(), {"zoom": 8})["ok"])
            self.assertTrue(save.called)

    def test_atomic_save_preserves_previous_document_on_error(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "한글.json"
            api._save_json(target, {"한글": 1})
            with self.assertRaises(TypeError):
                api._save_json(target, {"bad": object()})
            self.assertEqual(api._load_json(target, {}), {"한글": 1})
            self.assertEqual(list(Path(tmp).iterdir()), [target])

    def test_one_remaining_conversion_is_used_once(self):
        payload = api.ClientConvertPayload(filename="한글.kml", project_name="한글", mode="linestring",
                                           result_count=1, text_output="경로", results=[{}], map_payload={"mode": "linestring"})

        def status(*args, **kwargs):
            return {"billing_enabled": True, "monthly_kml_limit": 1,
                    "monthly_kml_used": api._usage_month_count("member", api._current_month_key())}

        def convert(_):
            try:
                return api.convert_kml(request(), payload)["ok"]
            except api.HTTPException as exc:
                self.assertEqual(exc.status_code, 402)
                return False

        with tempfile.TemporaryDirectory() as tmp, \
             patch.object(api, "PAYMENT_USAGE_DIR", Path(tmp)), patch.object(api, "JOBS_DIR", Path(tmp)), \
             patch.object(api, "_request_identity_with_created_at", return_value=("member", "", "")), \
             patch.object(api, "_billing_status_for_user", side_effect=status), \
             patch.object(api, "_job_payload_supabase_store", return_value=("", "")), \
             patch.object(api, "_record_user_history"), patch.object(api, "_build_map_layer_catalog", return_value=[]), \
             patch.object(api, "_external_base_url", return_value="https://example.org"), \
             ThreadPoolExecutor(max_workers=8) as pool:
            self.assertEqual(sum(pool.map(convert, range(8))), 1)
            self.assertEqual(status()["monthly_kml_used"], 1)

    def test_map_text_round_trip(self):
        with tempfile.TemporaryDirectory() as tmp:
            template = Path(tmp) / "template.html"
            template.write_text("__PAYLOAD_JSON__", encoding="utf-8")
            data = {"title": "한글 <지도> & 경로"}
            result = build_web_map_html(data, str(template))
            self.assertNotIn("<", result)
            self.assertEqual(json.loads(result), data)
