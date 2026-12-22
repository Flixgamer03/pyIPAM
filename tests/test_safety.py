"""Tests against data loss, wrong permissions and races. Run with:  python -m unittest discover tests"""
import contextlib
import io
import os
import stat
import subprocess
import sys
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest import mock

from test_ip_ranges import NET, PASSWORD, Base, Client, ipam, rng


class Safety(Base):
    def setUp(self):
        super().setUp()
        self.admin = Client("admin")

    def at_once(self, name, *calls):
        """Run calls in parallel and let them meet right after ipam.<name>. Without a lock both have passed the check."""
        barrier, orig = threading.Barrier(len(calls)), getattr(ipam, name)

        def meet(*a, **kw):
            result = orig(*a, **kw)
            with contextlib.suppress(threading.BrokenBarrierError):
                barrier.wait(1)
            return result
        with mock.patch.object(ipam, name, meet), ThreadPoolExecutor(len(calls)) as ex:
            return sorted(f.result().status_code for f in [ex.submit(c) for c in calls])

    def sql(self, query, *args):
        con = ipam.connect()
        self.addCleanup(con.close)
        rows = [tuple(r) for r in con.execute(query, args)]
        con.commit()
        return rows

    def ips(self, sid):
        return {a["ip"]: a for a in self.ok("GET", f"/api/subnets/{sid}")["addresses"]}


class Accounts(Safety):
    def test_new_account_does_not_inherit_the_session_of_a_deleted_one(self):
        user = {"username": "alt", "password": PASSWORD, "role": "viewer"}
        uid = self.ok("POST", "/api/users", user, self.admin)["id"]
        old = Client("alt")
        self.ok("DELETE", f"/api/users/{uid}", user=self.admin)
        self.ok("POST", "/api/users", {**user, "username": "neu", "role": "admin"}, self.admin)
        self.assertIsNone(self.ok("GET", "/api/session", user=old)["user"])

    def test_only_one_first_admin(self):
        self.sql("DELETE FROM users")
        clients = [ipam.app.test_client() for _ in range(2)]
        tokens = [c.get("/api/session").get_json()["csrf"] for c in clients]
        self.at_once("generate_password_hash", *(
            lambda c=c, t=t, n=n: c.post("/api/setup", json={"username": n, "password": PASSWORD}, headers={"X-CSRF-Token": t})
            for c, t, n in zip(clients, tokens, ("eins", "zwei"))))
        self.assertEqual(self.sql("SELECT COUNT(*) FROM users"), [(1,)])

    def test_one_admin_always_remains(self):
        uid = self.ok("POST", "/api/users", {"username": "zwei", "password": PASSWORD, "role": "admin"}, self.admin)["id"]
        two, one = Client("zwei"), self.sql("SELECT id FROM users WHERE username='admin'")[0][0]
        codes = self.at_once("_admin_count", *(lambda c=c, i=i: c.call("PUT", f"/api/users/{i}", {"role": "viewer"})
                                               for c, i in ((self.admin, one), (two, uid))))
        self.assertEqual(codes, [200, 400])
        self.assertEqual(self.sql("SELECT COUNT(*) FROM users WHERE role='admin'"), [(1,)])


