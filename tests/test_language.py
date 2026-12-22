"""Tests for the English UI texts. Run with:  python -m unittest discover tests

They also fail when a new German text has no English counterpart in static/en.json yet.
"""
import ast
import csv
import io
import json
import os
import re
import unittest

from test_ip_ranges import NET, Base, ipam

with open(os.path.join(ipam.STATIC_DIR, "en.json"), encoding="utf-8") as _f:
    EN = json.load(_f)
PLACEHOLDER = re.compile(r"\{(\w+)\}")
PATTERNS = [re.compile(PLACEHOLDER.sub(".*?", re.sub(r"([.*+?^$()|\[\]\\])", r"\\\1", de)), re.S) for de in EN["server"]]


def server_texts():
    """All error and change log texts in app.py, with X in place of the inserted values."""
    with open(ipam.__file__, encoding="utf-8") as f:
        tree = ast.parse(f.read())

    def variants(n):
        if isinstance(n, ast.Constant):
            return [str(n.value)]
        if isinstance(n, ast.JoinedStr):
            out = [""]
            for v in n.values:
                out = [a + b for a in out for b in variants(v)]
            return out
        if isinstance(n, ast.FormattedValue):
            return variants(n.value)
        if isinstance(n, ast.IfExp):
            return variants(n.body) + variants(n.orelse)
        if isinstance(n, ast.BinOp):
            return [a + b for a in variants(n.left) for b in variants(n.right)]
        return ["X"]

    for n in ast.walk(tree):
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id in ("ApiError", "log"):
            arg = n.args[0 if n.func.id == "ApiError" else 3]
            for text in variants(arg):
                if text.strip("X: ") and text != "X":
                    yield n.lineno, text


class Catalogue(unittest.TestCase):
    def test_placeholders_match(self):
        for part in ("ui", "server"):
            for de, en in EN[part].items():
                self.assertEqual(sorted(PLACEHOLDER.findall(de)), sorted(PLACEHOLDER.findall(en)), de)

    def test_every_ui_text_is_translated(self):
        with open(os.path.join(ipam.STATIC_DIR, "app.js"), encoding="utf-8") as f:
            js = f.read()
        calls = re.findall(r"""\btr\((?:[^'"`(){}]*\? )?(?:'([^']*)'|"([^"]*)")(?: : '([^']*)')?""", js)
        keys = {k for c in calls for k in c if k}
        self.assertGreater(len(keys), 250)
        labels = [*ipam.STATUSES.values(), *ipam.RANGE_COLORS.values(), *(c[0] for c in ipam.EXPORT_COLS)]
        same = {"DHCP", "Offline", "Pink", "VLAN", "Hostname", "Status"}  # identical in both languages
        self.assertEqual(sorted((keys | set(labels)) - same - set(EN["ui"])), [])

    def test_every_server_text_is_translated(self):
        texts = list(server_texts())
        self.assertGreater(len(texts), 80)
        missing = [(line, t) for line, t in texts if not any(p.fullmatch(t) for p in PATTERNS)]
        self.assertEqual(missing, [])


class Export(Base):
    def setUp(self):
        super().setUp()
        self.sid = self.ok("POST", "/api/subnets", {"cidr": NET, "section_id": 1, "name": "Server"})["id"]
        for ip, status in (("192.0.2.10", "active"), ("192.0.2.11", "reserved")):
            self.ok("POST", "/api/addresses", {"subnet_id": self.sid, "ip": ip, "hostname": "h", "note": "n",
                                               "device_type": "NAS", "owner": "o", "status": status})

    def rows(self, query):
        text = self.user.call("GET", f"/api/export/subnet/{self.sid}?free=1{query}").get_data().decode("utf-8-sig")
        return text, list(csv.DictReader(io.StringIO(text), delimiter=";"))

    def test_csv_stays_german_by_default(self):
        _, rows = self.rows("")
        self.assertEqual([rows[9]["Status"], rows[10]["Status"], rows[11]["Status"]], ["Aktiv", "Reserviert", "frei"])

    def test_english_csv_can_be_imported_again(self):
        text, rows = self.rows("&lang=en")
        self.assertEqual([rows[9]["Status"], rows[10]["Status"], rows[11]["Status"]], ["Active", "Reserved", "free"])
        self.assertRegex(rows[9]["Changed at"], r"^\d{4}-\d\d-\d\d \d\d:\d\d$")
        before = self.ok("GET", f"/api/subnets/{self.sid}")["addresses"]
        self.ok("POST", "/api/addresses/bulk", {"ids": [a["id"] for a in before], "action": "delete"})
        r = self.ok("POST", f"/api/subnets/{self.sid}/import", {"csv": text})
        self.assertEqual((r["created"], r["errors"]), (2, []))
        after = self.ok("GET", f"/api/subnets/{self.sid}")["addresses"]
        fields = ("ip", "hostname", "status", "note", "device_type", "owner")
        self.assertEqual([[a[f] for f in fields] for a in after], [[a[f] for f in fields] for a in before])

    @unittest.skipUnless(ipam.HAVE_XLSX, "openpyxl is not installed")
    def test_xlsx(self):
        for query, title, status in (("", "Übersicht", "Aktiv"), ("&lang=en", "Overview", "Active")):
            r = self.user.call("GET", f"/api/export/all?format=xlsx{query}")
            wb = ipam.openpyxl.load_workbook(io.BytesIO(r.get_data()))
            self.assertEqual(wb.sheetnames[0], title)
            cell = next(c for row in wb.worksheets[1].iter_rows(min_row=2) for c in row if c.value == status)
            self.assertEqual(cell.fill.fgColor.rgb, "00" + ipam.STATUS_FILLS["Aktiv"])


if __name__ == "__main__":
    unittest.main()
