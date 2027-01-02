"""Invite emails, sent through Brevo's HTTPS API (the free Render plan blocks SMTP, docs/LIVE_SHARING.md).

The email is sent from a small pool of its own, and the route waits for it only a few seconds, so a slow mail service
never holds the service up. No address, token or key is ever written to the log.
"""

import json
import logging
import os
import re
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as WaitedTooLong
from dataclasses import dataclass, field
from email.utils import parseaddr
from html import escape
from http.client import HTTPException as HTTPClientError
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener

logger = logging.getLogger("uvicorn.error")
BREVO_URL = "https://api.brevo.com/v3/smtp/email"
# How long Brevo may take, and how long the route waits for the answer. The route waits a little longer, so it nearly
# always knows whether the email went out.
SEND_SECONDS = 4.0
WAIT_SECONDS = 5.0
CONTROL = re.compile(r"[\x00-\x1f\x7f]+")


class NoRedirect(HTTPRedirectHandler):
    # The key belongs only to Brevo.
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def one_line(text: str, most: int = 70) -> str:
    return CONTROL.sub(" ", text).strip()[:most]


def invite_email(inviter: str, link: str) -> tuple[str, str, str]:
    """The subject, HTML and plain text of an invite. It names who invited them, never the match."""
    name = one_line(inviter) or "Someone"
    subject = f"{name} invited you to a game in Team Scouter"
    html = f"""<!doctype html>
<html lang="en">
<body style="margin:0;padding:0;background:#101114;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#101114;padding:40px 16px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"
  style="max-width:440px;background:#17181c;border:1px solid #232427;border-radius:6px;">
<tr><td style="padding:32px 32px 8px;font:600 13px/1.2 Barlow,Arial,sans-serif;letter-spacing:.08em;
  text-transform:uppercase;color:#918f8b;">Team Scouter</td></tr>
<tr><td style="padding:0 32px 24px;font:600 22px/1.3 Barlow,Arial,sans-serif;color:#ece8e1;">{escape(subject)}</td></tr>
<tr><td style="padding:0 32px 32px;">
<a href="{escape(link, quote=True)}"
  style="display:inline-block;padding:11px 20px;background:#ece8e1;color:#15161a;border-radius:4px;
  font:600 15px/1 Barlow,Arial,sans-serif;text-decoration:none;">Open the game</a>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
"""
    text = f"{subject}\n\nOpen the game: {link}\n"
    return subject, html, text


@dataclass
class Mailer:
    key: str
    sender_email: str
    sender_name: str
    url: str = BREVO_URL
    _pool: ThreadPoolExecutor = field(default_factory=lambda: ThreadPoolExecutor(2, thread_name_prefix="mail"))

    @classmethod
    def from_environment(cls, url: str | None = None) -> Mailer | None:
        """None without `BREVO_API_KEY` and `SCOUTER_MAIL_FROM`: then nothing is sent, and the owner passes links on."""
        key = os.environ.get("BREVO_API_KEY", "").strip()
        name, email = parseaddr(os.environ.get("SCOUTER_MAIL_FROM", "").strip())
        if not key or not email or "@" not in email:
            return None
        return cls(key, email, one_line(name) or "Team Scouter", url or BREVO_URL)

    def _send(self, to: str, subject: str, html: str, text: str) -> bool:
        request = Request(self.url, method="POST")
        request.data = json.dumps(
            {
                "sender": {"name": self.sender_name, "email": self.sender_email},
                "to": [{"email": to}],
                "subject": subject,
                "htmlContent": html,
                "textContent": text,
                "tags": ["invite"],
            }
        ).encode()
        request.add_header("api-key", self.key)
        request.add_header("Content-Type", "application/json")
        request.add_header("Accept", "application/json")
        try:
            with build_opener(NoRedirect).open(request, timeout=SEND_SECONDS) as response:
                response.read()
                return response.status in (201, 202)
        except HTTPError as error:
            with error:
                logger.warning("An invite email was not sent: the mail service answered %d.", error.code)
        except URLError, TimeoutError, OSError, HTTPClientError:
            logger.warning("An invite email was not sent: the mail service could not be reached.")
        return False

    def send_invite(self, to: str, inviter: str, link: str) -> bool:
        """True only when Brevo took the email."""
        future = self._pool.submit(self._send, to, *invite_email(inviter, link))
        try:
            return future.result(timeout=WAIT_SECONDS)
        except WaitedTooLong:
            logger.warning("An invite email was not sent in time.")
            return False
