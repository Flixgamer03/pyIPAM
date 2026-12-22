"""Tests for IP ranges. Run with:  python -m unittest discover tests

Every test uses its own throwaway data directory. IPAM_DATA_DIR has to be set before app.py is loaded,
because importing it already creates the database.
"""
import json
import os
import sqlite3
import sys
import tempfile
import unittest

_tmp = tempfile.TemporaryDirectory(prefix="pyipam-test-")
os.environ["IPAM_DATA_DIR"] = _tmp.name
os.environ["IPAM_BACKUP_KEEP"] = "0"
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import app as ipam  # noqa: E402

NET = "192.0.2.0/24"
PASSWORD = "nur-ein-test"


class Client:
    """Logged-in test client that sends the CSRF token."""

    def __init__(self, username):
        self.c = ipam.app.test_client()
        self.csrf = self.c.get("/api/session").get_json()["csrf"]
        r = self.call("POST", "/api/login", {"username": username, "password": PASSWORD})
        self.csrf = r.get_json()["csrf"]

    def call(self, method, url, data=None):
        return self.c.open(url, method=method, json=data, headers={"X-CSRF-Token": self.csrf})


class Base(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="pyipam-test-")
        self.addCleanup(tmp.cleanup)
        ipam.DATA_DIR = tmp.name
        ipam.DB_PATH = os.path.join(tmp.name, "ipam.db")
        ipam.BACKUP_DIR = os.path.join(tmp.name, "backups")
        self.prepare_db()
        ipam.init_db()
        con = ipam.connect()
        for role in ("admin", "editor", "viewer"):
            con.execute("INSERT INTO users(username, password_hash, role) VALUES(?,?,?)",
                        (role, ipam.generate_password_hash(PASSWORD), role))
        con.commit()
        con.close()
        self.user = Client("editor")

    def prepare_db(self):
        """Hook for tests that start with an existing database."""

    def ok(self, method, url, data=None, user=None):
        r = (user or self.user).call(method, url, data)
        self.assertEqual(r.status_code, 200, r.get_data(as_text=True))
        return r.get_json()

    def fails(self, text, method, url, data=None, status=400, user=None):
        r = (user or self.user).call(method, url, data)
        self.assertEqual(r.status_code, status, r.get_data(as_text=True))
        self.assertIn(text, r.get_json()["error"])

    def subnet(self, cidr=NET, **kw):
        return self.ok("POST", "/api/subnets", {"cidr": cidr, "section_id": 1, **kw})["id"]

    def range(self, sid, first, last, name="VMs", color="cyan"):
        return self.ok("POST", f"/api/subnets/{sid}/ranges", rng(first, last, name, color))["id"]

    def address(self, sid, ip):
        return self.ok("POST", "/api/addresses", {"subnet_id": sid, "ip": ip})["id"]

    def ranges(self, sid):
        return [(r["first_ip"], r["last_ip"], r["name"], r["color"])
                for r in self.ok("GET", f"/api/subnets/{sid}")["ranges"]]

    def log(self):
        return [r["summary"] for r in self.ok("GET", "/api/log")]


def rng(first, last, name="VMs", color="cyan"):
    return {"first_ip": first, "last_ip": last, "name": name, "color": color}