class Together(Safety):
    def test_same_thing_twice_at_once(self):
        sid = self.subnet()
        for name, url, data, codes in (
                ("_subnet_payload", "/api/subnets", {"cidr": "198.51.100.0/24", "section_id": 1}, [200, 400]),
                ("_range_payload", f"/api/subnets/{sid}/ranges", rng("192.0.2.10", "192.0.2.50"), [200, 400]),
                ("_check_ip_free", "/api/addresses", {"subnet_id": sid, "ip": "192.0.2.5"}, [200, 409])):
            with self.subTest(url):
                self.assertEqual(self.at_once(name, *[lambda: self.user.call("POST", url, data)] * 2), codes)

    def test_a_slow_upload_does_not_stop_others(self):
        free = []

        class Slow:  # not a BytesIO, Flask would read past read()
            def __init__(self, data):
                self.data = io.BytesIO(data)

            def read(self, *a):
                con = ipam.sqlite3.connect(ipam.DB_PATH, timeout=0)
                with contextlib.suppress(ipam.sqlite3.OperationalError):
                    con.execute("BEGIN IMMEDIATE")
                    free.append(True)
                con.close()
                return self.data.read(*a)

        new = ipam.app.test_client()
        token = new.get("/api/session").get_json()["csrf"]
        for c, csrf, url in ((self.user.c, self.user.csrf, "/api/vlans"), (new, token, "/api/setup")):
            free.clear()
            data = b'{"number": 5, "name": "x"}'
            c.post(url, content_type="application/json", headers={"X-CSRF-Token": csrf},
                   environ_overrides={"CONTENT_LENGTH": str(len(data)), "wsgi.input": Slow(data)})
            self.assertTrue(free, url)

    def test_stale_edit_and_delete_are_refused(self):
        with mock.patch.object(ipam, "now", side_effect=(f"2026-01-01T00:00:{n:02}+00:00" for n in range(60))):
            sid = self.subnet()
            url = f"/api/addresses/{self.address(sid, '192.0.2.5')}"
            seen = self.ips(sid)["192.0.2.5"]["updated_at"]
            self.ok("PUT", url, {"hostname": "erste", "updated_at": seen})
            self.fails("inzwischen geändert", "PUT", url, {"hostname": "zweite", "updated_at": seen}, 409)
            self.fails("inzwischen geändert", "DELETE", url, {"updated_at": seen}, 409)
            self.ok("DELETE", url)  # without updated_at as before
            self.assertTrue(url.endswith(f"/{self.address(sid, '192.0.2.6')}"))  # SQLite reuses the id
            self.fails("inzwischen geändert", "DELETE", url, {"updated_at": seen}, 409)
            net = self.ok("GET", f"/api/subnets/{sid}")["subnet"]
            self.ok("PUT", f"/api/subnets/{sid}", {**net, "name": "erste"})
            self.fails("inzwischen geändert", "PUT", f"/api/subnets/{sid}", {**net, "name": "zweite"}, 409)


