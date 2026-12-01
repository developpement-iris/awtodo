from unittest.mock import patch

from django.test import SimpleTestCase

from apps.common.net import is_safe_external_url


class IsSafeExternalUrlTests(SimpleTestCase):
    def test_loopback_ip_is_blocked(self):
        ok, _ = is_safe_external_url("http://127.0.0.1:8080/api/health/")
        self.assertFalse(ok)

    def test_link_local_metadata_ip_is_blocked(self):
        ok, _ = is_safe_external_url("http://169.254.169.254/latest/meta-data/")
        self.assertFalse(ok)

    def test_private_range_is_blocked(self):
        for url in ("http://10.0.0.5/x", "http://192.168.1.1/x", "http://172.16.0.1/x"):
            ok, _ = is_safe_external_url(url)
            self.assertFalse(ok, url)

    def test_ipv6_loopback_is_blocked(self):
        ok, _ = is_safe_external_url("http://[::1]/x")
        self.assertFalse(ok)

    def test_non_http_scheme_is_blocked(self):
        for url in ("file:///etc/passwd", "gopher://127.0.0.1/", "ftp://host/x"):
            ok, _ = is_safe_external_url(url)
            self.assertFalse(ok, url)

    def test_public_host_is_allowed(self):
        # getaddrinfo mocké → IP publique : pas de dépendance réseau dans le test.
        fake = [(2, 1, 6, "", ("93.184.216.34", 443))]
        with patch("apps.common.net.socket.getaddrinfo", return_value=fake):
            ok, reason = is_safe_external_url("https://flow.example.com/trigger")
        self.assertTrue(ok, reason)

    def test_public_hostname_resolving_to_internal_ip_is_blocked(self):
        # Nom public qui résout vers une IP interne (ex. DNS rebinding) → refus.
        fake = [(2, 1, 6, "", ("127.0.0.1", 80))]
        with patch("apps.common.net.socket.getaddrinfo", return_value=fake):
            ok, _ = is_safe_external_url("http://attacker-controlled.example/x")
        self.assertFalse(ok)