class RangeTests(Base):
    def test_create_update_delete_and_log(self):
        sid = self.subnet()
        rid = self.range(sid, "192.0.2.30", "192.0.2.69")
        self.assertEqual(self.ranges(sid), [("192.0.2.30", "192.0.2.69", "VMs", "cyan")])
        self.ok("PUT", f"/api/ranges/{rid}", rng("192.0.2.30", "192.0.2.79", "Server", "pink"))
        self.assertEqual(self.ranges(sid), [("192.0.2.30", "192.0.2.79", "Server", "pink")])
        self.ok("DELETE", f"/api/ranges/{rid}")
        self.assertEqual(self.ranges(sid), [])
        self.assertEqual(self.log()[:3], [
            "IP-Bereich „Server“ (192.0.2.30 – 192.0.2.79) gelöscht",
            "IP-Bereich „Server“ (192.0.2.30 – 192.0.2.79) geändert",
            "IP-Bereich „VMs“ (192.0.2.30 – 192.0.2.69) angelegt",
        ])

    def test_sorted_by_address(self):
        sid = self.subnet()
        self.range(sid, "192.0.2.101", "192.0.2.250", "DHCP")
        self.range(sid, "192.0.2.2", "192.0.2.9", "Netzwerk")
        self.assertEqual([r[2] for r in self.ranges(sid)], ["Netzwerk", "DHCP"])

    def test_viewer_may_only_look(self):
        sid = self.subnet()
        rid = self.range(sid, "192.0.2.30", "192.0.2.69")
        viewer = Client("viewer")
        self.assertEqual(len(self.ok("GET", f"/api/subnets/{sid}", user=viewer)["ranges"]), 1)
        self.ok("GET", f"/api/subnets/{sid}/next-free?range={rid}", user=viewer)
        for method, url in (("POST", f"/api/subnets/{sid}/ranges"), ("PUT", f"/api/ranges/{rid}"),
                            ("DELETE", f"/api/ranges/{rid}")):
            self.fails("Berechtigung", method, url, rng("192.0.2.80", "192.0.2.89"), status=403, user=viewer)

    def test_validation(self):
        sid = self.subnet()
        url = f"/api/subnets/{sid}/ranges"
        self.fails("„Von“ darf nicht hinter „Bis“", "POST", url, rng("192.0.2.20", "192.0.2.10"))
        self.fails("liegt nicht in", "POST", url, rng("192.0.2.200", "198.51.100.1"))
        self.fails("liegt nicht in", "POST", url, rng("198.51.100.1", "198.51.100.9"))
        self.fails("liegt nicht in", "POST", url, rng("2001:db8::1", "2001:db8::9"))
        self.fails("keine gültige IP-Adresse", "POST", url, rng("192.0.2.300", "192.0.2.10"))
        self.fails("Name fehlt", "POST", url, rng("192.0.2.10", "192.0.2.20", name=" "))
        for color in ("", "red", "#ff0000", "cyan;x"):
            self.fails("Ungültige Farbe", "POST", url, rng("192.0.2.10", "192.0.2.20", color=color))
        self.fails("nicht gefunden", "POST", "/api/subnets/999/ranges", rng("192.0.2.10", "192.0.2.20"), status=404)
        self.fails("nicht gefunden", "PUT", "/api/ranges/999", rng("192.0.2.10", "192.0.2.20"), status=404)
        self.fails("nicht gefunden", "DELETE", "/api/ranges/999", status=404)
        self.assertEqual(self.ranges(sid), [])

    def test_overlap(self):
        sid = self.subnet()
        rid = self.range(sid, "192.0.2.30", "192.0.2.69")
        url = f"/api/subnets/{sid}/ranges"
        for first, last in (("192.0.2.69", "192.0.2.80"), ("192.0.2.20", "192.0.2.30"),
                            ("192.0.2.40", "192.0.2.50"), ("192.0.2.1", "192.0.2.254")):
            self.fails("Überschneidung mit IP-Bereich „VMs“", "POST", url, rng(first, last))
        other = self.range(sid, "192.0.2.70", "192.0.2.70", "direkt daneben")
        # a range does not overlap with itself, but still with the others
        self.ok("PUT", f"/api/ranges/{rid}", rng("192.0.2.35", "192.0.2.69"))
        self.fails("Überschneidung", "PUT", f"/api/ranges/{other}", rng("192.0.2.69", "192.0.2.70"))
        # same addresses in another subnet are independent
        self.range(self.subnet("192.0.2.0/25"), "192.0.2.30", "192.0.2.69")

    def test_subnet_change_must_keep_ranges_inside(self):
        sid = self.subnet()
        self.range(sid, "192.0.2.101", "192.0.2.250", "DHCP")
        self.fails("IP-Bereich „DHCP“ (192.0.2.101 – 192.0.2.250) läge außerhalb",
                   "PUT", f"/api/subnets/{sid}", {"cidr": "192.0.2.0/25", "section_id": 1})
        self.fails("läge außerhalb", "PUT", f"/api/subnets/{sid}", {"cidr": "2001:db8::/64", "section_id": 1})
        self.assertEqual(self.ok("GET", f"/api/subnets/{sid}")["subnet"]["cidr"], NET)
        self.ok("PUT", f"/api/subnets/{sid}", {"cidr": "192.0.2.0/23", "section_id": 1, "name": "größer"})
        self.assertEqual(len(self.ranges(sid)), 1)

    def test_subnet_delete_removes_its_ranges(self):
        parent = self.subnet()
        child = self.subnet("192.0.2.0/25")
        self.range(parent, "192.0.2.200", "192.0.2.210", "bleibt")
        self.range(child, "192.0.2.10", "192.0.2.20", "geht")
        self.ok("DELETE", f"/api/subnets/{child}")
        self.assertIn("(1 IP-Bereiche gelöscht)", self.log()[0])
        con = ipam.connect()
        self.assertEqual([r["name"] for r in con.execute("SELECT name FROM ip_ranges")], ["bleibt"])
        con.close()