class Nets(Safety):
    def test_move_and_delete_never_lose_an_address(self):
        other = self.ok("POST", "/api/sections", {"name": "B"})["id"]
        big, small = self.subnet(), self.subnet("192.0.2.0/25", section_id=other)
        self.address(big, "192.0.2.10"), self.address(small, "192.0.2.10"), self.address(small, "192.0.2.11")
        self.fails("192.0.2.10 wäre", "PUT", f"/api/subnets/{small}", {"cidr": "192.0.2.0/25", "section_id": 1}, 409)
        self.sql("UPDATE subnets SET section_id=1 WHERE id=?", small)  # databases from before the fix
        self.fails("übergeordneten Netz", "DELETE", f"/api/subnets/{small}", status=409)
        self.assertEqual(self.sql("SELECT COUNT(*) FROM addresses"), [(3,)])

    def test_old_data_does_not_block_a_new_name(self):
        big, small = self.subnet(), self.subnet("192.0.2.0/25", section_id=self.ok("POST", "/api/sections", {"name": "B"})["id"])
        self.address(big, "192.0.2.10"), self.address(small, "192.0.2.10"), self.address(big, "192.0.2.127")
        self.sql("UPDATE subnets SET section_id=1 WHERE id=?", small)
        self.sql("UPDATE addresses SET subnet_id=? WHERE ip='192.0.2.127'", small)  # broadcast of the /25
        self.ok("PUT", f"/api/subnets/{small}", {"cidr": "192.0.2.0/25", "section_id": 1, "name": "neu"})
        self.assertEqual(self.sql("SELECT COUNT(*) FROM addresses"), [(3,)])

    def test_addresses_follow_the_most_specific_net(self):
        big = self.subnet()
        self.address(big, "192.0.2.10"), self.address(big, "192.0.2.200")
        small = self.subnet("192.0.2.0/25")
        owner = lambda: {ip: a["subnet_id"] for ip, a in self.ips(big).items()}
        self.assertEqual(owner(), {"192.0.2.10": small, "192.0.2.200": big})
        self.ok("DELETE", f"/api/subnets/{small}")
        self.assertEqual(owner(), {"192.0.2.10": big, "192.0.2.200": big})

    def test_network_and_broadcast_of_a_child_net(self):
        big = self.subnet()
        self.subnet("192.0.2.0/30", gateway="192.0.2.1")
        self.fails("Broadcastadresse", "POST", "/api/addresses", {"subnet_id": big, "ip": "192.0.2.3"})
        r = self.ok("POST", f"/api/subnets/{big}/import", {"csv": "ip\n192.0.2.3\n192.0.2.4\n192.0.2.5"})
        self.assertEqual((r["created"], len(r["errors"])), (2, 1))
        self.address(big, "192.0.2.2")
        self.assertEqual(self.ok("GET", f"/api/subnets/{big}/next-free")["ip"], "192.0.2.6")
        self.address(big, "192.0.2.127")
        self.fails("192.0.2.127", "POST", "/api/subnets", {"cidr": "192.0.2.0/25", "section_id": 1})

    def test_parent_of_a_net_without_broadcast(self):
        small = self.subnet("192.0.2.0/31")
        self.address(small, "192.0.2.0")
        self.subnet()  # .0 stays in the /31, where it is a normal address
        self.assertEqual(self.ips(small)["192.0.2.0"]["subnet_id"], small)

    def test_small_ipv6_nets(self):
        for cidr, first, last in (("2001:db8:1::/127", "2001:db8:1::", "2001:db8:1::1"),
                                  ("2001:db8:2::1/128", "2001:db8:2::1", "2001:db8:2::1"),
                                  ("ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff/128",) + ("ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff",) * 2,
                                  ("2001:db8:3::/64", "2001:db8:3::1", "2001:db8:3:0:ffff:ffff:ffff:ffff"),
                                  ("192.0.2.0/31", "192.0.2.0", "192.0.2.1"), ("198.51.100.0/24", "198.51.100.1", "198.51.100.254")):
            sid = self.subnet(cidr)
            calc = self.ok("GET", f"/api/subnets/{sid}")["calc"]
            self.assertEqual((calc["first"], calc["last"]), (first, last))
            self.assertEqual(self.ok("GET", f"/api/subnets/{sid}/next-free")["ip"], first)

    def test_no_guessing_of_nets(self):
        for cidr in ("192.0.2.77", "fe80::%eth0/64"):
            self.fails("Ungültiges Netz", "POST", "/api/subnets", {"cidr": cidr, "section_id": 1})
        self.fails("keine gültige IP", "POST", "/api/addresses", {"subnet_id": self.subnet("fe80::/64"), "ip": "fe80::1%eth0"})


class Import(Safety):
    def setUp(self):
        super().setUp()
        self.sid = self.subnet()
        self.full = {"ip": "192.0.2.10", "hostname": "alt", "description": "Keller", "mac": "AA:BB:CC:DD:EE:FF", "owner": "o",
                     "device_type": "NAS", "status": "reserved", "note": "eins\nzwei"}
        self.ok("POST", "/api/addresses", {"subnet_id": self.sid, **self.full})

    def load(self, csv, **kw):
        return self.ok("POST", f"/api/subnets/{self.sid}/import", {"csv": csv, "update": True, **kw})

    def row(self):
        return {k: self.ips(self.sid)["192.0.2.10"][k] for k in self.full}

    def test_missing_columns_stay_as_they_are(self):
        self.load("ip;hostname\n192.0.2.10;neu")
        self.assertEqual(self.row(), {**self.full, "hostname": "neu"})
        self.load("ip;note\n192.0.2.10;")
        self.assertEqual(self.row(), {**self.full, "hostname": "neu", "note": ""})

    def test_own_export_changes_nothing(self):
        for sep in ("", "sep=;\r\n"):
            text = self.user.call("GET", f"/api/export/subnet/{self.sid}").get_data().decode("utf-8")
            self.assertEqual(self.load(text.replace("\ufeff", "\ufeff" + sep))["updated"], 1)
            self.assertEqual(self.row(), self.full)

    def test_typos_are_reported(self):
        self.assertIn("Status", self.load("ip;status\n192.0.2.10;reserviertt")["errors"][0])
        self.assertEqual(self.row()["status"], "reserved")
        bad = 'ip;hostname\n192.0.2.20;"a\n192.0.2.21;b\n192.0.2.22;c'
        self.fails("Anführungszeichen", "POST", f"/api/subnets/{self.sid}/import", {"csv": bad})
        self.assertEqual(len(self.ips(self.sid)), 1)

    def test_status_names_of_other_tools(self):
        names = ("Used", "Reserved", "DHCP", "Offline", "Belegt", "")
        self.load("ip address;tag\n" + "\n".join(f"192.0.2.{n};{s}" for n, s in enumerate(names, 20)))
        self.assertEqual([self.ips(self.sid)[f"192.0.2.{n}"]["status"] for n in range(20, 26)],
                         ["active", "reserved", "dhcp", "offline", "active", "active"])

    def test_all_errors_are_counted(self):
        r = self.load("ip;hostname\n" + "\n".join(f"198.51.100.{n};x" for n in range(1, 81)))
        self.assertEqual((r["failed"], len(r["errors"])), (80, 50))

    def test_bulk_takes_a_list_only(self):
        ids = [a["id"] for a in self.ips(self.sid).values()]
        self.fails("Keine Adressen", "POST", "/api/addresses/bulk", {"ids": str(ids[0]), "action": "delete"})
        many = list(range(10_000, 50_000)) + ids
        self.assertEqual(self.ok("POST", "/api/addresses/bulk", {"ids": many, "action": "delete"})["count"], 1)