class NextFreeTests(Base):
    def next_free(self, sid, query=""):
        return self.ok("GET", f"/api/subnets/{sid}/next-free{query}")["ip"]

    def test_without_range_as_before(self):
        sid = self.subnet(gateway="192.0.2.1")
        self.range(sid, "192.0.2.30", "192.0.2.69")
        self.assertEqual(self.next_free(sid), "192.0.2.2")
        self.assertEqual(self.next_free(sid, "?range="), "192.0.2.2")

    def test_within_range(self):
        sid = self.subnet(gateway="192.0.2.31")
        rid = self.range(sid, "192.0.2.30", "192.0.2.33")
        self.assertEqual(self.next_free(sid, f"?range={rid}"), "192.0.2.30")
        self.address(sid, "192.0.2.30")
        self.assertEqual(self.next_free(sid, f"?range={rid}"), "192.0.2.32")  # .31 is the gateway
        self.address(sid, "192.0.2.32")
        self.address(sid, "192.0.2.33")
        self.fails("Keine freie Adresse mehr im IP-Bereich „VMs“", "GET",
                   f"/api/subnets/{sid}/next-free?range={rid}", status=404)

    def test_addresses_of_child_subnets_count_as_used(self):
        sid = self.subnet()
        rid = self.range(sid, "192.0.2.10", "192.0.2.20")
        self.address(self.subnet("192.0.2.0/27"), "192.0.2.10")
        self.assertEqual(self.next_free(sid, f"?range={rid}"), "192.0.2.11")

    def test_network_and_broadcast_are_skipped(self):
        sid = self.subnet()
        low = self.range(sid, "192.0.2.0", "192.0.2.9", "unten")
        high = self.range(sid, "192.0.2.255", "192.0.2.255", "oben")
        self.assertEqual(self.next_free(sid, f"?range={low}"), "192.0.2.1")
        self.fails("Keine freie Adresse", "GET", f"/api/subnets/{sid}/next-free?range={high}", status=404)

    def test_ipv6(self):
        sid = self.subnet("2001:db8::/64")
        low = self.range(sid, "2001:db8::", "2001:db8::f", "unten")
        high = self.range(sid, "2001:db8::ffff:0:0", "2001:db8::ffff:ffff:ffff", "weit hinten")
        self.assertEqual(self.next_free(sid, f"?range={low}"), "2001:db8::1")
        self.assertEqual(self.next_free(sid, f"?range={high}"), "2001:db8::ffff:0:0")

    def test_range_of_another_subnet(self):
        rid = self.range(self.subnet("198.51.100.0/24"), "198.51.100.10", "198.51.100.20")
        sid = self.subnet()
        self.fails("nicht gefunden", "GET", f"/api/subnets/{sid}/next-free?range={rid}", status=404)
        self.fails("nicht gefunden", "GET", f"/api/subnets/{sid}/next-free?range=999", status=404)