class Backup(Safety):
    def setUp(self):
        super().setUp()
        self.sid = self.subnet()
        self.address(self.sid, "192.0.2.10")

    def backup(self):
        return self.admin.call("GET", "/api/backup/json").get_json()

    def test_incomplete_backup_is_refused(self):
        full = self.backup()
        for bad in ({"app": "pyipam", "format": 1}, {**full, "addresses": None}, {**full, "subnets": {}}):
            self.fails("unvollständig", "POST", "/api/backup/restore", bad, user=self.admin)
        full["addresses"][0]["ip"] = "198.51.100.10"
        self.fails("nicht im angegebenen Netz", "POST", "/api/backup/restore", full, user=self.admin)
        self.assertEqual(list(self.ips(self.sid)), ["192.0.2.10"])

    def test_backup_is_one_snapshot(self):
        test = self

        class Slow(dict):
            def items(self):
                for table, cols in super().items():
                    yield table, cols
                    if table == "subnets":  # someone adds a net while the file is being written
                        t = threading.Thread(target=lambda: test.address(test.subnet("198.51.100.0/24"), "198.51.100.5"))
                        t.start()
                        t.join()
        with mock.patch.object(ipam, "BACKUP_TABLES", Slow(ipam.BACKUP_TABLES)):
            data = self.backup()
        self.assertEqual((len(data["subnets"]), len(data["addresses"])), (1, 1))
        self.assertEqual(self.sql("SELECT COUNT(*) FROM addresses"), [(2,)])

    def test_nothing_gets_lost_during_a_restore(self):
        data, orig, threads = self.backup(), ipam.make_backup, []

        def slow(*a, **kw):
            path = orig(*a, **kw)
            threads.append(threading.Thread(target=self.address, args=(self.sid, "192.0.2.77")))
            threads[0].start()
            threads[0].join(1)
            return path
        with mock.patch.object(ipam, "make_backup", slow):
            self.ok("POST", "/api/backup/restore", data, self.admin)
        threads[0].join()
        self.assertIn("192.0.2.77", self.ips(self.sid))

    def test_restore_a_copy_from_the_server(self):
        name = os.path.basename(ipam.make_backup())
        self.address(self.sid, "192.0.2.11")
        con = ipam.sqlite3.connect(os.path.join(ipam.BACKUP_DIR, name))
        con.execute("DROP TABLE ip_ranges")  # copies from 1.0.0 do not have it
        con.close()
        self.ok("POST", "/api/backup/restore", {"file": name}, self.admin)
        self.assertEqual(list(self.ips(self.sid)), ["192.0.2.10"])
        for bad in ("../ipam.db", "gibt-es-nicht.db", None):
            self.fails("nicht gefunden", "POST", "/api/backup/restore", {"file": bad}, 404, self.admin)
        with open(os.path.join(ipam.BACKUP_DIR, "kaputt.db"), "wb") as f:
            f.write(b"kaputt" * 500)
        self.fails("beschädigt", "POST", "/api/backup/restore", {"file": "kaputt.db"}, user=self.admin)
        self.assertEqual(list(self.ips(self.sid)), ["192.0.2.10"])

    def test_old_copies_are_removed(self):
        with mock.patch.object(ipam, "BACKUP_KEEP", 2):
            for name in ("manual-20260101-120000.db", "ipam-2025-11-01-vor-umbau.db"):  # made by hand
                ipam.make_backup(force_name=name)
            for kind in ("ipam-2026-01-0{}.db", "pre-restore-2026010{}-120000.db"):
                for n in range(1, 5):
                    ipam.make_backup(force_name=kind.format(n), auto=kind.startswith("ipam"))
        self.assertEqual(sorted(os.listdir(ipam.BACKUP_DIR)), [
            "ipam-2025-11-01-vor-umbau.db", "ipam-2026-01-03.db", "ipam-2026-01-04.db", "manual-20260101-120000.db",
            "pre-restore-20260103-120000.db", "pre-restore-20260104-120000.db"])

    def test_files_are_private(self):
        path = ipam.make_backup()
        for f in (path, ipam.DB_PATH):
            self.assertEqual(stat.S_IMODE(os.stat(f).st_mode), 0o600)

    def test_start_where_permissions_cannot_be_changed(self):
        with mock.patch.object(ipam.os, "chmod", side_effect=PermissionError):
            ipam.init_db()


class Scan(Safety):
    def scan(self, sid, codes, status=200):
        def run(cmd, **kw):
            code = codes.get(cmd[-1], codes.get("*", 1))
            if isinstance(code, Exception):
                raise code
            return mock.Mock(returncode=code)
        with mock.patch.object(ipam.subprocess, "run", run), mock.patch.object(ipam.shutil, "which", lambda n: n):
            r = self.user.call("POST", f"/api/subnets/{sid}/scan", {})
        self.assertEqual(r.status_code, status, r.get_data(as_text=True))
        return r.get_json()

    def test_size_is_checked_first(self):
        sid = self.subnet("198.18.0.0/15")
        with mock.patch.object(ipam.ipaddress.IPv4Network, "hosts", side_effect=AssertionError("Liste gebaut")):
            self.fails("zu groß", "POST", f"/api/subnets/{sid}/scan", {})

    def test_failed_ping_is_not_offline(self):
        sid = self.subnet("192.0.2.0/29")
        self.assertEqual(self.scan(sid, {"192.0.2.1": 0})["alive"], 1)
        self.scan(sid, {"*": 2}, 502)
        self.scan(sid, {"*": PermissionError()}, 502)  # ping may not even be started
        self.assertEqual([x["ip"] for x in self.ok("GET", f"/api/subnets/{sid}")["scan"]["alive"]], ["192.0.2.1"])

    def test_results_do_not_outlive_the_address(self):
        sid = self.subnet("192.0.2.0/29")
        aid = self.address(sid, "192.0.2.1")
        self.scan(sid, {"192.0.2.1": 0})
        self.assertTrue(self.ips(sid)["192.0.2.1"]["last_seen"])
        self.ok("PUT", f"/api/addresses/{aid}", {"ip": "192.0.2.2"})
        self.assertIsNone(self.ips(sid)["192.0.2.2"]["last_seen"])
        self.ok("DELETE", f"/api/addresses/{aid}")
        self.ok("PUT", f"/api/subnets/{sid}", {"cidr": "198.51.100.0/29", "section_id": 1})
        self.assertIsNone(self.ok("GET", f"/api/subnets/{sid}")["scan"])

    def test_others_can_save_while_scanning(self):
        sid = self.subnet("192.0.2.0/30")

        def run(cmd, **kw):
            if cmd[-1] == "192.0.2.1":
                self.address(sid, "192.0.2.2")
            return mock.Mock(returncode=1)
        with mock.patch.object(ipam.subprocess, "run", run), mock.patch.object(ipam.shutil, "which", lambda n: n):
            self.ok("POST", f"/api/subnets/{sid}/scan", {})
        self.assertIn("192.0.2.2", self.ips(sid))