class BackupTests(Base):
    def setUp(self):
        super().setUp()
        self.admin = Client("admin")
        self.sid = self.subnet()
        self.address(self.sid, "192.0.2.30")
        self.range(self.sid, "192.0.2.30", "192.0.2.69")
        self.range(self.sid, "192.0.2.101", "192.0.2.250", "DHCP", "purple")

    def backup(self):
        return json.loads(self.admin.call("GET", "/api/backup/json").get_data(as_text=True))

    def restore(self, data):
        return self.ok("POST", "/api/backup/restore", data, user=self.admin)

    def test_round_trip(self):
        before, data = self.ranges(self.sid), self.backup()
        self.ok("DELETE", f"/api/subnets/{self.sid}")
        self.restore(data)
        self.assertEqual(self.ranges(self.sid), before)
        again = self.backup()
        self.assertEqual(again["ip_ranges"], data["ip_ranges"])
        # keys are rebuilt correctly: overlap check and next free still work
        self.fails("Überschneidung", "POST", f"/api/subnets/{self.sid}/ranges", rng("192.0.2.69", "192.0.2.70"))
        rid = again["ip_ranges"][0]["id"]
        self.assertEqual(self.ok("GET", f"/api/subnets/{self.sid}/next-free?range={rid}")["ip"], "192.0.2.31")

    def test_old_backup_without_ranges(self):
        data = self.backup()
        del data["ip_ranges"]
        self.restore(data)
        detail = self.ok("GET", f"/api/subnets/{self.sid}")
        self.assertEqual([a["ip"] for a in detail["addresses"]], ["192.0.2.30"])
        self.assertEqual(detail["ranges"], [])

    def test_invalid_ranges_change_nothing(self):
        before, data = self.ranges(self.sid), self.backup()
        for change in ({"last_ip": "198.51.100.1"}, {"color": "red"}, {"last_ip": "192.0.2.101"}, {"subnet_id": 999}):
            broken = json.loads(json.dumps(data))
            broken["ip_ranges"][0].update(change)
            self.fails("nichts wurde geändert", "POST", "/api/backup/restore", broken, user=self.admin)
            self.assertEqual(self.ranges(self.sid), before)


class OldDatabaseTests(Base):
    """A database created by version 1.0.0 (before IP ranges) gets the new table on start and keeps its data."""

    def prepare_db(self):
        con = sqlite3.connect(ipam.DB_PATH)
        with open(os.path.join(HERE, "schema-1.0.0.sql"), encoding="utf-8") as f:
            con.executescript(f.read())
        con.execute("INSERT INTO sections(id, name) VALUES(1, 'Standard')")
        con.execute("INSERT INTO subnets(id, section_id, cidr, version, prefix, start_key, end_key, name) "
                    "VALUES(7, 1, ?, 4, 24, ?, ?, 'Alt')",
                    (NET, "4:" + f"{0xC0000200:032x}", "4:" + f"{0xC00002FF:032x}"))
        con.execute("INSERT INTO addresses(subnet_id, ip, ip_key, hostname) VALUES(7, '192.0.2.30', ?, 'alt01')",
                    ("4:" + f"{0xC000021E:032x}",))
        con.commit()
        self.assertEqual(con.execute("SELECT COUNT(*) FROM sqlite_master WHERE name='ip_ranges'").fetchone()[0], 0)
        con.close()

    def test_upgrade(self):
        detail = self.ok("GET", "/api/subnets/7")
        self.assertEqual([a["hostname"] for a in detail["addresses"]], ["alt01"])
        self.assertEqual(detail["ranges"], [])
        rid = self.range(7, "192.0.2.30", "192.0.2.69")
        self.assertEqual(self.ok("GET", f"/api/subnets/7/next-free?range={rid}")["ip"], "192.0.2.31")
        ipam.init_db()  # a second start must not change anything
        self.assertEqual(len(self.ranges(7)), 1)


if __name__ == "__main__":
    unittest.main()