class Output(Safety):
    @unittest.skipUnless(ipam.HAVE_XLSX, "openpyxl is not installed")
    def test_xlsx_takes_any_text(self):
        sid = self.subnet(name="=1+1")
        self.subnet("198.51.100.0/24", name="B\x0b2")
        self.ok("POST", "/api/addresses", {"subnet_id": sid, "ip": "192.0.2.10", "hostname": "=HYPERLINK(1)", "note": "a\x0bb"})
        r = self.user.call("GET", "/api/export/all?format=xlsx")
        self.assertEqual(r.status_code, 200)
        cells = [c for ws in ipam.openpyxl.load_workbook(io.BytesIO(r.get_data())) for row in ws.iter_rows() for c in row]
        self.assertNotIn("f", {c.data_type for c in cells})
        self.assertLessEqual({"=1+1", "=HYPERLINK(1)", "ab"}, {c.value for c in cells})

    def test_search_finds_what_is_there(self):
        sid = self.subnet(name="Büro")
        self.ok("POST", "/api/addresses", {"subnet_id": sid, "ip": "192.0.2.10", "hostname": "cam_1", "owner": "Änne",
                                           "description": "Überwachungskamera", "mac": "AA:BB:CC:DD:EE:FF"})
        hits = lambda q: [len(self.ok("GET", f"/api/search?q={q}")[k]) for k in ("addresses", "subnets")]
        for q, want in (("überwach", [1, 0]), ("ÄNNE", [1, 0]), ("BÜRO", [0, 1]), ("cam_1", [1, 0]), ("cam%251", [0, 0]),
                        ("m-1", [0, 0]), ("aabb.ccdd", [1, 0]), ("192.0.2.10", [1, 1])):
            self.assertEqual(hits(q), want, q)

    def test_log_limit(self):
        for _ in range(3):
            self.subnet(f"198.51.{_}.0/24")
        self.assertEqual(len(self.ok("GET", "/api/log?limit=-1")), 1)

    def test_status_order(self):
        text = self.user.call("GET", "/api/session").get_data(as_text=True)
        self.assertLess(text.index('"reserved"'), text.index('"dhcp"'))


class Proxy(Safety):
    def test_only_a_proxy_on_this_machine_is_believed(self):
        def tries(addr):
            c = ipam.app.test_client()
            env = {"REMOTE_ADDR": addr}
            token = c.get("/api/session", environ_overrides=env).get_json()["csrf"]
            return [c.post("/api/login", json={"username": "x", "password": "y"}, environ_overrides=env,
                           headers={"X-CSRF-Token": token, "X-Forwarded-For": f"203.0.113.{n}"}).status_code for n in range(12)]
        self.assertEqual(tries("198.51.100.7"), [401] * 10 + [429] * 2)
        for addr in ("127.0.0.1", "::ffff:127.0.0.1", ""):  # "" = unix socket
            self.assertEqual(tries(addr), [401] * 12, addr)

    def test_a_number_that_was_set_still_counts(self):
        code = ("import app\n@app.app.get('/wer')\ndef wer(): return app.request.remote_addr\n"
                "print(app.app.test_client().get('/wer', headers={'X-Forwarded-For': '203.0.113.1, 203.0.113.2'},"
                " environ_overrides={'REMOTE_ADDR': '198.51.100.7'}).text)")
        for hops, want in (("0", "198.51.100.7"), ("1", "203.0.113.2"), ("2", "203.0.113.1"), ("", "198.51.100.7")):
            out = subprocess.run([sys.executable, "-c", code], cwd=ipam.BASE_DIR, env={**os.environ, "IPAM_TRUSTED_PROXIES": hops},
                                 capture_output=True, text=True, check=True).stdout.strip()
            self.assertEqual(out, want, f"IPAM_TRUSTED_PROXIES={hops}")


if __name__ == "__main__":
    unittest.main()
